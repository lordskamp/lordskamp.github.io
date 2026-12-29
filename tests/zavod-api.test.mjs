import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import worker, { verifyTelegram, processPhotoBatches } from '../api/zavod-worker.js';
import { baseline, findRecipe, csv } from '../Zavod/store.js';
import { CATALOG_OPTIONS, baseFor, measurementColor, practicalFor, recipeIdFor } from '../Zavod/catalog-base.js';
import { setupFor } from '../Zavod/setup-data.js';
import { refreshPendingMeasurements } from '../Zavod/measurement-input.js';

const TOKEN = 'test-bot-secret-only';
const owner = { id: 100, username: 'Lordskamp' };
const now = Math.floor(Date.now() / 1000);
function signed(user = owner, authDate = now) {
  const data = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify(user), query_id: 'test-query' });
  const check = [...data].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  data.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return data.toString();
}
function fixture({ beforeManagement, beforeModes } = {}) {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/zavod/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) {
    if (name === '0003_measurement_management.sql') beforeManagement?.(db);
    if (name === '0004_mode_calibrations.sql') beforeModes?.(db);
    db.exec(readFileSync(new URL('../migrations/zavod/' + name, import.meta.url), 'utf8'));
  }
  const DB = { prepare(sql) {
    const statement = db.prepare(sql); let values = [];
    return { bind(...args) { values = args; return this; }, async first() { return statement.get(...values) ?? null; }, async all() { return { results: statement.all(...values) }; }, execute() { const results = statement.all(...values); const changes = db.prepare('SELECT changes() AS changes').get().changes; return { results, meta: { changes } }; }, async run() { return this.execute(); } };
  }, async batch(statements) {
    db.exec('BEGIN');
    try { const results = statements.map(statement => statement.execute()); db.exec('COMMIT'); return results; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  } };
  const env = { DB, TELEGRAM_BOT_TOKEN: TOKEN, OWNER_USERNAME: 'Lordskamp', ALLOWED_ORIGINS: 'https://lordskamp.github.io' };
  async function call(path, { method = 'GET', body, initData, origin = 'https://lordskamp.github.io' } = {}) {
    const headers = { Origin: origin };
    if (initData) headers['X-Telegram-Init-Data'] = initData;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await worker.fetch(new Request('https://test.invalid' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    return { status: response.status, headers: response.headers, data: response.status === 204 ? null : await response.json() };
  }
  return { db, env, call };
}
const measurement = (overrides = {}) => ({ id: randomUUID(), baseId: 'vvgng-p-1-5', color: 'blue', mode: 'dual', note: 'Перевірено', extruder1: 142, extruder2: 196, dorn: 1.4, matrix: 2.45, sikoraWire: 1.37, sikoraOuter: 2.6, maxSpeed: 800, ...overrides });
const authenticated = (body, method = 'POST') => ({ body, method, initData: signed() });
const measurementRecipeId = row => recipeIdFor(row.baseId, row.color, row.optionId, row.mode, row.finalDiameter);

test('material and per-screw lead origins survive Worker storage and public calibration export', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const raw = measurement({material:'Docento',colorLead1:0,leadBasis1:'stop',colorLead2:1500,leadBasis2:'end'});
  const old = measurement({colorLead2:1400});
  for (const row of [old,raw]) {
    const saved = await call('/admin/measurements', authenticated(row));
    assert.equal(saved.status,200);
    assert.equal(saved.data.measurement.material,row.material);
  }
  const catalog = (await call('/catalog')).data;
  assert.equal(catalog.materialMeasurements,true);
  const current = catalog.calibrations.find(r => r.id === raw.id);
  const legacy = catalog.calibrations.find(r => r.id === old.id);
  assert.deepEqual([current.material,current.colorLead1,current.leadBasis1,current.leadBasis2],['Docento',0,'stop','end']);
  assert.equal(legacy.material,undefined);
  assert.equal(legacy.leadBasis2,undefined);
  for (const changes of [{material:'other'}, {colorLead1:30,leadBasis1:'bath'}]) {
    assert.equal((await call('/admin/measurements', authenticated(measurement(changes)))).status,400);
  }
});

test('Telegram: authentic signature only; no forged, expired, future, duplicate, or bot data', async () => {
  assert.deepEqual(await verifyTelegram(signed(), TOKEN, now), owner);
  for (const data of [signed().replace('Lordskamp', 'intruder'), signed(owner, now - 43201), signed(owner, now + 61), signed() + '&auth_date=' + now, signed({ ...owner, is_bot: true }), signed({ id: -1, username: 'Lordskamp' }), '']) assert.equal(await verifyTelegram(data, TOKEN, now), null);
  assert.equal(await verifyTelegram(signed(), 'wrong-token', now), null);
});
test('Owner is pinned once by signed Telegram identity, never by frontend username', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  assert.equal((await call('/admin/auth', { method: 'POST' })).status, 401);
  assert.equal((await call('/admin/auth', { method: 'POST', initData: signed({ id: 200, username: 'Someone' }) })).status, 403);
  assert.equal((await call('/admin/auth', authenticated())).status, 200);
  assert.equal((await call('/admin/auth', { method: 'POST', initData: signed({ id: 200, username: 'Lordskamp' }) })).status, 403);
  assert.equal((await call('/admin/auth', { method: 'POST', initData: signed({ id: 100, username: 'Renamed' }) })).status, 200);
  assert.equal(db.prepare("SELECT value FROM settings WHERE name='owner_id'").get().value, '100');
});
test('Public catalogue includes 37 original rows and retains unknown numbers as null', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const response = await call('/catalog'); assert.equal(response.status, 200); assert.equal(response.data.recipes.length, 37);
  assert.equal(findRecipe(response.data, 'vvgng-p', 1.5, 'blue').maxSpeed, 800);
  assert.equal(findRecipe(response.data, 'pv3', 0.75, 'blue').extruder1, null);
  assert.equal(findRecipe(response.data, 'pv1', 1.5, 'blue').sikoraOuter, 2.85);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://lordskamp.github.io');
});
test('Writes require authentication and permitted origin; every saved numerical measurement is public practical data', async t => {
  const { call, db } = fixture(); t.after(() => db.close()); const draft = measurement();
  assert.equal((await call('/admin/measurements', { method: 'POST', body: draft })).status, 401);
  assert.equal((await call('/admin/measurements', { ...authenticated(draft), origin: 'https://evil.invalid' })).status, 403);
  assert.equal((await call('/admin/measurements', authenticated(draft))).status, 200);
  const catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.calibrations.length, 1); assert.equal(catalogue.calibrations[0].extruder1, 142);
  assert.equal(catalogue.calibrations[0].note, undefined); assert.equal(catalogue.calibrations[0].createdBy, undefined);
  assert.equal(setupFor('vvgng-p', 1.5, catalogue, 'blue').effective.extruder1, 142);
  const journal = await call('/admin/measurements', { initData: signed() });
  assert.equal(journal.data.measurements.length, 1); assert.equal(journal.data.measurements[0].extruder1, 142);
});
test('Save retries are idempotent but cannot mutate an existing measurement', async t => {
  const { call, db } = fixture(); t.after(() => db.close()); const draft = measurement();
  const first = await call('/admin/measurements', authenticated(draft));
  const retry = await call('/admin/measurements', authenticated(draft));
  assert.deepEqual(first, retry);
  assert.equal((await call('/admin/measurements', authenticated({ ...draft, extruder1: 160 }))).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM measurements').get().n, 1);
});
test('Apply shared dual mode, optimistic conflicts, legacy history link, seed replay and cross-session persistence', async t => {
  const { call, db, env } = fixture(); t.after(() => db.close()); const draft = measurement();
  await call('/admin/measurements', authenticated(draft));
  const path = '/admin/recipes/' + draft.baseId + '~blue';
  const publish = authenticated({ measurementId: draft.id, expectedRevision: 0 }, 'PUT');
  assert.equal((await call(path, publish)).data.recipe.revision, 1);
  assert.equal((await call(path, publish)).data.recipe.revision, 1);
  const data = (await call('/catalog')).data;
  assert.equal(data.recipes.find(row => row.id === measurementRecipeId(draft)).extruder1, 142);
  for (const color of ['blue', 'brown', 'black', 'yellow-green']) assert.equal(setupFor('vvgng-p', 1.5, data, color).effective.extruder1, 142);
  const second = measurement({ extruder1: 144 }); await call('/admin/measurements', authenticated(second));
  assert.equal((await call(path, authenticated({ measurementId: second.id, expectedRevision: 0 }, 'PUT'))).status, 409);
  assert.equal((await call(path, authenticated({ measurementId: second.id, expectedRevision: 1 }, 'PUT'))).data.recipe.revision, 2);
  const history = await call('/admin/history/' + draft.baseId + '~blue', { initData: signed() });
  assert.equal(history.data.history[0].extruder1, 142);
  db.exec(readFileSync(new URL('../migrations/zavod/0002_seed.sql', import.meta.url), 'utf8'));
  const fresh = await worker.fetch(new Request('https://test.invalid/catalog'), { ...env });
  assert.equal((await fresh.json()).recipes.find(row => row.id === measurementRecipeId(draft)).extruder1, 144);
});
test('retry of an old failed snapshot revalidates omitted fields before a fresh explicit save', async t => {
  const option = CATALOG_OPTIONS.find(row => row.brand === 'H07V-K');
  const base = baseFor(option.id, 4);
  const entered = measurement({ baseId: base.id, optionId: option.id, section: 4, color: 'all', mode: 'dual', extruder1: 56, extruder2: 82, colorLead1: 300, colorLead2: 2000 });
  const legacy = { ...entered }; delete legacy.colorLead1;
  const { call, db } = fixture({ beforeManagement(legacyDb) {
    legacyDb.prepare('INSERT INTO measurements(id, base_id, color, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(legacy.id, legacy.baseId, legacy.color, JSON.stringify(legacy), '2026-10-01T10:00:00.000Z', '100');
  } }); t.after(() => db.close());
  const pending = { entries: [{ mode: 'dual', id: legacy.id, expectedRevision: 0, recorded: true, published: false }] };
  const retry = await call('/admin/measurements', authenticated({ ...entered, id: pending.entries[0].id }));
  assert.equal(retry.status, 409);
  assert.match(retry.data.error, /цим номером уже існує/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM measurements').get().n, 1);
  assert.equal(JSON.parse(db.prepare('SELECT data FROM measurements WHERE id = ?').get(legacy.id).data).colorLead1, undefined);
  pending.entries[0].conflict = true;
  assert.equal(refreshPendingMeasurements(pending, { revisionFor: () => 0, createId: randomUUID }), 1);
  const renewed = pending.entries[0]; assert.notEqual(renewed.id, legacy.id);
  assert.equal(renewed.recorded, false);
  assert.equal((await call('/admin/measurements', authenticated({ ...entered, id: renewed.id }))).status, 200);
  const publish = authenticated({ measurementId: renewed.id, expectedRevision: renewed.expectedRevision }, 'PUT');
  const result = await call('/admin/recipes/' + encodeURIComponent(measurementRecipeId(entered)), publish);
  assert.equal(result.status, 200);
  assert.deepEqual([result.data.recipe.extruder1, result.data.recipe.extruder2, result.data.recipe.colorLead1, result.data.recipe.colorLead2], [56, 82, 300, 2000]);
  assert.equal((await call('/admin/measurements', authenticated({ ...entered, id: renewed.id }))).status, 200);
  assert.equal((await call('/admin/recipes/' + encodeURIComponent(measurementRecipeId(entered)), publish)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM measurements').get().n, 2);
});

test('Partial measurements keep absent values null; unknown mode cannot be applied', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const draft = measurement({ mode: 'unknown', extruder1: null });
  const stored = await call('/admin/measurements', authenticated(draft)); assert.equal(stored.data.measurement.extruder1, null);
  assert.equal((await call('/admin/recipes/' + draft.baseId + '~blue', authenticated({ measurementId: draft.id, expectedRevision: 0 }, 'PUT'))).status, 400);
  for (const overrides of [{ matrix: -1 }, { extruder1: '140' }, { sikoraWire: 1500 }, { color: 'missing' }, { baseId: 'missing' }, { note: 'a'.repeat(2001) }]) assert.equal((await call('/admin/measurements', authenticated(measurement(overrides)))).status, 400);
  const single = await call('/admin/measurements', authenticated(measurement({ mode: 'single', extruder2: 160 })));
  assert.equal(single.data.measurement.extruder2, null);
});

test('a cable present only in the printed catalogue can receive its first owner measurement', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const option = CATALOG_OPTIONS.find(row => row.brand === 'ПВ5');
  const base = baseFor(option.id, .5);
  const draft = measurement({ baseId: base.id, optionId: option.id, color: 'all', mode: 'single', extruder1: 60, extruder2: null, maxSpeed: 300 });
  const saved = await call('/admin/measurements', authenticated(draft));
  assert.equal(saved.status, 200);
  assert.equal(saved.data.measurement.optionId, option.id);
  const result = await call('/admin/recipes/' + base.id, authenticated({ measurementId: draft.id, expectedRevision: 0 }, 'PUT'));
  assert.equal(result.status, 200);
  assert.equal(result.data.recipe.cableId, option.id);
  assert.equal(result.data.recipe.origin, 'measurement');
  assert.equal(result.data.recipe.source, 'IMG_3850.JPG');
  const catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.find(row => row.id === measurementRecipeId(draft)).extruder1, 60);
  assert(catalogue.cables.some(row => row.id === option.id));
  assert.equal((await call('/admin/measurements', authenticated(measurement({ baseId: option.id + '-invalid' })))).status, 400);
  assert.equal((await call('/admin/measurements', authenticated(measurement({ optionId: option.id })))).status, 400);
});
test('thread diameter measurements stay independent, public and reversible without changing metallic settings', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const option = CATALOG_OPTIONS.find(row => row.id === 'thread-bundle'), base = baseFor(option.id, 1);
  const initial = (await call('/catalog')).data;
  const originalMetalRecipes = initial.recipes;
  const originalMetalSetup = setupFor('h07v-k--h07v-k', 4, initial, 'blue').effective;
  assert.equal(initial.cables.at(-1).id, option.id);
  assert.equal(initial.cables.at(-1).coreKind, 'thread');
  const rows = [[1.5, 50, 700], [1.7, 63.6, 700], [2.1, 84.8, 600]].map(([finalDiameter, extruder1, maxSpeed]) => measurement({
    baseId: base.id, optionId: option.id, finalDiameter, color: 'all', mode: 'single', extruder1, extruder2: 0, maxSpeed,
    dorn: .95, matrix: Math.round((finalDiameter + .2) * 100) / 100, sikoraWire: null, sikoraOuter: null, note: 'THREAD_PRIVATE_NOTE',
  }));
  for (const row of rows) {
    const saved = await call('/admin/measurements', authenticated(row));
    assert.equal(saved.status, 200); assert.equal(saved.data.measurement.finalDiameter, row.finalDiameter);
    assert.equal(saved.data.measurement.optionId, option.id); assert.equal(saved.data.measurement.extruder2, null);
    const applied = await call('/admin/recipes/' + encodeURIComponent(measurementRecipeId(row)), authenticated({ measurementId: row.id, expectedRevision: 0 }, 'PUT'));
    assert.equal(applied.status, 200); assert.equal(applied.data.recipe.source, null);
  }
  const catalog = (await call('/catalog')).data;
  assert.deepEqual(catalog.recipes.filter(row => row.optionId !== option.id), originalMetalRecipes);
  assert.deepEqual(setupFor('h07v-k--h07v-k', 4, catalog, 'blue').effective, originalMetalSetup);
  assert.equal(catalog.calibrations.filter(row => row.optionId === option.id).length, 3);
  assert.equal(JSON.stringify(catalog).includes('THREAD_PRIVATE_NOTE'), false);
  assert.equal(new Set(rows.map(measurementRecipeId)).size, 3);
  assert.equal(recipeIdFor(base.id, 'all', option.id, 'single', '1,50'), measurementRecipeId(rows[0]));
  assert.equal((await call('/admin/recipes/' + encodeURIComponent(measurementRecipeId(rows[0])), authenticated({ measurementId: rows[1].id, expectedRevision: 1 }, 'PUT'))).status, 400);
  for (const row of rows) {
    const published = catalog.recipes.find(record => record.id === measurementRecipeId(row));
    assert.equal(published.mode, 'single'); assert.equal(published.finalDiameter, row.finalDiameter);
    assert.equal(published.origin, 'measurement');
    assert.equal(published.optionId, option.id);
    const practical = practicalFor(option.id, 1, catalog, 'single', 'white', { finalDiameter: row.finalDiameter });
    assert.deepEqual([practical.extruder1, practical.extruder2, practical.maxSpeed], [row.extruder1, null, row.maxSpeed]);
    assert.equal(practical.finalDiameter, row.finalDiameter); assert.equal(practical.sikoraOuter, null);
  }
  assert.equal(practicalFor(option.id, 1, catalog, 'single', 'white', { finalDiameter: 4 }).extruder1, null);
  assert.equal(practicalFor(option.id, 1, catalog, 'single').extruder1, null);
  assert.equal(practicalFor(option.id, 1, catalog, 'dual', 'blue', { finalDiameter: 1.7 }).mode, 'single');
  const newer = { ...rows[0], id: randomUUID(), extruder1: 52 };
  assert.equal((await call('/admin/measurements', authenticated(newer))).status, 200);
  const sizedPath = '/admin/recipes/' + encodeURIComponent(measurementRecipeId(newer));
  assert.equal((await call(sizedPath, authenticated({ measurementId: newer.id, expectedRevision: 0 }, 'PUT'))).status, 409);
  assert.equal((await call(sizedPath, authenticated({ measurementId: newer.id, expectedRevision: 1 }, 'PUT'))).status, 200);
  assert.equal((await call('/admin/measurements', authenticated(newer))).status, 200);
  assert.equal((await call(sizedPath, authenticated({ measurementId: newer.id, expectedRevision: 1 }, 'PUT'))).data.recipe.revision, 2);
  assert.equal((await call('/admin/measurements/' + newer.id, { method: 'DELETE', initData: signed() })).status, 200);
  const restored = (await call('/catalog')).data;
  assert.equal(restored.recipes.find(row => row.id === measurementRecipeId(rows[0])).extruder1, 50);
  assert.equal(restored.recipes.find(row => row.id === measurementRecipeId(rows[1])).extruder1, 63.6);
  assert.equal(restored.recipes.find(row => row.id === measurementRecipeId(rows[2])).extruder1, 84.8);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM recipe_aliases').get().n, 0);
});

test('new thread saves require a diameter and reject dual, colour or dye while legacy records remain intact', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const optionId = 'thread-bundle', base = baseFor(optionId, 1);
  const row = measurement({ baseId: base.id, optionId, finalDiameter: 1.7, color: 'all', mode: 'single', extruder1: 63.6,
    extruder2: null, maxSpeed: 700, dorn: .95, matrix: 1.9, sikoraWire: null, sikoraOuter: null });
  for (const invalid of [undefined, null, '', 0, -1, 1001, Infinity, '1.7']) assert.equal((await call('/admin/measurements', authenticated({ ...row, id: randomUUID(), finalDiameter: invalid }))).status, 400);
  for (const invalid of [{ mode: 'dual' }, { mode: 'unknown' }, { extruder2: 20 }, { color: 'blue' }, { colorLead1: 0 }, { colorLead2: 300 }]) assert.equal((await call('/admin/measurements', authenticated({ ...row, id: randomUUID(), ...invalid }))).status, 400);
  const legacy = { ...row, id: randomUUID(), mode: 'dual', extruder2: 80, colorLead2: 300 }; delete legacy.finalDiameter;
  const legacyBytes = JSON.stringify(legacy);
  db.prepare('INSERT INTO measurements(id, base_id, color, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(legacy.id, legacy.baseId, legacy.color, legacyBytes, '2026-10-01T10:00:00.000Z', '100');
  const catalog = (await call('/catalog')).data;
  assert.equal(catalog.calibrations.find(record => record.id === legacy.id).finalDiameter, undefined);
  assert.equal(practicalFor(optionId, 1, catalog, 'single', 'white', { finalDiameter: 1.7 }).extruder1, null);
  assert.equal(practicalFor(optionId, 1, catalog, 'dual', 'white', { finalDiameter: 1.7 }).extruder1, null);
  assert.equal((await call('/admin/measurements', authenticated({ ...row, id: legacy.id }))).status, 409);
  assert.equal(db.prepare('SELECT data FROM measurements WHERE id = ?').get(legacy.id).data, legacyBytes);
  assert.equal((await call('/admin/measurements', { initData: signed() })).data.measurements[0].mode, 'dual');
  assert.equal((await call('/admin/measurements', authenticated(row))).status, 200);
  const unsized = recipeIdFor(row.baseId, row.color, row.optionId, row.mode);
  assert.equal((await call('/admin/recipes/' + encodeURIComponent(unsized), authenticated({ measurementId: row.id, expectedRevision: 0 }, 'PUT'))).status, 400);
  const metal = measurement({ finalDiameter: 1.7 });
  const storedMetal = await call('/admin/measurements', authenticated(metal));
  assert.equal(storedMetal.status, 200); assert.equal(storedMetal.data.measurement.finalDiameter, undefined);
  assert.equal(recipeIdFor(metal.baseId, metal.color, metal.optionId, metal.mode, 1.7), recipeIdFor(metal.baseId, metal.color, metal.optionId, metal.mode));
});

test('PV3 single and yellow-green measurements persist independently and retain unused original anchors', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const option = CATALOG_OPTIONS.find(row => row.practicalCableId === 'pv3'), base = baseFor(option.id, .75);
  const single = measurement({baseId:base.id,optionId:option.id,color:measurementColor(option.id,'single'),mode:'single',extruder1:70,extruder2:null,maxSpeed:340});
  assert.equal((await call('/admin/measurements',authenticated(single))).status,200);
  assert.equal((await call('/admin/recipes/'+base.id,authenticated({measurementId:single.id,expectedRevision:1},'PUT'))).status,200);
  let catalog = (await call('/catalog')).data;
  const originalDual = setupFor(option.id,.75,catalog,'yellow-green');
  assert.deepEqual([originalDual.effective.extruder1,originalDual.effective.extruder2,originalDual.effective.workingSpeed],[65,85,350]);
  const dual = measurement({baseId:base.id,optionId:option.id,color:measurementColor(option.id,'dual'),mode:'dual',extruder1:66,extruder2:86,maxSpeed:345});
  assert.equal((await call('/admin/measurements',authenticated(dual))).status,200);
  assert.equal((await call('/admin/recipes/'+measurementRecipeId(dual),authenticated({measurementId:dual.id,expectedRevision:0},'PUT'))).status,200);
  catalog = (await call('/catalog')).data;
  for (const color of ['brown','white','blue']) {
    const result = setupFor(option.id,.75,catalog,color);
    assert.deepEqual([result.effective.extruder1,result.effective.extruder2,result.effective.workingSpeed],[70,null,340]);
  }
  const striped = setupFor(option.id,.75,catalog,'yellow-green');
  assert.deepEqual([striped.effective.extruder1,striped.effective.extruder2,striped.effective.workingSpeed],[66,86,345]);
  assert.deepEqual(setupFor(option.id,.75,catalog,'black').effective, striped.effective);
  assert.equal(catalog.recipes.find(row => row.id === measurementRecipeId(single)).extruder1,70);
  assert.equal(catalog.recipes.find(row => row.id === measurementRecipeId(dual)).extruder1,66);
  assert.equal(catalog.recipes.find(row => row.id === base.id).origin,'handwritten');
  assert.equal((await call('/admin/measurements',{initData:signed()})).data.measurements.length,2);
});

