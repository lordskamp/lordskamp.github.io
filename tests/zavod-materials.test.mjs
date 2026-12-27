import assert from 'node:assert/strict';
import test from 'node:test';
import { optionFor } from '../Zavod/catalog-base.js';
import { BYPASS_TRIALS, DECEMBER_NOTES, bypassTurns, colorLeadFor, journalLead, estimateColorLead1, estimateColorLead2 } from '../Zavod/color-lead.js';
import { changeButton } from '../Zavod/color-change-ui.js';
import { colorName, firstColorPoint } from '../Zavod/core.js';
import { applyMarkingSpeed } from '../Zavod/marking.js';
import { measurementRecords } from '../Zavod/measurement-input.js';
import { productionSpeed } from '../Zavod/plan-resources.js';
import { setupFor } from '../Zavod/setup-data.js';
import { speedKey, speedSetup } from '../Zavod/speed-override.js';
import { baseline, csv } from '../Zavod/store.js';
import { compareLead } from '../Zavod/technology-ui.js';

const cat = baseline(), option = optionFor('vvgng-p');
const select = (material, catalog = cat) => setupFor(option.id, 1.5, catalog, 'blue', { mode: 'dual', allowColorOverride: true, material });
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-8, `${a} ≠ ${b}`);

test('bypass samples represent first appearance, one corrected observation at 67, no imputed plastics', () => {
  assert.deepEqual(BYPASS_TRIALS.map(r => [r.extruder, r.material, r.rpm, r.seconds]), [
    [1,'Padana',50,250], [1,'Docento',67,136], [1,'Docento',70,140], [2,null,100,510], [2,null,140,370],
  ]);
  near(bypassTurns(1,'Docento'), 157.6);
  near(bypassTurns(1,'Padana'), 12500 / 60);
  near(bypassTurns(2), 102800 / 120);
  assert.equal(bypassTurns(1,'PPI'), null);
  assert.equal(bypassTurns(1,null), null);
  assert.equal(estimateColorLead1({ speed: 200, rpm: 50, material: 'Padana' }).value, 832);
  assert.equal(estimateColorLead1({ speed: 200, rpm: 50, material: 'Docento' }).value, 628);
  for (const material of ['Padana','Docento','PPI']) {
    const estimate = estimateColorLead1({ speed: 320, rpm: 67, material });
    assert.equal(estimate.source, 'forecast');
    assert.equal(estimate.confidence, 'low');
  }
});

test('E2 stop anchor reproduces 2300 while estimates round down and taper the bypass correction', () => {
  const lead = estimateColorLead2({ speed: 510, rpm: 105 });
  assert.equal(lead.value, 2300);
  assert.equal(lead.source, 'practical');
  near(lead.turns, 2300 * 105 / 510);
  assert.deepEqual(firstColorPoint(8650,150,lead.value,lead.basis), { stopAt: 8500, at: 6200 });
  const same = estimateColorLead2({ speed: 255, rpm: 52.5, material: 'PPI' });
  assert.deepEqual([same.value,same.confidence,same.source], [2297,'low','forecast']);
  const other = estimateColorLead2({ speed: 255, rpm: 105 });
  near(other.rawTurns, (lead.turns + bypassTurns(2)) / 2);
  assert.equal(other.turns,Math.floor(other.rawTurns));
  assert.ok(other.value < lead.value && other.value > lead.value / 2);
  assert.equal(estimateColorLead2({ speed: 510, rpm: '' }).value,null);
  assert.equal(estimateColorLead2({ speed: null, rpm: 105 }).value,null);
  assert.equal(estimateColorLead2({ speed: 510, rpm: 105, mode:'single' }).value,null);
  const info = { mode:'dual', effective:{workingSpeed:510,extruder1:67,extruder2:105},rpmSpeedBasis:{extruder1:320,extruder2:510} };
  assert.equal(colorLeadFor(info,1).value,null);
  assert.equal(colorLeadFor(info,2).value,2300);
});

