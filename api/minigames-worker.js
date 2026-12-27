import { replay } from './minigames-raccoon.js';

const encoder = new TextEncoder();
const sessionLifetime = 60 * 60 * 1000;
const ok = () => new Response('ok');
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

async function telegram(env, method, data, timeout = 5000) {
  const response = await fetch('https://api.telegram.org/bot' + env.BOT_TOKEN + '/' + method, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    signal: AbortSignal.timeout(timeout)
  });
  const result = await response.json();
  if (result.ok) return result.result;
  if (method === 'setGameScore' && /SCORE_NOT_MODIFIED|not greater|score (?:is )?not modified/i.test(result.description)) return false;
  const error = new Error(method);
  error.code = result.error_code || response.status;
  if (error.code === 429) error.retryAfter = Math.max(1, Number(result.parameters?.retry_after) || 10);
  if (/message.*(?:not found|invalid|can't be edited|not editable)/i.test(result.description)) error.messageRejected = true;
  error.permanent = result.error_code >= 400 && result.error_code < 500 && result.error_code !== 429;
  throw error;
}

function messageTarget(query) {
  const user_id = query.from.id;
  if (query.inline_message_id) return { user_id, inline_message_id: query.inline_message_id };
  if (query.message?.chat && query.message.message_id) {
    return { user_id, chat_id: query.message.chat.id, message_id: query.message.message_id };
  }
}

function signingKey(env) {
  return crypto.subtle.importKey('raw', encoder.encode(env.BOT_TOKEN),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function playerName(user) {
  const name = (user.first_name || user.username || '').replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim();
  return Array.from(name || 'Гравець').slice(0, 18).join('');
}

async function makeTicket(env, target, query) {
  // Same tree for everyone who plays this message. The signature binds the player to it.
  const id = target.inline_message_id || [target.chat_id, target.message_id];
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(id)));
  const seed = new DataView(hash).getUint32(0);
  // chat_instance is an opaque string. It can exceed Number.MAX_SAFE_INTEGER.
  const session = { issued: Date.now(), game: env.GAME_NAME, target, seed,
    chat: query.chat_instance, name: playerName(query.from) };
  const payload = globalThis.btoa(String.fromCharCode(...encoder.encode(JSON.stringify(session))));
  const signature = await crypto.subtle.sign('HMAC', await signingKey(env), encoder.encode(payload));
  return payload + '.' + globalThis.btoa(String.fromCharCode(...new Uint8Array(signature)));
}

async function readTicket(env, ticket) {
  if (typeof ticket !== 'string' || ticket.length > 2048) return null;
  const parts = ticket.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  try {
    const bytes = Uint8Array.from(globalThis.atob(signature), ch => ch.charCodeAt(0));
    if (!await crypto.subtle.verify('HMAC', await signingKey(env), bytes, encoder.encode(payload))) return null;
    const session = JSON.parse(new TextDecoder().decode(Uint8Array.from(globalThis.atob(payload), ch => ch.charCodeAt(0))));
    if (session.game !== env.GAME_NAME) return null;
    return session;
  } catch {
    return null;
  }
}

async function leaderboard(env, target) {
  const scores = await telegram(env, 'getGameHighScores', target);
  return scores.filter(row => row.position <= 3 || row.user.id === target.user_id)
    .sort((a, b) => a.position - b.position)
    .map(({ position, score, user }) => ({
      position, score, me: user.id === target.user_id,
      name: playerName(user)
    }));
}

function ratingText(rows) {
  if (!rows.length) return 'Поки що немає рекордів. Зіграєш першим? 🦝';
  return ['🏆 Рейтинг чату', ...rows.map(row =>
    (['', '🥇', '🥈', '🥉'][row.position] || row.position + '.') +
    ' ' + (row.me ? 'Ти' : row.name) + ' — ' + row.score
  )].join('\n');
}

// One private SQLite database per game and chat, shared by inline and /play cards.
// Only the Worker can call this object, after checking the webhook or signed replay.
export class MinigameScores {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.blockedUntil = 0;
    this.nextPreview = 0;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS scores (
      user_id INTEGER PRIMARY KEY, name TEXT NOT NULL, score INTEGER NOT NULL,
      retry_at INTEGER NOT NULL DEFAULT 0
    )`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS ranking ON scores(score DESC, user_id ASC)');
  }

  player(id) {
    return [...this.sql.exec('SELECT * FROM scores WHERE user_id = ?', id)][0];
  }

  keepBest(id, name, score, retryAt = 0) {
    // No read/modify/write gap if two rounds finish while Telegram is responding.
    const result = this.sql.exec(`INSERT INTO scores (user_id, name, score, retry_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET name=excluded.name, score=excluded.score, retry_at=excluded.retry_at
      WHERE excluded.score > scores.score RETURNING user_id`, id, name, score, retryAt);
    return [...result].length > 0;
  }

  leaders(id, own) {
    const rows = [...this.sql.exec('SELECT * FROM scores ORDER BY score DESC, user_id LIMIT 3')]
      .map(({ user_id, name, score }, i) => ({ position: i + 1, name, score, me: user_id === id }));
    if (own && !rows.some(row => row.me)) {
      const [{ position }] = this.sql.exec(`SELECT 1 + count(*) AS position FROM scores
        WHERE score > ? OR (score = ? AND user_id < ?)`, own.score, own.score, id);
      rows.push({ position, name: own.name, score: own.score, me: true });
    }
    return rows;
  }

  async native(method, data) {
    if (Date.now() < this.blockedUntil) return {};
    try {
      return { value: await telegram(this.env, method, data, 1800) };
    } catch (error) {
      if (error.retryAfter) this.blockedUntil = Date.now() + error.retryAfter * 1000;
      console.warn('Telegram score sync', method, error.code || 'unavailable',
        error.messageRejected ? 'message' : 'other');
      return { error };
    }
  }

  async importScores(target) {
    // Telegram returns a partial list. Never delete players missing from it.
    const { value: records } = await this.native('getGameHighScores', target);
    if (!Array.isArray(records)) return;
    for (const { user, score } of records) {
      if (Number.isSafeInteger(user?.id) && Number.isSafeInteger(score) && score > 0) {
        this.keepBest(user.id, playerName(user), score);
      }
    }
  }

  async sync(target, score, improved) {
    const { value, error } = await this.native('setGameScore', { ...target, score });
    if (value === false || (error?.code === 400 && !error.messageRejected)) {
      await this.importScores(target);
    }
    if (value !== undefined) {
      this.sql.exec('UPDATE scores SET retry_at = 0 WHERE user_id = ? AND score = ?', target.user_id, score);
    } else if (improved && error?.messageRejected && error.code === 400) {
      // Try editing just the game text when automatic scoreboard editing failed.
      const top = this.leaders();
      const { chat_id, message_id, inline_message_id } = target;
      this.ctx.waitUntil(this.native('editMessageText', {
        chat_id, message_id, inline_message_id, text: ratingText(top), reply_markup: game(this.env).reply_markup
      }));
    }
  }

  async fetch(request) {
    const { target, name, score } = await request.json();
    const id = target.user_id;
    let own = this.player(id);
    if (!own && (score || Date.now() >= this.nextPreview)) {
      this.nextPreview = Date.now() + 60000;
      await this.importScores(target);
      own = this.player(id);
    }
    // Commit the verified round before trying to change the Telegram message.
    // A nonzero retry_at marks a local record awaiting Telegram confirmation.
    const improved = score > (own?.score || 0) && this.keepBest(id, name, score, Date.now() + 60000);
    if (improved) own = this.player(id);
    // A later game refresh may sync a pending record even if the new round was
    // weaker. A rating button callback has no signed player name and only reads.
    if (name && own?.retry_at && (improved || own.retry_at <= Date.now()) && Date.now() >= this.blockedUntil) {
      if (!improved) this.sql.exec('UPDATE scores SET retry_at = ? WHERE user_id = ?', Date.now() + 60000, id);
      await this.sync(target, own.score, improved);
      own = this.player(id);
    }
    return json({ improved: improved && own.score === score, rows: this.leaders(id, own), shareable: own?.retry_at === 0 });
  }
}

async function chatScores(env, { chat, target, name }, score = 0) {
  const store = env.GAME_SCORES;
  const object = store.get(store.idFromName(JSON.stringify([env.GAME_NAME, chat])));
  const result = await object.fetch('https://scores.internal/', {
    method: 'POST', body: JSON.stringify({ target, name, score })
  });
  if (!result.ok) throw new Error('Score storage unavailable');
  return result.json();
}

async function submitScore(env, { ticket, moves, readOnly }) {
  const session = await readTicket(env, ticket);
  if (!session) return json({ error: 'invalid_session' }, 403);
  const age = Date.now() - session.issued;
  if (age < 0 || age > sessionLifetime) return json({ error: 'expired' }, 410);
  const score = readOnly === true ? 0 : replay(session.seed, moves, age);
  if (!score && readOnly !== true) return json({ error: 'invalid_round' }, 400);
  if (session.chat) return json(await chatScores(env, session, score));
  // Sessions issued before chat_instance was signed expire within one hour.
  if (!score) return json({ improved: false, rows: await leaderboard(env, session.target) });
  let updated;
  try {
    updated = await telegram(env, 'setGameScore', { ...session.target, score });
  } catch (error) {
    // Telegram can reject a lower score with different descriptions. Verify the
    // actual stored score before treating an unfamiliar error as a duplicate.
    if (error.code !== 400) throw error;
    const rows = await leaderboard(env, session.target).catch(() => []);
    if (!rows.some(row => row.me && row.score >= score)) {
      if (error.messageRejected) return json({ error: 'reopen_game' }, 410);
      throw error;
    }
    return json({ improved: false, rows });
  }
  // A transient leaderboard failure must not turn an accepted score into a failed round.
  const rows = await leaderboard(env, session.target).catch(() => null);
  return json({ improved: updated !== false, rows });
}

function game(env) {
  return {
    game_short_name: env.GAME_NAME,
    reply_markup: { inline_keyboard: [
      [{ text: '🦝 Грати', callback_game: {} }],
      [{ text: '🏆 Рейтинг', callback_data: 'rating' }, { text: '🎮 В інший чат', switch_inline_query: '' }]
    ] }
  };
}

async function handleUpdate(env, { inline_query: inline, callback_query: query, message }) {
  if (inline) {
    const text = inline.query.trim().toLowerCase();
    const show = !inline.offset && ('єнот лісоруб raccoon racoon ' + env.GAME_NAME).toLowerCase().includes(text);
    return telegram(env, 'answerInlineQuery', {
      inline_query_id: inline.id, cache_time: 300,
      results: show ? [{ type: 'game', id: 'raccoon', ...game(env) }] : []
    });
  }
  if (query) {
    const answer = data => telegram(env, 'answerCallbackQuery', { callback_query_id: query.id, ...data });
    const target = messageTarget(query);
    if (target && query.game_short_name === env.GAME_NAME) {
      const url = new URL('/', env.GAME_ORIGIN);
      url.hash = 'session=' + encodeURIComponent(await makeTicket(env, target, query));
      return answer({ url: url.href });
    }
    if (target && query.data === 'rating') {
      const rows = query.chat_instance
        ? await chatScores(env, { chat: query.chat_instance, target }).then(data => data.rows).catch(() => null)
        : await leaderboard(env, target).catch(() => null);
      return answer({ show_alert: true, text: rows ? ratingText(rows) : 'Не вдалося завантажити рейтинг. Спробуй ще раз.' });
    }
    return answer({ text: 'Відкрий нову гру через /play.' });
  }

  const match = /^\/(start|play|help)(?:@(\w+))?(?:\s|$)/iu.exec(message?.text || '');
  if (!match || message.from?.is_bot || message.chat.type === 'channel') return;
  if (match[2] && match[2].toLowerCase() !== env.BOT_USERNAME.toLowerCase()) return;
  const chat = { chat_id: message.chat.id };
  if (message.is_topic_message) chat.message_thread_id = message.message_thread_id;
  if (match[1].toLowerCase() === 'help') {
    return telegram(env, 'sendMessage', {
      ...chat,
      text: '🦝 Єнот-лісоруб\n\nТисни зліва або справа, щоб рубати з боку без гілки. Кожен удар додає часу.\n\nДля змагання введи @' +
        env.BOT_USERNAME + ' і пробіл у чаті та вибери гру. Усі картки в чаті мають спільний рейтинг. Кнопка «Рейтинг» покаже лідерів і твоє місце.',
      reply_markup: { inline_keyboard: [[{ text: '🎮 Обрати чат', switch_inline_query: '' }]] }
    });
  }
  return telegram(env, 'sendGame', { ...chat, ...game(env) });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/hook' && path !== '/score') return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (!env.BOT_TOKEN || !env.HOOK_SECRET) return json({ error: 'unconfigured' }, 503);
    if (path === '/hook' && request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.HOOK_SECRET) {
      return new Response(null, { status: 403 });
    }
    if (Number(request.headers.get('content-length')) > 131072) return new Response(null, { status: 413 });
    const data = await request.json().catch(() => null);
    if (!data || typeof data !== 'object') return json({ error: 'invalid_request' }, 400);
    try {
      if (path === '/score') return await submitScore(env, data);
      await handleUpdate(env, data);
      return ok();
    } catch (error) {
      // Never log the request URL, credentials, or player data.
      console.warn('Telegram API request failed', error.code || 'unavailable');
      if (path === '/score' && error.retryAfter) return json({ error: 'rate_limit', retryAfter: error.retryAfter }, 429);
      if (path === '/score' && error.permanent) return json({ error: 'telegram_rejected', code: error.code }, 422);
      if (path === '/hook' && error.permanent) return ok();
      return json({ error: 'telegram' }, 502);
    }
  }
};