test('H and ПВ colour validation follows the same modes as the public setup', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  for (const optionId of ['h07v-k--h07v-k', 'pv3--pv3', 'pv5--pv5', 'pvs-380--pvs']) {
    const option = CATALOG_OPTIONS.find(row => row.id === optionId), base = baseFor(optionId, option.sections[0]);
    const draft = { baseId: base.id, optionId, mode: 'single', extruder1: 75, extruder2: null };
    for (const color of ['black', 'yellow-green']) assert.equal((await call('/admin/measurements', authenticated(measurement({ ...draft, color })))).status, 400);
    for (const color of ['blue', 'brown', 'red']) assert.equal((await call('/admin/measurements', authenticated(measurement({ ...draft, color })))).status, 200);
    for (const color of ['all', 'blue', 'yellow-green']) assert.equal((await call('/admin/measurements', authenticated(measurement({ ...draft, color, mode: 'dual', extruder1: 53.7, extruder2: 72.2 })))).status, 200);
  }
});

test('Journal pagination never skips records with identical timestamps', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const insert = db.prepare('INSERT INTO measurements(id, base_id, color, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 102; i++) { const row = measurement(); insert.run(row.id, row.baseId, row.color, JSON.stringify(row), '2026-09-29T00:00:00.000Z', '100'); }
  const first = await call('/admin/measurements', { initData: signed() });
  const next = await call('/admin/measurements?before=' + encodeURIComponent(first.data.next), { initData: signed() });
  assert.equal(first.data.measurements.length, 100); assert.equal(next.data.measurements.length, 2);
  assert.equal(new Set([...first.data.measurements, ...next.data.measurements].map(row => row.id)).size, 102);
});
test('Both extruders keep independent colour leads, including zero, and single mode clears unused extruder fields', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const draft = measurement({ colorLead1: 0, colorLead2: 1250 });
  assert.equal((await call('/admin/measurements', authenticated(draft))).status, 200);
  const applied = await call('/admin/recipes/' + recipeIdFor(draft.baseId, draft.color), authenticated({ measurementId: draft.id, expectedRevision: 0 }, 'PUT'));
  assert.equal(applied.data.recipe.colorLead1, 0);
  assert.equal(applied.data.recipe.colorLead2, 1250);
  for (const overrides of [{ colorLead1: -1 }, { colorLead2: -1 }, { colorLead1: 10.5 }, { colorLead2: 12.5 }, { extruder1: 0 }, { color: 'black', mode: 'single' }, { color: 'yellow-green', mode: 'single' }]) {
    assert.equal((await call('/admin/measurements', authenticated(measurement(overrides)))).status, 400);
  }
  const single = await call('/admin/measurements', authenticated(measurement({ mode: 'single', colorLead1: 300, colorLead2: 2000 })));
  assert.equal(single.data.measurement.colorLead1, 300);
  assert.equal(single.data.measurement.colorLead2, null);
  assert.equal(single.data.measurement.extruder2, null);
});

