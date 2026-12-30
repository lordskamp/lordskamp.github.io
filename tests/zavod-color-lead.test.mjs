import assert from 'node:assert/strict';
import test from 'node:test';
import { COLOR_LEAD2_ANCHORS, estimateColorLead1, estimateColorLead2, firstColorLead, scaleColorLead } from '../Zavod/color-lead.js';
import { firstColorPoint } from '../Zavod/core.js';
import { changeButton, colorSources } from '../Zavod/color-change-ui.js';

test('E1 uses the successful 700 m trial from the stop, independently of the bypass time', () => {
  const lead = estimateColorLead1({ speed: 320, rpm: 67 });
  assert.equal(lead.value, 700);
  assert.equal(lead.method, 'first-line-trial');
  assert.equal(lead.source, 'practical');
  assert.deepEqual(firstColorPoint('8650', 150, lead.value), { stopAt: 8500, at: 7800 });
  assert.deepEqual(firstColorPoint(8650, 200, lead.value), { stopAt: 8450, at: 7750 });
  assert.equal(estimateColorLead1({ speed: 160, rpm: '33,5' }).value, 697);
  assert.equal(estimateColorLead1({ speed: 160, rpm: 67 }).value, 348);
  assert.equal(estimateColorLead1({ speed: 320, rpm: 134 }).value, 348);
  const markup = changeButton(firstColorLead({ effective: { workingSpeed: 320, extruder1: 67 } }), '8650', 150);
  assert.match(markup, /7\s?800<small> м.*Перемкнути №1.*8\s?500<small> м.*Зупинка/);
  assert.match(markup, /За 700 м до стопу.*Практичний замір/);
});

test('missing or unpaired inputs, short drums, and a measured zero remain distinct', () => {
  for (const invalid of [null, undefined, '', ' ', 'x', 0, -2, Infinity]) {
    assert.equal(estimateColorLead1({ speed: invalid, rpm: 67 }).value, null);
    assert.equal(estimateColorLead1({ speed: 320, rpm: invalid }).value, null);
  }
  const info = { effective: { workingSpeed: 320, extruder1: 67 }, rpmSpeedBasis: { extruder1: 200 } };
  assert.equal(firstColorLead(info).value, null);
  assert.equal(firstColorLead({ ...info, noDye: true }, { speed: 320, rpm: 67 }).value, null);
  for (const length of ['', 120, 150, -2, 120.7, 'x']) {
    assert.deepEqual(firstColorPoint(length, 150, 700), { stopAt: null, at: null });
  }
  assert.deepEqual(firstColorPoint(849, 150, 700), { stopAt: 699, at: null });
  assert.deepEqual(firstColorPoint(850, 150, 700), { stopAt: 700, at: 0 });
  assert.deepEqual(firstColorPoint(8650, 150, ''), { stopAt: 8500, at: null });
  assert.deepEqual(firstColorPoint(8650, 150, 0), { stopAt: 8500, at: 8500 });
  for (const value of [0, 450]) {
    const observed = { ...info, practical: { colorLead1: value } };
    assert.equal(firstColorLead(observed).value, value);
    assert.equal(firstColorLead(observed, { speed: 320, rpm: 67 }).value, 700);
    assert.equal(observed.practical.colorLead1, value);
  }
});

test('operator approximate advances apply to extruder 2 and retain all five confirmed class/section anchors', () => {
  assert.equal(COLOR_LEAD2_ANCHORS.length, 5);
  for (const { conductorClass, section, lead } of COLOR_LEAD2_ANCHORS) {
    const result = estimateColorLead2({ conductorClass, section });
    assert.equal(result.value, lead);
    assert.equal(result.extruder, 2);
    assert.equal(result.method, 'operator-anchor');
    assert.equal(result.source, 'forecast');
    assert.equal(result.approximate, true);
    assert.equal(result.confidence, 'low');
    assert.equal(result.anchors[0].rpm, undefined, 'no screw speed is fabricated for an operator anchor');
  }
});

test('exact own lead wins over class defaults, including a recorded zero and unlisted conductor classes', () => {
  for (const practicalLead of [0, 300, 1450]) {
    const result = estimateColorLead2({ conductorClass: 5, section: 1.5, practicalLead });
    assert.equal(result.value, practicalLead);
    assert.equal(result.source, 'practical');
    assert.equal(result.approximate, false);
  }
  assert.equal(estimateColorLead2({ conductorClass: 3, section: 4, practicalLead: 800 }).value, 800);
  assert.equal(estimateColorLead2({ conductorClass: 5, section: 1.5, practicalLead: '' }).value, 1600);
});

test('between-anchor estimates remain approximate and never silently extrapolate unsupported sections or classes', () => {
  assert.equal(estimateColorLead2({ conductorClass: 5, section: 2 }).value, 1400);
  assert.equal(estimateColorLead2({ conductorClass: 1, section: '2,0' }).value, 1750);
  assert.equal(estimateColorLead2({ conductorClass: 5, section: 1.25 }).value, 1750);
  assert.equal(estimateColorLead2({ conductorClass: 5, section: 2 }).method, 'operator-interpolation');
  for (const input of [{ conductorClass: 3, section: 1.5 }, { conductorClass: 4, section: 2.5 },
    { conductorClass: 5, section: 6 }, { conductorClass: 1, section: 1 }, { conductorClass: 5, section: '' }]) {
    assert.equal(estimateColorLead2(input).value, null);
  }
});