test('ВВГнг-П 1,5 uses the active pair and the Docento limit scales the whole line without modifying source values', () => {
  const before = structuredClone(cat), raw = select(null), doc = select('Docento'), padana = select('Padana'), ppi = select('PPI');
  const values = ({effective:e}) => [e.workingSpeed,e.extruder1,e.extruder2,e.colorLead1,e.colorLead2];
  assert.deepEqual(values(raw),[800,140,195,834,2186]);
  assert.deepEqual(values(doc),[342.8,60,83.6,896,2185]);
  assert.deepEqual(values(padana),[800,140,195,1188,2186]);
  assert.deepEqual(values(ppi),values(raw));
  assert.deepEqual([doc.practical.workingSpeed,doc.practical.extruder1,doc.practical.extruder2],[800,140,195]);
  assert.equal(productionSpeed(doc).value,342.8);
  assert.ok(speedSetup(doc,343).error);
  assert.equal(speedSetup(doc,200).info.effective.extruder1,35);
  const marked = applyMarkingSpeed(doc,true);
  assert.deepEqual(values(marked).slice(0,3),[150,26.3,36.6]);
  assert.equal(productionSpeed(marked).value,150);
  assert.equal(new Set([doc,raw,ppi,padana].map(speedKey)).size,4);
  for (const info of [doc,ppi,padana]) {
    for (const field of ['matrix','dorn','sikoraOuter','sikoraWire']) assert.equal(info.effective[field],raw.effective[field]);
    assert.equal(info.stored.material,undefined);
  }
  assert.deepEqual(cat,before);
});

test('rounding estimated turns down can only move switching later, preserving measured leads and RPM', () => {
  for (const material of [null,'Docento','Padana','PPI']) {
    for (const estimate of [estimateColorLead1,estimateColorLead2]) {
      for (const [speed,rpm] of [[342.8,83.6],[800,140],[200,50],[320,67],[510,105],[150,36.6]]) {
        const lead = estimate({material,speed,rpm});
        assert.equal(lead.rpm,rpm);
        if (lead.source === 'practical') continue;
        assert.equal(lead.turns,Math.floor(lead.rawTurns));
        assert.equal(lead.value,Math.floor(lead.turns * speed / rpm));
        assert.ok(firstColorPoint(8650,150,lead.value).at >= 8500 - lead.rawTurns * speed / rpm);
      }
      assert.equal(estimate({material,speed:200,rpm:60,practicalLead:757}).value,757);
    }
  }
});

test('applied history matches material, mode, screw and speed separately, retaining stop and end origins', () => {
  const record = { baseId: select(null).base.id, optionId: option.id, section:1.5, origin:'measurement', mode:'dual',
    color:'all', maxSpeed:320, extruder1:67, extruder2:105, colorLead1:650, colorLead2:2100, leadBasis1:'end', leadBasis2:'stop' };
  const records = [
    { ...record, id:'specific', material:'Padana', updatedAt:'2026-12-20' },
    { ...record, id:'legacy', extruder1:60, colorLead1:0, colorLead2:1500, leadBasis1:undefined, leadBasis2:undefined, updatedAt:'2026-12-25' },
    { ...record, id:'different', material:'PPI', colorLead1:555, updatedAt:'2026-12-26' },
  ];
  const current = { ...cat, calibrations:records };
  const padana = select('Padana',current), legacy = select(null,current);
  const result = l => [l.value, l.basis, l.source];
  assert.deepEqual(padana.colorLeads.map(result), [[650,'end','practical'],[2100,'stop','practical']]);
  assert.deepEqual(legacy.colorLeads.map(result), [[0,'stop','practical'],[1500,'end','practical']]);
  assert.equal(select('PPI',current).effective.colorLead1,555);
  assert.equal(select('Docento',current).colorLeads[0].source,'forecast');
  assert.equal(speedSetup(padana,160).info.colorLeads[0].source, 'forecast');
  records.push({ ...records[0], id:'half', maxSpeed:160, extruder1:33.5, extruder2:52.5, colorLead1:610, updatedAt:'2026-12-19' });
  assert.equal(speedSetup(select('Padana',current),160).info.colorLeads[0].value,610);
  assert.equal(firstColorPoint(8650,150,2300,'end').at,6350);
  assert.equal(firstColorPoint(8650,250,2300,'end').at,6350);
  assert.equal(firstColorPoint(8650,250,2300,'stop').at,6100);
  const html = changeButton(padana.colorLeads,8650,150);
  assert.match(html,/8\s?000.*до кінця.*Практичний замір/);
  assert.match(html,/6\s?400.*до стопу.*Практичний замір/);
  assert.match(html,/Padana/);
  assert.match(csv(current),/Padana.*До кінця.*До зупинки/);
  assert.equal(records[1].material,undefined);
});