test('Measurement deletion is authenticated, reversible and idempotent; deleted drafts cannot be applied or silently restored', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const draft = measurement(); await call('/admin/measurements', authenticated(draft));
  const path = '/admin/measurements/' + draft.id;
  assert.equal((await call(path, { method: 'DELETE' })).status, 401);
  assert.equal((await call(path, { method: 'DELETE', initData: signed({ id: 200, username: 'Someone' }) })).status, 403);
  assert.equal((await call(path, { method: 'DELETE', initData: signed(), origin: 'https://evil.invalid' })).status, 403);
  const deleted = await call(path, { method: 'DELETE', initData: signed() });
  assert.equal(deleted.status, 200); assert.equal(deleted.data.catalogChanged, true);
  assert.equal((await call(path, { method: 'DELETE', initData: signed() })).status, 200);
  assert.equal((await call('/admin/measurements', { initData: signed() })).data.measurements.length, 0);
  assert.equal((await call('/admin/measurements', authenticated(draft))).status, 409);
  assert.equal((await call('/admin/recipes/' + draft.baseId + '~blue', authenticated({ measurementId: draft.id, expectedRevision: 0 }, 'PUT'))).status, 404);
  const restored = await call(path + '/restore', { method: 'POST', initData: signed() });
  assert.equal(restored.status, 200); assert.equal(restored.data.published, false);
  assert.equal((await call('/admin/measurements', { initData: signed() })).data.measurements.length, 1);
  assert.equal((await call('/admin/measurements', authenticated(draft))).status, 200);
  assert.equal((await call('/catalog')).headers.get('Access-Control-Allow-Methods').includes('DELETE'), true);
});

