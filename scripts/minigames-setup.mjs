import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const configFile = 'wrangler.minigames.jsonc';
const { vars } = JSON.parse(await readFile(resolve(root, configFile), 'utf8'));
const localFile = resolve(root, '.minigames-bot.local.json');
const webhook = new URL('/hook', vars.GAME_ORIGIN).href;

async function readToken() {
  try {
    const credentials = JSON.parse((await readFile(localFile, 'utf8')).replace(/^\uFEFF/u, ''));
    const token = credentials.botToken.trim();
    if (/^\d+:[\w-]{20,}$/u.test(token)) return token;
  } catch (error) {
    if (error.code === 'ENOENT') await writeFile(localFile, '{"botToken":""}\n', { flag: 'wx', mode: 0o600 });
  }
  throw new Error('Встав токен від BotFather у поле botToken у .minigames-bot.local.json і повтори запуск.');
}

async function telegram(token, method, body = {}) {
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
  }).catch(() => null);
  if (!response) throw new Error('Немає з’єднання з api.telegram.org. Повтори запуск з доступом до мережі.');
  if (!response.ok || response.status !== 200) throw new Error('Telegram відхилив ' + method + ' (HTTP ' + response.status + ').');
  const result = await response.json();
  if (!result.ok) throw new Error('Telegram відхилив ' + method);
  return result.result;
}

function run(args) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', fail);
    child.once('exit', code => code === 0 ? done() : fail(new Error('Зупинено. Перевір повідомлення вище.')));
  });
}

async function setup() {
  const token = await readToken();
  const bot = await telegram(token, 'getMe');
  if (!bot.is_bot || bot.username?.toLowerCase() !== vars.BOT_USERNAME.toLowerCase()) {
    throw new Error('Токен належить @' + bot.username + '. Очікував @' + vars.BOT_USERNAME + '. Перевір BOT_USERNAME у ' + configFile);
  }
  if (!bot.supports_inline_queries) {
    throw new Error('У @BotFather виконай /setinline для @' + bot.username + ', вкажи «Обери гру» і запусти ще раз.');
  }
  const previous = await telegram(token, 'getWebhookInfo');
  if (previous.url && previous.url !== webhook) throw new Error('Цей бот вже підключений до іншого webhook. Налаштування залишено без змін.');

  const wrangler = 'node_modules/wrangler/bin/wrangler.js';
  const secret = randomBytes(32).toString('hex');
  const dir = await mkdtemp(resolve(tmpdir(), 'minigames-'));
  const secrets = resolve(dir, 'secrets.json');
  try {
    await writeFile(secrets, JSON.stringify({ BOT_TOKEN: token, HOOK_SECRET: secret }), { mode: 0o600 });
    await run([wrangler, 'deploy', '--config', configFile, '--secrets-file', secrets]);
  } finally {
    await rm(secrets, { force: true });
    await rm(dir, { recursive: true });
  }

  // Probe the actual deployment before routing any Telegram updates to it.
  let ready = false;
  for (let i = 0; i < 10 && !ready; i++) {
    const probe = await fetch(webhook, {
      method: 'POST', redirect: 'error', headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
      body: '{}', signal: AbortSignal.timeout(5000)
    }).catch(() => null);
    ready = probe?.ok && (await probe.text()) === 'ok';
    if (!ready) await new Promise(done => setTimeout(done, 3000));
  }
  if (!ready) throw new Error('Worker не відповів. Звір його адресу з GAME_ORIGIN у ' + configFile + ' і повтори запуск.');
  await telegram(token, 'setWebhook', {
    url: webhook, secret_token: secret, allowed_updates: ['message', 'inline_query', 'callback_query']
  });
  const check = await telegram(token, 'getWebhookInfo');
  if (check.url !== webhook) throw new Error('Не вдалося підтвердити webhook.');
  await telegram(token, 'setMyCommands', { commands: [
    { command: 'play', description: 'Зіграти в «Єнот-лісоруб»' },
    { command: 'help', description: 'Правила та гра з друзями' }
  ] });
  console.log('Webhook підключено. Введи @' + bot.username + ' і пробіл у чаті. Назва гри в BotFather має бути ' + vars.GAME_NAME + '.');
}

try {
  await run(['--test', 'tests/minigames.test.mjs']);
  await setup();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
