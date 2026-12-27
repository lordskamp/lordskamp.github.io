import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import vm from 'node:vm';
import worker, { MinigameScores } from '../api/minigames-worker.js';
import { branch, replay } from '../api/minigames-raccoon.js';

const env = {
  GAME_ORIGIN: 'https://play.example.org', GAME_NAME: 'raccoon_chop',
  BOT_USERNAME: 'lordsgames_app', BOT_TOKEN: 'test', HOOK_SECRET: 'secret'
};
const message = { chat: { id: -123 }, message_id: 111 };
const play = { id: 'q', from: { id: 42 }, game_short_name: env.GAME_NAME };
const leaders = [1, 2, 3, 8, 9, 10].map(position => ({
  position, user: { id: position === 9 ? 42 : position, first_name: 'Player ' + position }, score: 12 - position
}));

function mockTelegram(t, respond = () => ({ ok: true, result: true })) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.ok(url.startsWith('https://api.telegram.org/bottest/'));
    const method = url.split('/').pop();
    const body = JSON.parse(opts.body);
    calls.push({ method, body });
    return Response.json(respond(method, body));
  });
  return calls;
}

function post(path, body, secret = env.HOOK_SECRET) {
  return worker.fetch(new Request('https://example.org/' + path, {
    method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(body)
  }), env);
}

async function launch(calls, ref) {
  const r = await post('hook', { callback_query: { ...play, ...ref } });
  assert.equal(r.status, 200);
  const { method, body } = calls.at(-1);
  assert.equal(method, 'answerCallbackQuery');
  const url = new URL(body.url);
  assert.equal(url.origin, env.GAME_ORIGIN);
  assert.equal(url.search, '');
  const ticket = new URLSearchParams(url.hash.slice(1)).get('session');
  const { seed } = JSON.parse(Buffer.from(ticket.split('.')[0], 'base64'));
  return { ticket, seed, url };
}

function scoreStorage(t) {
  const databases = new Map(), objects = new Map(), background = [];
  env.GAME_SCORES = {
    idFromName: name => name,
    get(key) {
      if (!databases.has(key)) databases.set(key, new DatabaseSync(':memory:'));
      const db = databases.get(key);
      const sql = { exec: (text, ...args) => db.prepare(text).all(...args) };
      const ctx = { storage: { sql }, waitUntil: task => background.push(task) };
      if (!objects.has(key)) objects.set(key, new MinigameScores(ctx, env));
      return { fetch: (url, init) => objects.get(key).fetch(new Request(url, init)) };
    }
  };
  t.after(async () => {
    delete env.GAME_SCORES;
    await Promise.all(background);
    for (const db of databases.values()) db.close();
  });
  return () => objects.clear();
}

const chat = '9007199254740992';
const inlineGame = { inline_message_id: 'inline-A', chat_instance: chat, from: { id: 42, first_name: 'Єнот 🦝' } };
const chatGame = { message, chat_instance: chat };