test('Deleting the applied measurement reverts the previous mode value, then retires an empty mode override without losing revision checks', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const first = measurement({ extruder1: 145 }), second = measurement({ extruder1: 150 });
  const recipeId = measurementRecipeId(first), path = '/admin/recipes/' + recipeId;
  for (const [draft, revision] of [[first, 0], [second, 1]]) {
    await call('/admin/measurements', authenticated(draft));
    assert.equal((await call(path, authenticated({ measurementId: draft.id, expectedRevision: revision }, 'PUT'))).status, 200);
  }
  assert.equal((await call('/admin/measurements/' + second.id, { method: 'DELETE', initData: signed() })).data.catalogChanged, true);
  let catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.find(row => row.id === recipeId).extruder1, 145);
  assert.equal(catalogue.recipeRevisions[recipeId], 3);
  assert((await call('/admin/history/' + recipeId, { initData: signed() })).data.history.every(row => row.measurementId !== second.id));
  const deleted = await call('/admin/measurements/' + first.id, { method: 'DELETE', initData: signed() });
  assert.equal(deleted.data.catalogChanged, true);
  catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.some(row => row.id === recipeId), false);
  assert.equal(catalogue.recipeRevisions[recipeId], 4);
  assert.equal(findRecipe(catalogue, 'vvgng-p', 1.5, 'blue').extruder1, 140);
  assert.equal((await call('/admin/history/' + recipeId, { initData: signed() })).data.history.length, 0);
  await call('/admin/measurements/' + second.id + '/restore', { method: 'POST', initData: signed() });
  assert.equal((await call('/catalog')).data.recipes.some(row => row.id === recipeId), false);
  assert.equal((await call('/catalog')).data.calibrations.some(row => row.measurementId === second.id), false);
  assert.equal((await call(path, authenticated({ measurementId: second.id, expectedRevision: 0 }, 'PUT'))).status, 409);
  const applied = await call(path, authenticated({ measurementId: second.id, expectedRevision: 4 }, 'PUT'));
  assert.equal(applied.status, 200); assert.equal(applied.data.recipe.revision, 5);
  assert.equal(applied.data.recipe.extruder1, 150);
  assert.equal((await call('/catalog')).data.calibrations.find(row => row.measurementId === second.id).extruder1, 150);
});

test('Restoring a removed historical measurement keeps it out of forecasts and rollback until explicit reapplication', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const first = measurement({ extruder1: 145 }), second = measurement({ extruder1: 150 }), recipeId = measurementRecipeId(first);
  for (const [row, revision] of [[first, 0], [second, 1]]) {
    await call('/admin/measurements', authenticated(row));
    await call('/admin/recipes/' + recipeId, authenticated({ measurementId: row.id, expectedRevision: revision }, 'PUT'));
  }
  await call('/admin/measurements/' + first.id, { method: 'DELETE', initData: signed() });
  await call('/admin/measurements/' + first.id + '/restore', { method: 'POST', initData: signed() });
  assert.equal((await call('/catalog')).data.calibrations.some(row => row.measurementId === first.id), false);
  await call('/admin/measurements/' + second.id, { method: 'DELETE', initData: signed() });
  const catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.some(row => row.id === recipeId), false);
  assert.equal(catalogue.calibrations.length, 0);
  assert.equal((await call('/admin/measurements', { initData: signed() })).data.measurements.length, 1);
});

test('Every saved calibration is public and newer partial measurements preserve earlier known fields', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const first = measurement({ extruder1: 140 }), partial = measurement({ extruder1: 145, maxSpeed: null, matrix: null }), draft = measurement({ extruder1: 155, maxSpeed: null, matrix: null });
  const recipeId = measurementRecipeId(first), path = '/admin/recipes/' + recipeId;
  for (const [row, revision] of [[first, 0], [partial, 1]]) {
    await call('/admin/measurements', authenticated(row));
    db.prepare('UPDATE measurements SET created_at = ? WHERE id = ?').run(`2026-10-01T10:00:0${revision}.000Z`, row.id);
    await call(path, authenticated({ measurementId: row.id, expectedRevision: revision }, 'PUT'));
  }
  await call('/admin/measurements', authenticated(draft));
  db.prepare('UPDATE measurements SET created_at = ? WHERE id = ?').run('2026-10-01T10:00:02.000Z', draft.id);
  let catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.calibrations.length, 3);
  assert.equal(catalogue.calibrations.find(row => row.measurementId === first.id).maxSpeed, 800);
  assert.equal(catalogue.calibrations.find(row => row.measurementId === partial.id).maxSpeed, null);
  assert.equal(catalogue.calibrations.some(row => row.measurementId === draft.id), true);
  assert(catalogue.calibrations.every(row => row.note === undefined && row.origin === 'measurement'));
  assert.equal(setupFor('vvgng-p', 1.5, catalogue, 'blue').effective.extruder1, 155);
  assert.equal(setupFor('vvgng-p', 1.5, catalogue, 'blue').effective.workingSpeed, 800);
  await call('/admin/measurements/' + first.id, { method: 'DELETE', initData: signed() });
  catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.calibrations.length, 2); assert.equal(catalogue.calibrations.some(row => row.measurementId === first.id), false);
  assert.equal(catalogue.recipes.find(row => row.id === recipeId).extruder1, 145);
});

test('Concurrent deletion of previous and current calibrations cannot restore a deleted value', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const first = measurement({ extruder1: 145 }), second = measurement({ extruder1: 150 });
  const recipeId = measurementRecipeId(first);
  for (const [row, revision] of [[first, 0], [second, 1]]) {
    await call('/admin/measurements', authenticated(row));
    await call('/admin/recipes/' + recipeId, authenticated({ measurementId: row.id, expectedRevision: revision }, 'PUT'));
  }
  const deleted = await Promise.all([second, first].map(row => call('/admin/measurements/' + row.id, { method: 'DELETE', initData: signed() })));
  assert(deleted.every(result => result.status === 200));
  const catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.some(row => row.id === recipeId), false);
  assert.equal(catalogue.calibrations.length, 0);
  assert.equal((await call('/admin/measurements', { initData: signed() })).data.measurements.length, 0);
});

test('Deleting a shared calibration retires its mode slot while preserving original practical values', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const draft = measurement({ color: 'all' });
  await call('/admin/measurements', authenticated(draft));
  await call('/admin/recipes/' + draft.baseId, authenticated({ measurementId: draft.id, expectedRevision: 1 }, 'PUT'));
  await call('/admin/measurements/' + draft.id, { method: 'DELETE', initData: signed() });
  const restored = (await call('/catalog')).data.recipes.find(row => row.id === draft.baseId);
  assert.equal(restored.origin, 'handwritten'); assert.equal(restored.extruder1, 140); assert.equal(restored.revision, 1);
  assert.equal((await call('/catalog')).data.recipes.some(row => row.id === measurementRecipeId(draft)), false);
  assert.equal((await call('/catalog')).data.recipeRevisions[measurementRecipeId(draft)], 2);
});

test('Different marketing options sharing one handwritten base keep independent calibrations', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const options = CATALOG_OPTIONS.filter(row => row.practicalCableId === 'pv1').slice(0, 2);
  assert.equal(options.length, 2);
  const base = baseFor(options[0].id, 1.5);
  assert.equal(baseFor(options[1].id, 1.5).id, base.id);
  for (const [index, option] of options.entries()) {
    const draft = measurement({ baseId: base.id, optionId: option.id, color: 'all', mode: 'single', extruder1: 80 + index, extruder2: null });
    await call('/admin/measurements', authenticated(draft));
    const result = await call('/admin/recipes/' + encodeURIComponent(measurementRecipeId(draft)), authenticated({ measurementId: draft.id, expectedRevision: 0 }, 'PUT'));
    assert.equal(result.status, 200); assert.equal(result.data.recipe.optionId, option.id);
  }
  const recipes = (await call('/catalog')).data.recipes;
  for (const [index, option] of options.entries()) assert.equal(recipes.find(row => row.id === recipeIdFor(base.id, 'all', option.id, 'single')).extruder1, 80 + index);
  assert.equal(recipes.find(row => row.id === base.id).origin, 'handwritten');
});