test('a Docento run above 60 remains a measurement while working values are scaled and re-estimated', () => {
  const row = { baseId:select(null).base.id, optionId:option.id, section:1.5, origin:'measurement', mode:'dual', id:'doc',
    material:'Docento', maxSpeed:320, extruder1:67, extruder2:105, colorLead1:700, leadBasis1:'stop' };
  const info = select('Docento',{...cat, calibrations:[row]});
  assert.equal(row.extruder1,67);
  assert.equal(info.practical.colorLead1,700);
  assert.equal(info.effective.extruder1,60);
  assert.equal(info.effective.workingSpeed,286.5);
  assert.equal(info.colorLeads[0].source,'forecast');
  assert.notEqual(info.effective.colorLead1,700);
});

test('December notes and complete shutdown are not observations of a stop-relative pigment switch', () => {
  const [a,b] = DECEMBER_NOTES;
  assert.deepEqual([a.lead1,a.lead2,a.basis,a.stopAt,a.bathPosition,a.action1,a.action2],[750,1500,'end',null,null,'zero','zero']);
  assert.deepEqual([b.lead2,b.speed,b.material,b.basis,b.secondResult],[1600,null,null,null,'too-late']);
  const entry = {material:'Padana',mode:'dual',from:'yellow-green',to:'blue',action1:'zero',action2:'zero',lead1:750,lead2:1500,
    basis:'end',speed:200,rpm1:60,rpm2:100,scrap:0};
  for (const i of [1,2]) {
    assert.equal(compareLead([entry],{...entry,['action'+i]:'off'},i),null);
    assert.equal(compareLead([entry],{...entry,basis:'stop'},i),null);
  }
});

test('local calibration needs a matched transition with measured zero scrap and excludes full shutdown', () => {
  const info = select('Padana'), lead = info.colorLeads[0];
  const drum = { section: 1.5, color:'yellow-green' }, next = {color:'blue'};
  const record = { material:'Padana',optionId:info.option.id,section:1.5,mode:info.mode,coreClass:info.coreClass,
    speed:800,rpm1:140,lead1:910,basis:'end',action1:'zero',scrap:0,from:colorName(drum.color),to:colorName(next.color) };
  const check = changes => journalLead([{...record,...changes}], lead, info, drum, next);
  assert.equal(check({}).value,910);
  assert.equal(check({}).basis,'end');
  for (const changes of [{scrap:null},{scrap:1},{action1:'off'},{speed:790},{rpm1:150},{basis:''},{material:'PPI'},{to:'?'}])
    assert.equal(check(changes),lead);
});

test('form preserves a measured zero and drops the basis of a blank or disabled screw', () => {
  const inputs = { material:'PPI', extruder1:'55', extruder2:'0', colorLead1:'0', colorLead2:'', leadBasis1:'stop', leadBasis2:'end' };
  const [saved] = measurementRecords(inputs);
  assert.deepEqual([saved.material,saved.colorLead1,saved.colorLead2,saved.leadBasis1,saved.leadBasis2],['PPI',0,null,'stop',undefined]);
  assert.throws(()=>measurementRecords({...inputs,material:'?' }));
  assert.throws(()=>measurementRecords({...inputs,leadBasis1:'?' }));
});