test('single operation, undyed products and threads cannot receive a second-extruder dye instruction', () => {
  for (const changes of [{ mode: 'single' }, { mode: 'unknown' }, { noDye: true }, { coreKind: 'thread' }]) {
    const result = estimateColorLead2({ conductorClass: 5, section: 1.5, practicalLead: 300, ...changes });
    assert.equal(result.value, null);
    assert.ok(result.reason);
  }
});

test('residence scaling preserves metre lead when line speed and the same screw RPM scale together', () => {
  const known = { lead: 1600, baseSpeed: 250, baseRpm: 100, speed: 300, rpm: 120, sameMaterial: true, sameExtruder: true };
  const original = structuredClone(known);
  assert.equal(scaleColorLead(known).value, 1600);
  assert.equal(scaleColorLead({ ...known, rpm: 100 }).value, 1920, 'unchanged RPM with faster wire extends transition length');
  assert.equal(scaleColorLead({ ...known, speed: 250, rpm: 125 }).value, 1280, 'greater turnover shortens approximate residence length');
  assert.equal(scaleColorLead(known).confidence, 'low');
  assert.deepEqual(known, original);
});

test('residence scaling needs measured speeds and RPM plus an explicitly unchanged material and extruder', () => {
  const known = { lead: 1600, baseSpeed: 250, baseRpm: 100, speed: 300, rpm: 120, sameMaterial: true, sameExtruder: true };
  for (const changes of [{ sameMaterial: false }, { sameExtruder: false }, { sameMaterial: undefined },
    { baseRpm: null }, { baseSpeed: '' }, { rpm: 0 }, { speed: Infinity }, { lead: -1 }]) {
    assert.equal(scaleColorLead({ ...known, ...changes }).value, null);
  }
  assert.equal(scaleColorLead({ lead: 1600, speed: 300, rpm: 120 }).value, null, 'operator anchors alone are not a speed/RPM calibration');
});

test('counter readings sort by time, retain their reference point and put a stopped feed last', () => {
  const leads = [
    { extruder: 1, value: 0, source: 'practical' },
    { extruder: 2, value: 1600, basis: 'end', source: 'forecast' }
  ];
  const markup = changeButton(leads, '15000', 150);
  assert.match(markup, /≈<\/span>13\s?400<small> м.*Перемкнути №2.*За 1\s?600 м до кінця/);
  assert.match(markup, /Перемкнути №2.*14\s?850<small> м.*Зупинка.*Перемкнути №1.*Після зупинки · Практичний замір/);
  assert.equal((markup.match(/class="estimate-mark"/g) ?? []).length, 1);
  assert.match(colorSources({}, leads), /№1 · Практичний замір.*№2 · Прогноз/);
  assert.equal(leads[0].extruder, 1, 'rendering must not move the active pair');
});

test('100 m gives no counter target and 2000 m preserves the stop, lead basis and confidence', () => {
  const leads = [{ extruder: 1, value: 700, source: 'practical' }, { extruder: 2, value: 1600, source: 'forecast' }];
  const short = changeButton(leads, '100', 150);
  assert.match(short, /Перевір довжину/);
  assert.match(short, /За 1\s?600 м до стопу · Прогноз/);
  assert.equal((short.match(/>—<small>/g) ?? []).length, 3);
  assert.doesNotMatch(short, /estimate-mark/);
  const valid = changeButton(leads, '2000', 150);
  assert.match(valid, /≈<\/span>250<small> м.*Перемкнути №2.*1\s?150<small> м.*Перемкнути №1.*Практичний замір.*1\s?850<small> м.*Зупинка/);
  assert.equal((valid.match(/estimate-mark/g) ?? []).length, 1);
  assert.match(valid, /Низька впевненість/);
  const plan = changeButton(leads, '2000', 150, 'player', {
    events: [{extruder:2, at:250, dye:'Синій'}, {extruder:1, at:1150, dye:'Білий'}]
  });
  assert.match(plan, /Перемкнути №2 · синій.*Прогноз.*Перемкнути №1 · білий.*Практичний замір/);
});

test('a missing or out-of-range lead never looks like a usable counter reading', () => {
  const markup = changeButton([{ extruder: 1, value: null }, { extruder: 2, value: 100, basis: 'end' }], '15000', 150);
  assert.match(markup, /Перемкнути №1.*Бракує даних/);
  assert.match(markup, /Перемкнути №2.*Після зупинки · звірити/);
  assert.equal((markup.match(/class="event-row invalid"/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /14\s?900|estimate-mark/);
  assert.match(changeButton({ extruder: 1, value: 700 }, '10', 150), /Перевір довжину/);
});