test('Management migration preserves existing option-specific measurement, revision and history', async t => {
  const option = CATALOG_OPTIONS.find(row => row.practicalCableId === 'pv1'), base = baseFor(option.id, 1.5);
  const draft = measurement({ baseId: base.id, optionId: option.id, color: 'all', mode: 'single' });
  const legacyData = { ...draft, id: base.id, measurementId: draft.id, origin: 'measurement', source: base.source };
  const { call, db } = fixture({ beforeManagement(legacyDb) {
    legacyDb.prepare('INSERT INTO measurements(id, base_id, color, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(draft.id, base.id, 'all', JSON.stringify(draft), '2026-10-01T00:00:00.000Z', '100');
    legacyDb.prepare('UPDATE recipes SET data = ?, revision = revision + 1 WHERE id = ?').run(JSON.stringify(legacyData), base.id);
  } }); t.after(() => db.close());
  const canonicalId = recipeIdFor(base.id, 'all', option.id, 'single'), catalogue = (await call('/catalog')).data;
  const migrated = catalogue.recipes.find(row => row.id === canonicalId);
  assert.equal(migrated.optionId, option.id); assert.equal(migrated.measurementId, draft.id); assert.equal(migrated.revision, 2);
  const history = (await call('/admin/history/' + encodeURIComponent(canonicalId), { initData: signed() })).data.history;
  assert.equal(history[0].origin, 'handwritten'); assert.equal(history[0].id, canonicalId);
  await call('/admin/measurements/' + draft.id, { method: 'DELETE', initData: signed() });
  assert.equal((await call('/catalog')).data.recipes.some(row => row.id === canonicalId), false);
  assert.equal((await call('/catalog')).data.recipeRevisions[canonicalId], 3);
});

test('Deleting a migrated calibration never restores a sibling marketing option from old shared history', async t => {
  const options = CATALOG_OPTIONS.filter(row => row.practicalCableId === 'pv1').slice(0, 2), base = baseFor(options[0].id, 1.5);
  const drafts = options.map((option, index) => measurement({ baseId: base.id, optionId: option.id, color: 'all', mode: 'single', extruder1: 80 + index }));
  const { call, db } = fixture({ beforeManagement(legacyDb) {
    for (const row of drafts) {
      legacyDb.prepare('INSERT INTO measurements(id, base_id, color, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, base.id, 'all', JSON.stringify(row), '2026-10-01T00:00:00.000Z', '100');
      const data = { ...row, id: base.id, measurementId: row.id, origin: 'measurement', source: base.source };
      legacyDb.prepare('UPDATE recipes SET data = ?, revision = revision + 1 WHERE id = ?').run(JSON.stringify(data), base.id);
    }
  } }); t.after(() => db.close());
  await call('/admin/measurements/' + drafts[1].id, { method: 'DELETE', initData: signed() });
  const catalogue = (await call('/catalog')).data;
  const recovered = catalogue.recipes.find(row => row.id === recipeIdFor(base.id, 'all', options[0].id, 'single'));
  assert.equal(recovered.measurementId, drafts[0].id); assert.equal(recovered.extruder1, 80);
  assert.equal(catalogue.recipes.some(row => row.id === recipeIdFor(base.id, 'all', options[1].id, 'single')), false);
  assert.equal(catalogue.calibrations.length, 1); assert.equal(catalogue.calibrations[0].optionId, options[0].id);
});

test('Black and yellow-green share a dual calibration, while single mode stays independent and deletion restores the previous dual value', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const option = CATALOG_OPTIONS.find(row => row.practicalCableId === 'pv3'), base = baseFor(option.id, .75);
  const single = measurement({ baseId: base.id, optionId: option.id, color: 'all', mode: 'single', extruder1: 70, extruder2: null, maxSpeed: 340 });
  const striped = measurement({ baseId: base.id, optionId: option.id, color: 'yellow-green', mode: 'dual', extruder1: 66, extruder2: 86, maxSpeed: 345 });
  const black = measurement({ baseId: base.id, optionId: option.id, color: 'black', mode: 'dual', extruder1: 68, extruder2: 90, maxSpeed: 330 });
  for (const [row, expectedRevision] of [[single, 0], [striped, 0], [black, 1]]) {
    await call('/admin/measurements', authenticated(row));
    const applied = await call('/admin/recipes/' + encodeURIComponent(measurementRecipeId(row)), authenticated({ measurementId: row.id, expectedRevision }, 'PUT'));
    assert.equal(applied.status, 200); assert.equal(applied.data.recipe.color, 'all');
  }
  const dualId = measurementRecipeId(black), singleId = measurementRecipeId(single);
  assert.equal(dualId, measurementRecipeId(striped)); assert.notEqual(dualId, singleId);
  let catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.find(row => row.id === singleId).extruder1, 70);
  for (const color of ['black', 'yellow-green']) assert.deepEqual([setupFor(option.id, .75, catalogue, color).effective.extruder1, setupFor(option.id, .75, catalogue, color).effective.extruder2], [68, 90]);
  assert.equal(setupFor(option.id, .75, catalogue, 'blue').effective.extruder1, 70);
  const journal = (await call('/admin/measurements', { initData: signed() })).data.measurements;
  assert.equal(journal.find(row => row.id === striped.id).color, 'yellow-green'); assert.equal(journal.find(row => row.id === black.id).color, 'black');
  await call('/admin/measurements/' + black.id, { method: 'DELETE', initData: signed() });
  catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.find(row => row.id === dualId).measurementId, striped.id);
  for (const color of ['black', 'yellow-green']) assert.equal(setupFor(option.id, .75, catalogue, color).effective.extruder1, 66);
  assert.equal(catalogue.recipes.find(row => row.id === singleId).extruder1, 70);
});

test('Mode migration merges older colour slots by latest date, retains shared history and preserves journal colours', async t => {
  const option = CATALOG_OPTIONS.find(row => row.practicalCableId === 'pv3'), base = baseFor(option.id, .75);
  const single = measurement({ baseId: base.id, optionId: option.id, color: 'all', mode: 'single', extruder1: 70, extruder2: null, maxSpeed: 340 });
  const striped = measurement({ baseId: base.id, optionId: option.id, color: 'yellow-green', mode: 'dual', extruder1: 66, extruder2: 86, maxSpeed: 345 });
  const black = measurement({ baseId: base.id, optionId: option.id, color: 'black', mode: 'dual', extruder1: 68, extruder2: 90, maxSpeed: 330 });
  const { call, db } = fixture({ beforeModes(legacyDb) {
    for (const [index, row] of [single, striped, black].entries()) {
      const timestamp = `2026-10-01T0${index + 1}:00:00.000Z`, legacyId = recipeIdFor(base.id, row.color, option.id);
      legacyDb.prepare('INSERT INTO measurements(id, base_id, color, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, base.id, row.color, JSON.stringify(row), timestamp, '100');
      const data = { ...row, id: legacyId, measurementId: row.id, source: base.source, origin: 'measurement' };
      legacyDb.prepare('INSERT INTO recipes(id, base_id, color, data, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(legacyId, base.id, row.color, JSON.stringify(data), index === 1 ? 4 : 2, timestamp);
    }
  } }); t.after(() => db.close());
  const dualId = measurementRecipeId(black), singleId = measurementRecipeId(single);
  let catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.filter(row => row.optionId === option.id && row.baseId === base.id && row.origin === 'measurement').length, 2);
  assert.equal(catalogue.recipes.find(row => row.id === dualId).measurementId, black.id);
  assert.equal(catalogue.recipes.find(row => row.id === singleId).measurementId, single.id);
  assert.equal(catalogue.calibrations.length, 3);
  const oldHistory = await call('/admin/history/' + encodeURIComponent(recipeIdFor(base.id, 'yellow-green', option.id)), { initData: signed() });
  assert.equal(oldHistory.data.history[0].measurementId, striped.id);
  await call('/admin/measurements/' + black.id, { method: 'DELETE', initData: signed() });
  catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.recipes.find(row => row.id === dualId).measurementId, striped.id);
  assert.equal(catalogue.recipes.find(row => row.id === dualId).extruder1, 66);
  assert.equal(catalogue.recipes.find(row => row.id === singleId).extruder1, 70);
  assert.equal((await call('/admin/measurements', { initData: signed() })).data.measurements.find(row => row.id === striped.id).color, 'yellow-green');
});

test('Public measurements omit admin text and identity; later reapplication cannot make an older measurement newer', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const older = measurement({ extruder1: 140, note: 'PRIVATE_ADMIN_NOTE_OLD' }), newer = measurement({ extruder1: 155, note: 'PRIVATE_ADMIN_NOTE_NEW' });
  for (const [row, timestamp] of [[older, '2026-09-01T00:00:00.000Z'], [newer, '2026-09-02T00:00:00.000Z']]) {
    await call('/admin/measurements', authenticated(row));
    db.prepare('UPDATE measurements SET created_at = ? WHERE id = ?').run(timestamp, row.id);
  }
  const applied = await call('/admin/recipes/' + measurementRecipeId(older), authenticated({ measurementId: older.id, expectedRevision: 0 }, 'PUT'));
  assert.equal(applied.status, 200);
  const response = await call('/catalog'), catalogue = response.data, current = catalogue.recipes.find(row => row.id === measurementRecipeId(older));
  assert.equal(response.status, 200);
  assert.equal(current.updatedAt, '2026-09-01T00:00:00.000Z'); assert.equal(current.createdAt, current.updatedAt);
  assert.notEqual(current.appliedAt, current.updatedAt);
  assert.equal(current.note, undefined); assert.deepEqual(current.notes, []);
  assert.equal(JSON.stringify(catalogue).includes('PRIVATE_ADMIN_NOTE'), false);
  for (const row of catalogue.calibrations) {
    assert.equal(row.updatedAt, row.createdAt);
    for (const field of ['note', 'notes', 'createdBy', 'created_by', 'auth', 'initData']) assert.equal(row[field], undefined);
  }
  assert.equal(setupFor('vvgng-p', 1.5, catalogue, 'blue').effective.extruder1, 155);
});