test('відмова Telegram на обох методах не губить рекорд між картками й перезапусками', async t => {
  const restart = scoreStorage(t);
  t.mock.method(console, 'warn', () => {});
  const calls = mockTelegram(t, method => method === 'answerCallbackQuery'
    ? { ok: true, result: true }
    : { ok: false, error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' });
  const { ticket, seed } = await launch(calls, inlineGame);
  const payload = { ticket, moves: [[0, 1], [50, -branch(seed, 2)]], score: 999, chat: 'other', name: 'Fake' };
  const result = await post('score', payload);
  assert.equal(result.status, 200);
  const rows = [{ position: 1, name: 'Єнот 🦝', score: 2, me: true }];
  assert.deepEqual(await result.json(), { improved: true, rows, shareable: false });
  assert.deepEqual(calls.find(c => c.method === 'setGameScore').body,
    { inline_message_id: 'inline-A', user_id: 42, score: 2 });
  const fallback = calls.find(c => c.method === 'editMessageText').body;
  assert.match(fallback.text, /Єнот 🦝 — 2/u);
  assert.equal(fallback.inline_message_id, 'inline-A');
  assert.deepEqual(fallback.reply_markup.inline_keyboard[0][0].callback_game, {});
  restart();
  const next = await launch(calls, chatGame);
  const before = calls.length;
  for (const data of [{ readOnly: true }, { moves: [[0, 1]] }]) {
    assert.deepEqual(await (await post('score', { ticket: next.ticket, ...data })).json(),
      { improved: false, rows, shareable: false });
  }
  assert.equal(calls.length, before);
  await post('hook', { callback_query: { id: 'r', from: play.from, ...chatGame, data: 'rating' } });
  assert.match(calls.at(-1).body.text, /🥇 Ти — 2/u);
  await post('hook', { callback_query: { id: 'r2', from: { id: 71 }, ...chatGame, data: 'rating' } });
  assert.match(calls.at(-1).body.text, /🥇 Єнот 🦝 — 2/u);
  const other = await launch(calls, { ...inlineGame, chat_instance: '9007199254740993' });
  const otherRows = await (await post('score', { ticket: other.ticket, readOnly: true, chat })).json();
  assert.deepEqual(otherRows.rows, []);
});

test('імпортує доступні рекорди, зберігає топ-3 та власне місце, синхронізує лише покращення', async t => {
  scoreStorage(t);
  const calls = mockTelegram(t, method => ({ ok: true, result: method === 'getGameHighScores' ? leaders : true }));
  const { ticket, seed } = await launch(calls, chatGame);
  const data = await (await post('score', { ticket, moves: [[0, 1]] })).json();
  assert.equal(data.improved, false);
  assert.deepEqual(data.rows.map(row => row.score), [11, 10, 9, 3]);
  assert.equal(data.rows.at(-1).position, 5);
  assert.equal(data.rows.at(-1).me, true);
  assert.equal(calls.length, 2);
  const later = Date.now() + 500;
  t.mock.method(Date, 'now', () => later);
  const moves = Array.from({ length: 5 }, (_, i) => [50 * i, -branch(seed, i + 1) || 1]);
  const higher = await (await post('score', { ticket, moves })).json();
  assert.equal(higher.improved, true);
  assert.equal(higher.shareable, true);
  assert.equal(higher.rows.at(-1).position, 4);
  assert.deepEqual(calls[2], { method: 'setGameScore', body: { chat_id: -123, message_id: 111, user_id: 42, score: 5 } });
  await post('score', { ticket, moves });
  await post('score', { ticket, readOnly: true });
  assert.equal(calls.length, 3);
});

test('ліміт Telegram не блокує гру, після паузи синхронізується тільки максимум', async t => {
  scoreStorage(t);
  t.mock.method(console, 'warn', () => {});
  const calls = mockTelegram(t, method => method === 'getGameHighScores'
    ? { ok: false, error_code: 429, parameters: { retry_after: 90 } }
    : { ok: true, result: true });
  const { ticket, seed } = await launch(calls, chatGame);
  const moves = [[0, 1], [50, -branch(seed, 2)]];
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const save = async n => (await post('score', { ticket, moves: moves.slice(0, n) })).json();
  assert.equal((await save(1)).improved, true);
  assert.equal((await save(2)).rows[0].score, 2);
  now += 61000;
  assert.equal((await save(1)).shareable, false);
  assert.equal(calls.length, 2);
  now += 30000;
  assert.equal((await (await post('score', { ticket, readOnly: true })).json()).shareable, true);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].body.score, 2);
});

test('відкидає сторонні webhook та команди для інших ботів', async t => {
  const calls = mockTelegram(t);
  assert.equal((await post('hook', { message: { ...message, text: '/play' } }, 'bad')).status, 403);
  await post('hook', { message: { ...message, text: '/play@someone_else_bot' } });
  assert.equal(calls.length, 0);
});

test('ігрова картка, форум, inline-пошук та вибір чату', async t => {
  const calls = mockTelegram(t);
  await post('hook', { message: { ...message, text: '/play@LordsGames_app', is_topic_message: true, message_thread_id: 6 } });
  assert.equal(calls[0].method, 'sendGame');
  assert.equal(calls[0].body.message_thread_id, 6);
  const keys = calls[0].body.reply_markup.inline_keyboard;
  assert.deepEqual(keys[0][0].callback_game, {});
  assert.equal(keys[1][0].callback_data, 'rating');
  assert.equal(keys[1][1].switch_inline_query, '');
  for (const query of ['', 'Єнот', 'rac', 'невідома']) {
    await post('hook', { inline_query: { id: 'i', query, offset: '' } });
    const { method, body } = calls.at(-1);
    assert.equal(method, 'answerInlineQuery');
    if (query === 'невідома') assert.deepEqual(body.results, []);
    else assert.deepEqual(body.results, [{ type: 'game', id: 'raccoon', game_short_name: env.GAME_NAME, reply_markup: { inline_keyboard: keys } }]);
  }
});

