import { writeFile } from 'node:fs/promises';
import { baseline } from '../Zavod/store.js';

const catalog = baseline();
const { recipes } = catalog;
await writeFile(new URL('../Zavod/catalog.json', import.meta.url), JSON.stringify(catalog, null, 2) + '\n');
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const sql = recipes.map(row => `INSERT INTO recipes(id,base_id,color,data,revision,updated_at) VALUES(${quote(row.id)},${quote(row.id)},'all',${quote(JSON.stringify(row))},1,${quote(row.updatedAt)}) ON CONFLICT(id) DO NOTHING;`).join('\n');
await writeFile(new URL('../migrations/zavod/0002_seed.sql', import.meta.url), '-- Initial handwritten records. Never overwrite subsequent measurements.\n' + sql + '\n');
console.log(`Prepared ${recipes.length} rows.`);