test('Previously journal-only records and unknown-mode measurements are included in public numeric metadata', async t => {
  const legacy = measurement({ mode: 'unknown', extruder1: null, extruder2: null, note: 'PRIVATE_LEGACY_NOTE' });
  const { call, db } = fixture({ beforeManagement(legacyDb) {
    legacyDb.prepare('INSERT INTO measurements(id, base_id, color, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(legacy.id, legacy.baseId, legacy.color, JSON.stringify(legacy), '2026-09-01T00:00:00.000Z', '100');
  } }); t.after(() => db.close());
  const catalogue = (await call('/catalog')).data;
  assert.equal(catalogue.calibrations.length, 1); assert.equal(catalogue.calibrations[0].measurementId, legacy.id);
  assert.equal(catalogue.calibrations[0].mode, 'unknown'); assert.equal(catalogue.calibrations[0].matrix, 2.45);
  assert.equal(JSON.stringify(catalogue).includes('PRIVATE_LEGACY_NOTE'), false);
  assert.equal(catalogue.recipes.some(row => row.measurementId === legacy.id), false);
});

test('CSV preserves Unicode and quotes, and neutralizes spreadsheet formulas', () => {
  const catalog = baseline(); catalog.recipes[0].notes = ['=HYPERLINK("bad")'];
  const output = csv(catalog); assert.ok(output.startsWith('\uFEFF')); assert.ok(output.includes("\"'=HYPERLINK(\"\"bad\"\")\"")); assert.ok(output.includes('SIKORA'));
});

test('visits accept only signed Telegram users and are visible only to owner', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  assert.equal((await call('/visit', { method: 'POST' })).status, 401);
  assert.equal((await call('/visit', { method: 'POST', initData: signed({ id: 200, username: 'worker', first_name: 'Test' }) })).status, 200);
  assert.equal((await call('/admin/visits', { initData: signed({ id: 200, username: 'worker' }) })).status, 403);
  const visits = await call('/admin/visits', { initData: signed() });
  assert.equal(visits.status, 200);
  assert.deepEqual([visits.data.visits[0].telegram_id, visits.data.visits[0].username, visits.data.visits[0].first_name], ['200', 'worker', 'Test']);
  assert.ok(visits.data.visits[0].visited_at);
});

test('webhook securely stores album photos once and inbox is isolated per Telegram user', async t => {
  const { call, db, env } = fixture(); t.after(() => db.close());
  const originalFetch = globalThis.fetch; globalThis.fetch = async () => Response.json({ok:true}); t.after(() => { globalThis.fetch = originalFetch; });
  env.TELEGRAM_WEBHOOK_SECRET = '0123456789abcdef';
  const update = { update_id: 123, message: { chat: { id: 200, type: 'private' }, from: { id: 200 }, photo: [{ file_id: 'small' }, { file_id: 'largest' }] } };
  const request = secret => new Request('https://test.invalid/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(update) });
  assert.equal((await worker.fetch(request('wrong'), env)).status, 403);
  assert.equal((await worker.fetch(request(env.TELEGRAM_WEBHOOK_SECRET), env)).status, 200);
  assert.equal((await worker.fetch(request(env.TELEGRAM_WEBHOOK_SECRET), env)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM photo_inbox').get().n, 1);
  assert.equal(db.prepare('SELECT file_id FROM photo_inbox').get().file_id, 'largest');
  assert.equal((await call('/photos', { initData: signed({ id: 200 }) })).data.photos.length, 1);
  assert.equal((await call('/photos', { initData: signed({ id: 201 }) })).data.photos.length, 0);
  assert.equal((await call('/photos')).status, 401);
});

test('recognition reads only selected user photos and passes each image to AI', async t => {
  const { db, env, call } = fixture(); t.after(() => db.close());
  db.prepare('INSERT INTO photo_inbox(update_id,telegram_id,file_id,received_at) VALUES(?,?,?,?)').run(10, '200', 'photo-id', '2026-10-27T00:00:00Z');
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/getFile')
    ? Response.json({ok:true,result:{file_path:'photos/a.jpg',file_size:3}})
    : new Response(new Uint8Array([255,216,255,0]));
  t.after(() => { globalThis.fetch = oldFetch; });
  env.AI = { async run(model, input) {
    assert.equal(model, '@cf/qwen/qwen3.8-27b');
    assert.match(input.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
    return { choices:[{message:{content:JSON.stringify({rows:[{cableId:'pv3--pv3',section:2.5,colors:['blue'],lengthsText:'10,200 + 5,150',totalKm:'15,350'}]})}}] };
  } };
  assert.equal((await call('/photos/recognize', { method:'POST', body:{ids:[10]}, initData:signed({id:201}) })).status, 404);
  const result = await call('/photos/recognize', { method:'POST', body:{ids:[10]}, initData:signed({id:200}) });
  assert.equal(result.status, 200);
  assert.equal(result.data.rows[0].lengthsText, '10,200 + 5,150');
  assert.equal((await call('/photos/recognize', { method:'POST', body:{ids:[10,10]}, initData:signed({id:200}) })).status, 400);
});

test('owner connects webhook without replacing another service', async t => {
  const { call, db, env } = fixture(); t.after(() => db.close());
  const oldFetch = globalThis.fetch; t.after(() => { globalThis.fetch = oldFetch; });
  let installed = null, current = 'https://another.example/webhook';
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('getWebhookInfo')) return Response.json({ok:true,result:{url:current}});
    if (String(url).endsWith('sendMessage')) return Response.json({ok:true,result:{}});
    installed = JSON.parse(options.body); return Response.json({ok:true,result:true});
  };
  assert.equal((await call('/admin/photo-webhook', {method:'POST',initData:signed()})).status, 409);
  assert.equal(installed, null);
  current = '';
  assert.equal((await call('/admin/photo-webhook', {method:'POST',initData:signed()})).status, 200);
  assert.equal(installed.url, 'https://test.invalid/telegram/webhook');
  assert.match(installed.secret_token, /^[0-9a-f]{64}$/);
  assert.equal(installed.drop_pending_updates, false);
  assert.equal((await worker.fetch(new Request('https://test.invalid/telegram/webhook', {method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':installed.secret_token},body:JSON.stringify({update_id:456,message:{from:{id:200},chat:{id:200,type:'private'},photo:[{file_id:'photo'}]}})}),env)).status, 200);
});

test('background recognition groups photos, updates one message, isolates results and opens the next batch', async t => {
  const { call, db, env } = fixture(); t.after(() => db.close());
  env.TELEGRAM_WEBHOOK_SECRET = '0123456789abcdef';
  const oldFetch = globalThis.fetch, messages = []; t.after(() => { globalThis.fetch = oldFetch; });
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/getFile')) return Response.json({ok:true,result:{file_path:'photos/test.jpg',file_size:3}});
    if (String(url).includes('/file/bot')) return new Response(new Uint8Array([255,216,255,0]));
    messages.push({ url: String(url), body: JSON.parse(options.body) });
    return Response.json({ok:true,result:{message_id:42}});
  };
  let active = 0, peak = 0;
  env.AI = { async run(_model,input) {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    assert.match(input.messages[0].content[0].text,/1,5\/4/);
    return { choices:[{message:{content:JSON.stringify({rows:[{cableId:'pv3--pv3',section:1.5,coreClass:4,idealColor:true,marking:true,colors:['blue'],lengthsText:'10'}]})}}] };
  } };
  const sendPhoto = async (id, user = 200) => worker.fetch(new Request('https://test.invalid/telegram/webhook', {
    method:'POST', headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},
    body:JSON.stringify({update_id:id,message:{from:{id:user},chat:{id:user,type:'private'},photo:[{file_id:'file'+id}]}})
  }), env);
  assert.equal((await sendPhoto(1)).status, 200);
  assert.equal((await sendPhoto(2)).status, 200);
  assert.equal((await sendPhoto(1)).status, 200);
  assert.equal(messages.length, 1);
  assert.match(messages[0].body.text, /для одного фото/);
  const id = db.prepare('SELECT id FROM photo_batches').get().id;
  assert.equal((await call('/photos/batch',{method:'POST',body:{id},initData:signed({id:201})})).status, 404);
  assert.equal((await call('/photos/batch',{method:'POST',body:{id}})).status, 401);
  assert.equal((await call('/photos/batch',{method:'POST',body:{id},initData:signed({id:200})})).data.state, 'collecting');
  await processPhotoBatches(env, new Date(Date.now()+30000));
  const opened = await call('/photos/batch',{method:'POST',body:{id},initData:signed({id:200})});
  assert.equal(opened.data.state, 'ready');
  assert.equal(opened.data.rows.length, 2);
  assert.deepEqual(opened.data.ids, [1, 2]);
  assert.equal(peak, 1);
  assert.equal(opened.data.rows[0].coreClass,4);
  assert.equal(messages.filter(m=>m.url.endsWith('/sendMessage')).length,1);
  assert.equal(messages.filter(m=>m.url.endsWith('/editMessageText')).length,3);
  assert.match(messages.at(-1).body.text,/startapp=photo_/);
  assert.equal((await sendPhoto(3)).status,200);
  assert.equal(messages.filter(m=>m.url.endsWith('/sendMessage')).length,2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM photo_batches').get().n,2);
});

test('AI quota exhaustion is reported to the photo sender instead of a generic recognition error', async t => {
  const {call,db,env}=fixture(); t.after(()=>db.close());
  env.TELEGRAM_WEBHOOK_SECRET='0123456789abcdef';
  const oldFetch=globalThis.fetch, messages=[]; t.after(()=>{globalThis.fetch=oldFetch;});
  globalThis.fetch=async (url, options)=>{
    if (String(url).includes('/getFile')) return Response.json({ok:true,result:{file_path:'photos/test.jpg',file_size:3}});
    if (String(url).includes('/file/bot')) return new Response(new Uint8Array([255,216,255,0]));
    messages.push(JSON.parse(options.body));
    return Response.json({ok:true,result:{message_id:42}});
  };
  env.AI={async run(){throw Object.assign(new Error('allocation'),{code:3036});}};
  const webhook=new Request('https://test.invalid/telegram/webhook',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:1,message:{from:{id:200},chat:{id:200,type:'private'},photo:[{file_id:'photo'}]}})});
  assert.equal((await worker.fetch(webhook,env)).status,200);
  const response=await call('/photos/recognize',{method:'POST',body:{ids:[1]},initData:signed({id:200})});
  assert.equal(response.status,503); assert.match(response.data.error,/ліміт Cloudflare AI/);
  await processPhotoBatches(env,new Date(Date.now()+30000));
  assert.match(messages.at(-1).text,/ліміт Cloudflare AI/);
  assert.equal(db.prepare('SELECT status FROM photo_processing').get().status,'failed');
  env.AI={async run(){throw Object.assign(new Error('busy'),{code:3040});}};
  const busy=await call('/photos/recognize',{method:'POST',body:{ids:[1]},initData:signed({id:200})});
  assert.equal(busy.status,503); assert.match(busy.data.error,/перевантажений/);
});

test('Telegram image documents and photos share a batch and Gemini receives the original image bytes', async t => {
  const {call,db,env}=fixture(); t.after(()=>db.close());
  env.TELEGRAM_WEBHOOK_SECRET='0123456789abcdef'; env.GEMINI_API_KEY='test-gemini-secret';
  const oldFetch=globalThis.fetch, calls=[], sent=[]; t.after(()=>{globalThis.fetch=oldFetch;});
  const png = new Uint8Array([137,80,78,71,13,10,26,10,7,8,9]);
  globalThis.fetch=async (url, options={})=>{
    url=String(url);
    if (url.endsWith('/getFile')) return Response.json({ok:true,result:{file_path:'documents/test.png',file_size:png.length}});
    if (url.includes('/file/bot')) return new Response(png);
    if (url.includes('generativelanguage.googleapis.com')) {
      calls.push({url,headers:options.headers,body:JSON.parse(options.body)});
      return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({rows:[{cableId:'pv3--pv3',section:1.5,coreClass:4,colors:['blue'],totalKm:'15,350',lengthsText:'10,200 + 5,150',highlighted:calls.length===1,highlightText:'терміново'}]})}]}}]});
    }
    sent.push(JSON.parse(options.body)); return Response.json({ok:true,result:{message_id:42}});
  };
  const send=async (id,payload)=>worker.fetch(new Request('https://test.invalid/telegram/webhook',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:id,message:{from:{id:200},chat:{id:200,type:'private'},...payload}})}),env);
  assert.equal((await send(1,{document:{file_id:'original',mime_type:'image/png',file_size:png.length}})).status,200);
  assert.equal((await send(2,{photo:[{file_id:'small'},{file_id:'photo'}]})).status,200);
  assert.equal((await send(3,{document:{file_id:'pdf',mime_type:'application/pdf',file_size:30}})).status,200);
  assert.equal((await send(4,{document:{file_id:'large',mime_type:'image/jpeg',file_size:11*1024*1024}})).status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM photo_inbox').get().n,2);
  assert.match(sent.at(-1).text,/10 МБ/);
  await processPhotoBatches(env,new Date(Date.now()+30000));
  assert.equal(calls.length,2);
  assert.match(calls[0].url,/gemini-3\.8-flash:generateContent$/);
  assert.equal(calls[0].headers['x-goog-api-key'],'test-gemini-secret');
  assert(!calls[0].url.includes('test-gemini-secret'));
  assert.equal(calls[0].body.generationConfig.thinkingConfig.thinkingLevel,'high');
  assert.match(calls[0].body.contents[0].parts[0].text,/never omit a row/i);
  assert.match(calls[0].body.contents[0].parts[0].text,/Do not treat ordinary pen check marks alone as highlighting/);
  assert.equal(calls[0].body.contents[0].parts[1].inlineData.mimeType,'image/png');
  assert.equal(calls[0].body.contents[0].parts[1].inlineData.data,Buffer.from(png).toString('base64'));
  const id=db.prepare('SELECT id FROM photo_batches').get().id;
  const opened=await call('/photos/batch',{method:'POST',body:{id},initData:signed({id:200})});
  assert.equal(opened.data.state,'ready'); assert.equal(opened.data.rows.length,2);
  assert.equal(opened.data.rows[0].lengthsText,'10,200 + 5,150');
  assert.equal(opened.data.rows[0].highlighted,true);
  assert.equal(opened.data.rows[0].photoNumber,1);
  assert.match(sent.at(-1).text,/Зверни увагу:.*маркером/);
  assert.match(sent.at(-1).text,/Фото 1, рядок 1:.*ПВ3.*1\.5\/4.*терміново/);
  assert.doesNotMatch(sent.at(-1).text,/Фото 2, рядок 2/);
});

