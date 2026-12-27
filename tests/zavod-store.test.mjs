import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { baseline, cachedCatalog, loadCatalog, withOfflineCalibrations, csv } from '../Zavod/store.js';
import { PUBLIC_CALIBRATIONS, CALIBRATION_SNAPSHOT } from '../Zavod/calibration-snapshot.js';
import { setupFor } from '../Zavod/setup-data.js';
import { CATALOG_OPTIONS, baseFor } from '../Zavod/catalog-base.js';

const CACHE = 'zavod-shared-table-v1';
const h07 = 'h07v-k--h07v-k';
function globals(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const previous = globalThis[key];
    globalThis[key] = value;
    t.after(() => { if (previous === undefined) delete globalThis[key]; else globalThis[key] = previous; });
  }
}
function storage(initial) {
  const values = new Map(initial ? [[CACHE, JSON.stringify(initial)]] : []);
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('thread CSV exports the thread foundation instead of the internal numeric recipe slot', () => {
  const row = { ...baseFor('thread-bundle', 1), optionId: 'thread-bundle', color: 'all', mode: 'single' };
  for (const cables of [CATALOG_OPTIONS, baseline().cables]) {
    const exported = csv({ cables, recipes: [row] }).split('\r\n')[1];
    assert.match(exported, /^"Джгути";"Нитка";/);
    assert.doesNotMatch(exported, /^"Джгути";"1";/);
  }
});

test('a fresh offline installation carries the current public numeric calibrations and exact measured H07 values', t => {
  globals(t, { localStorage: storage() });
  const catalog = cachedCatalog();
  assert.equal(catalog.source, 'snapshot');
  assert.equal(catalog.calibrations.length, 16);
  assert.equal(CALIBRATION_SNAPSHOT.retrievedOn, '2026-12-28');
  assert.equal(CALIBRATION_SNAPSHOT.source, 'https://zavod-data.lordskamp.workers.dev/catalog');
  const interior = setupFor(h07, 4, catalog, 'black');
  const actual = setupFor(h07, 6, catalog, 'black');
  assert.ok(interior.effective.extruder1 > 0 && interior.effective.extruder2 > 0 && interior.effective.workingSpeed > 0);
  assert.deepEqual([actual.effective.extruder1, actual.effective.extruder2, actual.effective.workingSpeed], [59, 95, 120]);
  assert.equal(actual.sources.extruder1, 'practical');
  const allowed = new Set(['id', 'source', 'baseId', 'cableId', 'optionId', 'section', 'finalDiameter', 'color', 'mode',
    'measurementId', 'revision', 'createdAt', 'updatedAt', 'extruder1', 'extruder2', 'maxSpeed', 'dorn', 'matrix',
    'sikoraWire', 'sikoraOuter', 'colorLead1', 'colorLead2', 'origin', 'bundledCalibration']);
  for (const row of PUBLIC_CALIBRATIONS) for (const key of Object.keys(row)) assert(allowed.has(key), key);
  catalog.calibrations[0].extruder1 = 999;
  assert.equal(baseline().calibrations[0].extruder1, 37.5, 'callers cannot mutate bundled training data');
});

test('static export, calculator and planner share the full local catalogue without a server request', t => {
  let requests = 0;
  const stale = { ...baseline(), source: 'server', calibrations: [], lastSyncedAt:'2026-12-20T02:00:00Z' };
  globals(t, { localStorage: storage(stale), fetch: () => { requests++; throw new Error('offline'); } });
  const local = cachedCatalog();
  assert.deepEqual(JSON.parse(readFileSync(new URL('../Zavod/catalog.json',import.meta.url),'utf8')),local);
  assert.equal(local.calibrations.length,16);
  assert.equal(new Set(local.calibrations.map(r=>r.measurementId)).size,16);
  assert.equal(setupFor(h07,6,local,'black').practical.extruder1,59);
  assert.equal(requests,0);
});

test('all sixteen numerical snapshots preserve the latest non-empty values per mode across seven marketing options', t => {
  globals(t, { localStorage: storage() });
  const catalog = cachedCatalog();
  assert.equal(new Set(PUBLIC_CALIBRATIONS.map(row => row.optionId)).size, 7);
  const current = new Map();
  for (const record of [...PUBLIC_CALIBRATIONS].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    const key = [record.optionId, record.section, record.mode].join('|');
    current.set(key, { ...current.get(key), ...Object.fromEntries(Object.entries(record).filter(([, value]) => value != null)) });
  }
  assert.equal(current.size, 14);
  for (const record of current.values()) {
    const info = setupFor(record.optionId, record.section, catalog, record.mode === 'dual' ? 'black' : 'blue');
    assert.equal(info.mode, record.mode, record.optionId);
    for (const key of ['extruder1', 'extruder2', 'dorn', 'matrix', 'sikoraWire', 'sikoraOuter', 'colorLead1', 'colorLead2']) {
      if (record[key] !== null && record[key] !== undefined) assert.equal(info.practical[key], record[key], `${record.optionId}/${record.section}/${record.mode}/${key}`);
    }
    if (record.maxSpeed != null) assert.equal(info.practical.workingSpeed, record.maxSpeed, record.optionId);
  }
  const thin = setupFor('pv3--pv3', .5, catalog, 'black');
  assert.deepEqual([thin.practical.extruder1, thin.practical.extruder2, thin.practical.workingSpeed], [47, 90, 350]);
  assert.equal(setupFor('vvg-066--vvgngd', 2.5, catalog, 'black').practical.colorLead2, 2000, 'the actual lead retains priority over a class estimate');
});

test('legacy offline cache supplements missing calibration while exact newer records and retractions win', t => {
  const original = baseline(); delete original.calibrations;
  const actual = { ...PUBLIC_CALIBRATIONS[0], extruder1: 42, updatedAt: '2026-10-03T00:00:00Z' };
  const withdrawn = { ...PUBLIC_CALIBRATIONS[1], withdrawnAt: '2026-10-03T00:00:00Z' };
  original.recipes.push(actual, withdrawn);
  globals(t, { localStorage: storage(original) });
  const cached = cachedCatalog();
  assert.equal(cached.source, 'cache');
  assert.deepEqual(cached.calibrations.map(row => row.id), PUBLIC_CALIBRATIONS.slice(2).map(row => row.id));
  assert.equal(setupFor(h07, 1.5, cached, 'black').effective.extruder1, 42);
  assert.equal(setupFor(h07, 2.5, cached, 'black').practical.extruder1, null);
});

test('full online catalog is authoritative and missing/deleted snapshot records stay absent after an offline reload', async t => {
  const original = baseline();
  const server = { cables: original.cables, recipes: original.recipes, calibrations: [], source: 'server' };
  const localStorage = storage();
  globals(t, { localStorage, fetch: async () => new Response(JSON.stringify(server), { status: 200 }) });
  const online = await loadCatalog();
  assert.equal(online.calibrationAuthority, 'server');
  assert.deepEqual(online.calibrations, []);
  assert.equal(withOfflineCalibrations(online), online);
  const offline = cachedCatalog();
  assert.equal(offline.source, 'cache');
  assert.deepEqual(offline.calibrations, []);
  assert.equal(setupFor(h07, 6, offline, 'black').practical.extruder1, null);
});

test('older caches explicitly sourced from the server also preserve its omissions', t => {
  const original = baseline();
  const oldServer = { cables: original.cables, recipes: original.recipes, source: 'server' };
  globals(t, { localStorage: storage(oldServer) });
  assert.equal(cachedCatalog().calibrations, undefined);
});

test('new live partial fields replace snapshot records without stale bundled fields reappearing', async t => {
  const original = baseline();
  const row = { ...PUBLIC_CALIBRATIONS[2], extruder1: 63, extruder2: null, maxSpeed: 125 };
  const server = { cables: original.cables, recipes: [...original.recipes, row], source: 'server' };
  globals(t, { localStorage: storage(), fetch: async () => new Response(JSON.stringify(server), { status: 200 }) });
  const online = await loadCatalog();
  assert.equal(online.calibrations, undefined);
  assert.equal(setupFor(h07, 6, online, 'black').practical.extruder1, 63);
  assert.equal(setupFor(h07, 6, online, 'black').practical.extruder2, null);
  assert.equal(cachedCatalog().calibrations, undefined);
});