for (const ref of [{ message }, { inline_message_id: 'inline' }]) {
  test('результат і рейтинг для ' + Object.keys(ref)[0], async t => {
    const calls = mockTelegram(t, method => ({ ok: true, result: method === 'getGameHighScores' ? leaders : true }));
    const { ticket, seed } = await launch(calls, ref);
    const moves = [[0, 1], [50, -branch(seed, 2)]];
    const result = await post('score', { ticket, moves, score: 999, user_id: 15, chat_id: 9 });
    assert.equal(result.status, 200);
    const target = { user_id: 42, ...(ref.message ? { chat_id: -123, message_id: 111 } : ref) };
    assert.deepEqual(calls[1], { method: 'setGameScore', body: { ...target, score: 2 } });
    assert.deepEqual(calls[2], { method: 'getGameHighScores', body: target });
    const { improved, rows } = await result.json();
    assert.ok(improved);
    assert.deepEqual(rows.map(row => row.position), [1, 2, 3, 9]);
    assert.ok(rows.at(-1).me);
    await post('hook', { callback_query: { id: 'r', from: play.from, ...ref, data: 'rating' } });
    assert.equal(calls.at(-1).body.show_alert, true);
    assert.match(calls.at(-1).body.text, /9\. Ти — 3/u);
    assert.ok(calls.at(-1).body.text.length <= 200);
  });
}

test('підміна сесії, застарілий квиток, неможливі ходи', async t => {
  const calls = mockTelegram(t);
  const { ticket, seed } = await launch(calls, { message });
  for (const moves of [[], [[0, 0]], [[0, 1], [44, 1]], [[0, 1], [50, branch(seed, 2)]], [[0, 1], [4800, -branch(seed, 2)]], [[0, 1], [3000, -branch(seed, 2)]]]) {
    assert.equal((await post('score', { ticket, moves })).status, 400);
  }
  const moves = [[0, 1]];
  assert.equal((await post('score', { ticket: 'X' + ticket, moves })).status, 403);
  const future = Date.now() + 3601000;
  t.mock.method(Date, 'now', () => future);
  assert.equal((await post('score', { ticket, moves })).status, 410);
  assert.equal(calls.length, 1);
  assert.equal(replay(seed, Array.from({ length: 5000 }, (_, i) => [130 * i, -branch(seed, i + 1) || 1]), 650000), 5000);
});

test('менший результат не знижує рекорд, збій читання рейтингу не скасовує запис', async t => {
  const calls = mockTelegram(t, method => method === 'answerCallbackQuery' ? { ok: true } :
    { ok: false, description: method === 'setGameScore' ? 'Bad Request: BOT_SCORE_NOT_MODIFIED' : 'Unavailable' });
  const { ticket } = await launch(calls, { message });
  const result = await post('score', { ticket, moves: [[0, 1]] });
  assert.deepEqual(await result.json(), { improved: false, rows: null });
  assert.equal(calls[1].body.force, undefined);
});

test('HTML показує рейтинг, підтверджений рекорд можна поширити за натисканням', t => playRound(t, false));
test('HTML показує збережений рекорд навіть за повної відмови методів Telegram Games', t => playRound(t, true));