test('photo recognition requests class inheritance for arrow-marked matching sections and returns each row', async t => {
  const {call,db,env}=fixture(); t.after(()=>db.close()); env.GEMINI_API_KEY='test-secret';
  db.prepare('INSERT INTO photo_inbox(update_id,telegram_id,file_id,received_at) VALUES(?,?,?,?)').run(10,'200','file','2026-11-07T00:00:00Z');
  const rows = [
    {cableId:'pv3--pv3',section:.5,coreClass:5,colors:['orange']},
    {cableId:'pv3--pv3',section:.5,coreClass:5,colors:['green']},
    {cableId:'pv3--pv3',section:.5,coreClass:5,colors:['blue']},
    {cableId:'pv3--pv3',section:.75,coreClass:3,colors:['black']},
    {cableId:'pv3--pv3',section:.75,coreClass:3,colors:['red']},
    {cableId:'pv3--pv3',section:2.5,coreClass:4,colors:['black']},
    {cableId:'pv3--pv3',section:4,coreClass:null,uncertain:true}
  ];
  const oldFetch=globalThis.fetch; t.after(()=>{globalThis.fetch=oldFetch;}); let prompt='';
  globalThis.fetch=async (url,options={})=>{
    url=String(url);
    if(url.endsWith('/getFile')) return Response.json({ok:true,result:{file_path:'photo/a.jpg',file_size:4}});
    if(url.includes('/file/bot')) return new Response(new Uint8Array([255,216,255,0]));
    prompt=JSON.parse(options.body).contents[0].parts[0].text;
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({rows})}]}}]});
  };
  const result=await call('/photos/recognize',{method:'POST',body:{ids:[10]},initData:signed({id:200})});
  assert.equal(result.status,200);
  assert.deepEqual(result.data.rows.map(row=>[row.section,row.coreClass]),[[.5,5],[.5,5],[.5,5],[.75,3],[.75,3],[2.5,4],[4,null]]);
  assert.equal(result.data.rows.at(-1).uncertain,true);
  assert.match(prompt,/down(?:ward)?[ -]+arrow/i);
  assert.match(prompt,/same cable and (?:cross[- ]section|section)/i);
  assert.match(prompt,/stop carrying the class when the cable or cross[- ]section changes/i);
  assert.match(prompt,/new class/i);
  assert.match(prompt,/do not propagate a class without a visible downward arrow/i);
  assert.match(prompt,/leave the affected coreClass null and set uncertain=true/i);
});

test('highlighted rows survive completion notification retries', async t => {
  const {db,env}=fixture(); t.after(()=>db.close()); env.TELEGRAM_WEBHOOK_SECRET='0123456789abcdef'; env.GEMINI_API_KEY='test-secret';
  const oldFetch=globalThis.fetch, sent=[]; let allowFinal=false; t.after(()=>{globalThis.fetch=oldFetch;});
  globalThis.fetch=async (url,options={})=>{
    url=String(url);
    if(url.endsWith('/getFile')) return Response.json({ok:true,result:{file_path:'photo/a.jpg',file_size:4}});
    if(url.includes('/file/bot')) return new Response(new Uint8Array([255,216,255,0]));
    if(url.includes('generativelanguage.googleapis.com')) return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({rows:[{cableId:'pv3--pv3',section:1.5,colors:['blue'],highlighted:true,highlightText:'увага',uncertain:true}]})}]}}]});
    const body=JSON.parse(options.body); sent.push(body);
    if(body.text.startsWith('Фото розпізнано:')&&!allowFinal) return Response.json({ok:false},{status:500});
    return Response.json({ok:true,result:{message_id:42}});
  };
  const request=new Request('https://test.invalid/telegram/webhook',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:1,message:{from:{id:200},chat:{id:200,type:'private'},photo:[{file_id:'photo'}]}})});
  await worker.fetch(request,env); await processPhotoBatches(env,new Date(Date.now()+30000));
  assert.equal(db.prepare('SELECT completion_notified_at FROM photo_processing').get().completion_notified_at,null);
  allowFinal=true; await processPhotoBatches(env,new Date(Date.now()+60000));
  assert.match(sent.at(-1).text,/маркером/); assert.match(sent.at(-1).text,/увага/); assert.match(sent.at(-1).text,/потрібно звірити/);
  assert.ok(db.prepare('SELECT completion_notified_at FROM photo_processing').get().completion_notified_at);
});

