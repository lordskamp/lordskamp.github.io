import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// The offline game embeds the landscape. The web version caches it separately.
const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'outputs/minigames-site');
const source = await readFile(resolve(root, 'Telegram Minigames/Racoon/Raccoon.html'), 'utf8');
const image = source.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/u);
if (!image) throw new Error('Очікую вбудований фон у Raccoon.html');
const html = source.replace(image[0], '/forest.png');
await mkdir(out, { recursive: true });
await Promise.all([
  writeFile(resolve(out, 'index.html'), html),
  writeFile(resolve(out, 'forest.png'), Buffer.from(image[1], 'base64'))
]);