async function playRound(t, rejected) {
  scoreStorage(t);
  t.mock.method(console, 'warn', () => {});
  const calls = mockTelegram(t, method => rejected && method !== 'answerCallbackQuery'
    ? { ok: false, error_code: 400, description: 'Bad Request: message to edit not found' }
    : { ok: true, result: method === 'getGameHighScores' ? leaders.slice(0, 3) : true });
  const { url, seed } = await launch(calls, inlineGame);
  const html = await readFile(new URL('../Telegram Minigames/Racoon/Raccoon.html', import.meta.url), 'utf8');
  let clock = 1000, shares = 0, frame;
  const labels = [];
  const context = new Proxy({
    fillText: text => labels.push(text),
    createLinearGradient: () => ({ addColorStop() {} }),
    globalAlpha: 1
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const canvas = { getContext: () => context, getBoundingClientRect: () => ({ left: 0, top: 0, width: 420, height: 780 }) };
  const game = vm.createContext({
    location: url, URLSearchParams, atob: globalThis.atob, localStorage: {}, performance: { now: () => clock },
    window: { TelegramGameProxy: { shareScore() { shares++; } } },
    Path2D: class { moveTo() {} quadraticCurveTo() {} lineTo() {} }, Image: class { async decode() {} },
    document: { head: { append() {} }, createElement: () => ({}), body: { style: { setProperty() {} } }, querySelector: () => canvas },
    requestAnimationFrame: cb => { frame = cb; },
    fetch: (path, options) => worker.fetch(new Request(env.GAME_ORIGIN + path, options), env)
  });
  await vm.runInContext(html.split('<script>')[1].split('</script>')[0], game);
  assert.equal(game.branch(seed, 2), branch(seed, 2));
  frame(clock);
  game.act(1);
  frame(clock);
  game.act(1);
  for (const ms of [0, 16, 32, 40, 44]) frame(clock + ms);
  clock += 50;
  game.act(-branch(seed, 2));
  for (const ms of [0, 15, 50, 80, 110, 230, 400]) frame(clock + ms);
  clock += 410;
  await game.finish('Час вийшов');
  clock += 500;
  frame(clock);
  assert.equal(calls.find(c => c.method === 'setGameScore').body.score, 2);
  assert.ok(labels.includes('Ти'));
  assert.ok(labels.includes('РЕЙТИНГ ЧАТУ'));
  assert.ok(labels.includes('Новий особистий рекорд у чаті!'));
  assert.equal(labels.includes('Спробувати знову'), false);
  assert.equal(labels.includes('Поділитися рекордом'), !rejected);
  assert.equal(shares, 0);
  canvas.onpointerdown({ clientX: 180, clientY: 595 });
  assert.equal(shares, rejected ? 0 : 1);
  canvas.onpointerdown({ clientX: 210, clientY: 748 });
  assert.equal(vm.runInContext('state', game), 'home');
  canvas.onpointerdown({ clientX: 210, clientY: 670 });
  assert.equal(vm.runInContext('state', game), 'ready');
  assert.equal(vm.runInContext('n', game), 0);
  const count = calls.length;
  let requests = 0;
  const send = game.fetch;
  game.fetch = (...args) => { requests++; return send(...args); };
  for (let i = 0; i < 20; i++) {
    await game.saveRound(2, [[0, 1]]);
  }
  assert.equal(requests, 0);
  assert.equal(calls.length, count);
  vm.runInContext('freshUntil=0', game);
  await game.saveRound(2, [[0, 1]]);
  assert.equal(requests, 1);
  assert.equal(calls.length, count);
}

test('неоднозначна відмова Telegram перевіряється за фактичним рекордом', async t => {
  t.mock.method(console, 'warn', () => {});
  let saved = leaders;
  const calls = mockTelegram(t, method => method === 'setGameScore'
    ? { ok: false, error_code: 400, description: 'Bad Request: SCORE_INVALID' }
    : { ok: true, result: saved });
  const { ticket } = await launch(calls, { inline_message_id: 'abc' });
  const payload = { ticket, moves: [[0, 1]] };
  const existing = await (await post('score', payload)).json();
  assert.equal(existing.improved, false);
  assert.equal(existing.rows.find(row => row.me).score, 3);
  saved = [];
  assert.equal((await post('score', payload)).status, 422);
});

test('ліміт Telegram передається клієнту без другого запиту', async t => {
  t.mock.method(console, 'warn', () => {});
  const calls = mockTelegram(t, method => method === 'answerCallbackQuery' ? { ok: true } :
    { ok: false, error_code: 429, parameters: { retry_after: 31 } });
  const { ticket } = await launch(calls, { message });
  const response = await post('score', { ticket, moves: [[0, 1]] });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).retryAfter, 31);
  assert.equal(calls.length, 2);
});

test('під час затримки й ліміту гра зберігає найкращий із наступних раундів', async () => {
  const source = await readFile(new URL('../Telegram Minigames/Racoon/Raccoon.html', import.meta.url), 'utf8');
  const sent = [];
  let clock = 1000;
  const game = vm.createContext({
    max: Math.max, Date: { now: () => clock }, ticket: 'test',
    round: 1, status: '', rows: [], canShare: false,
    fetch: async (path, request) => {
      assert.equal(path, '/score');
      const score = JSON.parse(request.body).moves.length;
      sent.push(score);
      if (sent.length === 3) return Response.json({ retryAfter: 5 }, { status: 429 });
      return Response.json({ improved: true, rows: [{ me: true, score }] });
    }
  });
  vm.runInContext(source.slice(source.indexOf('let chatBest='), source.indexOf('async function finish')), game);
  const run = score => game.saveRound(++game.round, Array(score).fill([0, 1]));
  await Promise.all([run(4), run(8), run(6), run(12)]);
  assert.deepEqual(sent, [4, 12]);
  await run(15);
  await run(16);
  await run(5);
  assert.deepEqual(sent, [4, 12, 15]);
  clock += 5000;
  await run(3);
  assert.deepEqual(sent, [4, 12, 15, 16]);
  assert.equal(game.rows[0].score, 16);
  assert.equal(vm.runInContext('chatBest', game), 16);
});