test('Gemini falls back on inaccessible models, quota, server failure and network errors; invalid requests and authentication stop', async t => {
  const {call,db,env}=fixture(); t.after(()=>db.close()); env.GEMINI_API_KEY='test-gemini-secret';
  db.prepare('INSERT INTO photo_inbox(update_id,telegram_id,file_id,received_at) VALUES(?,?,?,?)').run(10,'200','file','2026-10-27T00:00:00Z');
  const oldFetch=globalThis.fetch; t.after(()=>{globalThis.fetch=oldFetch;}); let mode, calls;
  globalThis.fetch=async (url,options={})=>{
    url=String(url);
    if(url.endsWith('/getFile')) return Response.json({ok:true,result:{file_path:'photo/a.jpg',file_size:4}});
    if(url.includes('/file/bot')) return new Response(new Uint8Array([255,216,255,0]));
    calls.push({url,body:JSON.parse(options.body),headers:options.headers});
    if(calls.length===1 && mode==='network') throw new Error('connection failed');
    if(calls.length===1 && typeof mode==='number') return Response.json({error:{}},{status:mode});
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({rows:[{cableId:'pv3--pv3',section:1.5,highlighted:true}]})}]}}]});
  };
  for(mode of [403,404,429,503,'network']) {
    calls=[];
    const result=await call('/photos/recognize',{method:'POST',body:{ids:[10]},initData:signed({id:200})});
    assert.equal(result.status,200); assert.equal(result.data.rows[0].highlighted,true);
    assert.equal(calls.length,2); assert.match(calls[0].url,/gemini-3\.8-flash:/); assert.match(calls[1].url,/gemini-3\.5-flash-lite:/);
    assert.deepEqual(calls[0].body,calls[1].body); assert.equal(calls[1].body.generationConfig.thinkingConfig.thinkingLevel,'high');
    assert.equal(calls[1].headers['x-goog-api-key'],'test-gemini-secret');
  }
  mode=400; calls=[];
  const invalid=await call('/photos/recognize',{method:'POST',body:{ids:[10]},initData:signed({id:200})});
  assert.equal(invalid.status,502); assert.match(invalid.data.error,/відхилив запит або формат фото/); assert.equal(calls.length,1);
  mode=401; calls=[];
  const unauthorized=await call('/photos/recognize',{method:'POST',body:{ids:[10]},initData:signed({id:200})});
  assert.equal(unauthorized.status,503); assert.match(unauthorized.data.error,/ключа API/); assert.equal(calls.length,1);
});

test('inaccessible Gemini models report actionable errors and never log provider bodies or secrets', async t => {
  const {call,db,env}=fixture(); t.after(()=>db.close()); env.GEMINI_API_KEY='test-private-gemini-key';
  db.prepare('INSERT INTO photo_inbox(update_id,telegram_id,file_id,received_at) VALUES(?,?,?,?)').run(10,'200','file','2026-10-27T00:00:00Z');
  const oldFetch=globalThis.fetch, oldError=console.error, logs=[]; let calls=0;
  t.after(()=>{globalThis.fetch=oldFetch;console.error=oldError;});
  console.error=(...args)=>logs.push(args.join(' '));
  globalThis.fetch=async url=>String(url).endsWith('/getFile') ? Response.json({ok:true,result:{file_path:'photo/a.jpg',file_size:4}})
    : String(url).includes('/file/bot') ? new Response(new Uint8Array([255,216,255,0]))
      : (calls++,Response.json({error:{message:'test-private-gemini-key private upstream error'}},{status:403}));
  const response=await call('/photos/recognize',{method:'POST',body:{ids:[10]},initData:signed({id:200})});
  assert.equal(response.status,503); assert.match(response.data.error,/доступ.*налаштування API/i); assert.equal(calls,2);
  assert.equal(logs.length,2); assert(logs.every(log=>JSON.parse(log).category==='model_access'));
  assert(!JSON.stringify({logs,response}).includes('test-private-gemini-key')); assert(!logs.join(' ').includes('private upstream error'));
});

test('scheduled photo processing gives the user the safe Gemini request error', async t => {
  const {db,env}=fixture(); t.after(()=>db.close()); env.TELEGRAM_WEBHOOK_SECRET='0123456789abcdef'; env.GEMINI_API_KEY='test-secret';
  const oldFetch=globalThis.fetch, sent=[]; t.after(()=>{globalThis.fetch=oldFetch;});
  globalThis.fetch=async (url,options={})=>{
    url=String(url);
    if(url.endsWith('/getFile')) return Response.json({ok:true,result:{file_path:'photo/a.jpg',file_size:4}});
    if(url.includes('/file/bot')) return new Response(new Uint8Array([255,216,255,0]));
    if(url.includes('generativelanguage.googleapis.com')) return Response.json({error:{message:'secret provider detail'}},{status:400});
    sent.push(JSON.parse(options.body)); return Response.json({ok:true,result:{message_id:42}});
  };
  const request=new Request('https://test.invalid/telegram/webhook',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:1,message:{from:{id:200},chat:{id:200,type:'private'},photo:[{file_id:'photo'}]}})});
  await worker.fetch(request,env); await processPhotoBatches(env,new Date(Date.now()+30000));
  assert.match(sent.at(-1).text,/відхилив запит або формат фото/);
  assert(!sent.at(-1).text.includes('secret provider detail'));
  assert.equal(db.prepare('SELECT status FROM photo_processing').get().status,'failed');
});

test('Gemini quota errors remain visible and are not mistaken for success', async t => {
  const {call,db,env}=fixture(); t.after(()=>db.close()); env.GEMINI_API_KEY='test-gemini-secret';
  db.prepare('INSERT INTO photo_inbox(update_id,telegram_id,file_id,received_at) VALUES(?,?,?,?)').run(10,'200','file','2026-10-27T00:00:00Z');
  const oldFetch=globalThis.fetch; t.after(()=>{globalThis.fetch=oldFetch;});
  globalThis.fetch=async url=>String(url).endsWith('/getFile') ? Response.json({ok:true,result:{file_path:'photo/a.jpg',file_size:4}})
    : String(url).includes('/file/bot') ? new Response(new Uint8Array([255,216,255,0])) : Response.json({error:{message:'quota'}},{status:429});
  const response=await call('/photos/recognize',{method:'POST',body:{ids:[10]},initData:signed({id:200})});
  assert.equal(response.status,503); assert.match(response.data.error,/ліміт Gemini/i);
});

test('completed drum waits for its owner, then atomically becomes a practical record exactly once', async t => {
  const { call, db } = fixture(); t.after(() => db.close());
  const optionId = 'h07v-k--h05v-k', section = .75;
  const raw = measurement({optionId,section,baseId:baseFor(optionId,section).id,material:'Padana',
    journalNumber:127,screenMetres:15850,length:15000,note:'private note',extruder1:27.5,extruder2:82,maxSpeed:161});
  const submit = body => call('/reports',{method:'POST', body});
  const pending = () => call('/admin/reports',{initData:signed()});
  const decide = decision => call('/admin/reports',authenticated({id:raw.id, decision}));
  assert.equal((await submit(raw)).status,200);
  assert.equal((await submit(raw)).status,200);
  assert.equal((await submit({...raw,extruder1:28})).status,409);
  assert.equal((await call('/admin/reports')).status,401);
  assert.equal((await call('/admin/reports',{...authenticated({id:raw.id,decision:'approve'}),initData:signed({id:200,username:'other'})})).status,403);
  const incoming = (await pending()).data;
  assert.equal(incoming.count,1);
  assert.equal(incoming.reports[0].screenMetres,15850);
  assert.equal((await call('/catalog')).data.calibrations.length,0);
  assert.equal((await decide('approve')).status,200);
  assert.equal((await decide('approve')).status,200);
  assert.equal((await decide('reject')).status,409);
  assert.equal((await pending()).data.count,0);
  const catalog = (await call('/catalog')).data;
  assert.equal(catalog.calibrations.length,1);
  assert.equal(practicalFor(optionId,section,catalog,'dual','blue',{material:'Padana'}).extruder1,27.5);
  assert.equal(catalog.recipes.find(r => r.measurementId === raw.id).revision,1);
  assert.doesNotMatch(JSON.stringify(catalog),/private note|№127|screenMetres/);
  const journal = (await call('/admin/measurements',{initData:signed()})).data.measurements;
  assert.equal(journal.length,1);
  assert.match(journal[0].note,/№127.*15850 м.*private note/);
});

test('a rejected report and invalid screw or printer readings never change production values', async t => {
  const {call,db}=fixture(); t.after(()=>db.close());
  const optionId='h07v-k--h05v-k', section=.75;
  const raw = measurement({optionId,section,baseId:baseFor(optionId,section).id, mode:'single',extruder2:null});
  const submit = body => call('/reports',{method:'POST',body});
  for (const bad of [{maxSpeed:null},{extruder1:null},{extruder2:10},{mode:'dual'},{screenMetres:-1},{printerLimited:true},{section:1}]) {
    assert.equal((await submit({...raw,...bad})).status,400);
  }
  assert.equal((await submit(raw)).status,200);
  const decide = decision => call('/admin/reports',authenticated({id:raw.id,decision}));
  assert.equal((await decide('reject')).status,200);
  assert.equal((await decide('approve')).status,409);
  assert.equal((await call('/catalog')).data.calibrations.length,0);
});
