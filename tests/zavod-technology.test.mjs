import test from 'node:test';
import assert from 'node:assert/strict';
import { REFERENCE_CARDS } from '../Zavod/reference-data.js';
import { findVariants, catalogOption } from '../Zavod/catalog-options.js';
import { setupFor } from '../Zavod/setup-data.js';
import { speedSetup, speedKey } from '../Zavod/speed-override.js';
import { baseline, catalogArchive, csv, FIELDS } from '../Zavod/store.js';
import { expandJobs, scheduleJobs, productionSummary } from '../Zavod/planner.js';
import { photoRowsToJobs } from '../Zavod/photo-import.js';
import { restorePlanner } from '../Zavod/plan-ui.js';
import { comparison, inspectControl, compareLead } from '../Zavod/technology-ui.js';
import { measurementRecords } from '../Zavod/measurement-input.js';
import { validateMeasurement } from '../api/zavod-worker.js';

const card = id => REFERENCE_CARDS.find(c => c.id === id);
const optionId = 'h05-en--h05vv-f';
const dual = (id, section) => setupFor(id, section, baseline(), 'black');

test('technology cards use the PDF values and null zones', () => {
  const cards = REFERENCE_CARDS.filter(c => c.profile);
  assert.equal(cards.length, 15);
  assert.equal(cards.flatMap(c => c.rows).length, 84);
  const pvs = card('pvs-380').rows[1];
  assert.deepEqual([pvs.rpm1, pvs.rpm2, pvs.sikoraPDF], [null,120,2.2]);
  assert.equal(pvs.matrix, 2.1);
  assert.deepEqual(card('h05-en').rows.map(r => r.dorn), [1.25,1.35,1.65,2.15,2.65,3.2]);
  assert.equal(card('h05-en').rows.at(-1).matrix, 4.6);
  assert.equal(dual('pvs-380--pvsng', .75).reference.sikoraOuter, 2.2);
  assert.equal(card('ysly-shared').rows.at(-1).matrix, 4.25);
  assert.equal(card('ysly-shared').profile.e2[4], null);
  assert.equal(card('h07v-k').rows.at(-2).outerNom, 4.12);
  assert.equal(card('vvg-p-066').rows[0].pvcKgKm, 5);
  assert.equal(card('pv3').profile.e1, undefined);
  assert.match(comparison(dual('cykyl-u--cykyl-u', 2.5)), /400 \/ 160/);
});

test('aliases keep the original IDs, class and handwritten H05 variants separate', () => {
  assert.equal(findVariants('MYYS')[0].id, 'ysly-shared--myys');
  assert.equal(catalogOption('ysly-shared--myys').brand, 'MYYM');
  assert.equal(catalogOption('vvg3--vvgzng').brand, 'ВВГ3нг');
  assert.equal(catalogOption('vvg-066--vvgzng').brand, 'ВВГзнг');
  const variants = findVariants('H05VV-F', 1.5);
  assert(variants.some(o => o.dotted && o.cardId === 'ysly-shared'));
  assert(variants.some(o => o.standard === 'EN 50525-2-11'));
  assert(variants.some(o => o.id === 'h05-partial--h05vv-f'));
  const shared = dual('ysly-shared--h05vv-f', 1.5);
  assert.deepEqual([shared.practical.dorn,shared.practical.matrix,shared.effective.extruder1,shared.effective.extruder2], [1.7,2.8,70,112]);
  assert.equal(dual(optionId, 1.5).practical.extruder1, null);
});

test('partial speed data retain compatible handwriting and block scaling at a mismatched basis', () => {
  const single = setupFor('pv3--pv3', .5, baseline(), 'blue');
  assert.deepEqual([single.practical.dorn,single.effective.workingSpeed,single.rpmSpeedBasis.extruder1], [.95,350,350]);
  assert.equal(single.stored.fieldSources.dorn.origin, 'handwritten');
  assert.equal(single.stored.fieldSources.extruder1.origin, 'measurement');
  assert.equal(speedSetup(single,175).info.effective.extruder1, 29);
  const catalog = baseline(), row = catalog.calibrations[0];
  catalog.calibrations.push({ ...row, id: 'speed', measurementId: 'speed', extruder1:null, extruder2:null,
    maxSpeed: 120, updatedAt:'2026-12-23T00:00:00Z', createdAt:'2026-12-23T00:00:00Z' });
  const mixed = setupFor(row.optionId, row.section, catalog, 'black');
  assert.equal(mixed.effective.workingSpeed, 120);
  assert.equal(mixed.rpmSpeedBasis.extruder1, 150);
  assert.equal(mixed.forecast.rpmSpeedBasis.extruder1, 150);
  assert.ok(speedSetup(mixed, 100).error);
});

test('a class override reaches the lead model and keeps a distinct local speed key', () => {
  const normal = dual(optionId,1.5);
  const changed = setupFor(optionId,1.5,baseline(),'black',{coreClass:1});
  assert.equal(normal.forecast.colorLead2Model.value,1600);
  assert.equal(changed.forecast.colorLead2Model.value,1900);
  assert.notEqual(speedKey(normal),speedKey(changed));
  assert.match(changed.warnings.join(), /Клас/);
  assert.equal(dual('pv3--pv3', 2.5).coreClass, 4);
});

test('seven cores survive photo review, scheduling, restore and separate production accounting', () => {
  const colors = ['yellow-green',...Array(6).fill('black')];
  const { jobs, errors } = photoRowsToJobs([{ cableId:optionId, colors, section:1.5, lengthsText:'1' }], () => 'job');
  assert.deepEqual(errors, []);
  const { drums } = expandJobs(jobs);
  assert.equal(new Set(drums.map(d => d.id)).size, 7);
  assert.deepEqual(drums.slice(1).map(d => d.coreNumber), [1,2,3,4,5,6]);
  const state = { cableId:optionId, section:1.5 };
  restorePlanner({ drums:scheduleJobs(jobs,drums).drums, planJobs:jobs, jobs }, state);
  assert.equal(state.drums.filter(d => d.coreNumber).length, 6);
  for (const d of state.drums) d.status = 'done';
  const full = productionSummary(state.drums, state.planJobs);
  assert.equal(full.doneMetres,7000);
  assert.equal(full.ready[0].readyMetres,1000);
  const incomplete = state.drums.filter(d => d.coreNumber !== 5);
  for (const definitions of [jobs, []]) assert.equal(productionSummary(state.drums.map(d =>
    d.coreNumber === 5 ? { ...d,status:'queued' } : d), definitions).ready[0].readyMetres,0);
  assert.equal(productionSummary(incomplete,jobs).ready[0].complete,false);
});

test('control checks use a cooled diameter and distinguish missing data from measured zero scrap', () => {
  const info = dual(optionId,1.5);
  assert.deepEqual(inspectControl(info,{sikoraOuter:99}),[]);
  assert.equal(inspectControl(info,{cooled:99, minimum:.1, speed:160, marking:true}).length,3);
  const r = {material:'CI',mode:'dual',from:'green',to:'blue',action2:'zero',lead2:1500,basis:'stop',rpm2:100,speed:200,scrap:0};
  const first = { ...r, speed:320, rpm1:67, action1:'switch', lead1:700 };
  const zero = { ...first, action1:'zero' };
  assert.equal(compareLead([first],zero,1),700);
  assert.equal(compareLead([zero],first,1),700);
  assert.equal(compareLead([{...first,action1:'off'}],first,1),null);
  assert.equal(compareLead([{...r,action2:'switch'}],r,2),null);
  assert.equal(compareLead([r],{...r,speed:100},2),750);
  for (const change of [{action2:'off'},{basis:'end'},{material:'TI 1'},{scrap:null}]) {
    assert.equal(compareLead([{...r,...change}],r,2),null);
  }
});

test('archive and CSV retain public history without duplicate applied IDs', () => {
  const catalog = baseline();
  catalog.recipes.push({ ...catalog.calibrations[0], id:'applied' });
  const archive = catalogArchive(catalog);
  assert.equal(archive.handwritten.length,37);
  assert.equal(archive.calibrations.length,16);
  assert.equal(csv(catalog).split('\r\n').length,54);
  assert.equal(new Set(archive.calibrations.map(r => r.measurementId)).size,16);
});

test('printer-limited records are labelled and cannot train an unrestricted speed curve', () => {
  const row = {...baseline().calibrations[0],printerLimited:true,note:''};
  assert.equal(validateMeasurement(row).printerLimited,true);
  assert.throws(() => measurementRecords({...row,maxSpeed:151}));
  assert.throws(() => validateMeasurement({...row,maxSpeed:151}));
  const info = setupFor(row.optionId,row.section,{calibrations:[row]},'black');
  assert.equal(info.practical.workingSpeed,150);
  assert.equal(info.rpmSpeedBasis.extruder1,150);
  assert.notEqual(info.forecast.fieldMethods.workingSpeed,'measured-value');
});

test('hold out all records for each size and mode, compare only forecast fields', t => {
  const catalog = baseline();
  const id = r => [r.optionId,r.section,r.mode].join('|');
  const groups = Object.groupBy(catalog.calibrations, id);
  let verified = 0;
  const errors = {workingSpeed:[],extruder1:[],extruder2:[],knownV1:[],knownV2:[]};
  for (const [key,records] of Object.entries(groups)) {
    const {optionId,section,mode} = records[0];
    const current = setupFor(optionId,section,catalog,'blue',{mode,allowColorOverride:true});
    const filtered = { recipes:catalog.recipes.filter(r => id(r)!==key), calibrations:catalog.calibrations.filter(r => id(r)!==key) };
    const hidden = setupFor(optionId,section,filtered,'blue',{mode,allowColorOverride:true});
    records.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    for (const [field] of FIELDS) {
      const actual = records.find(r=>r[field]!=null)?.[field];
      if (actual == null) continue;
      const k = field==='maxSpeed' ? 'workingSpeed' : field;
      assert.equal(current.practical[k], actual);
      if (k === 'dorn' || k === 'matrix') {
        assert.equal(current.effective[k], current.reference[k]);
        verified++;
        continue;
      }
      assert.equal(current.effective[k], actual);
      assert.equal(current.sources[k], 'practical');
      verified++;
      if (!errors[k] || hidden.sources[k] !== 'forecast') continue;
      const ratio = hidden.effective[k] / actual;
      errors[k].push(Math.abs(ratio - 1));
      const speed = records.find(r=>r.maxSpeed!=null)?.maxSpeed;
      if (k.startsWith('extruder') && speed && hidden.effective.workingSpeed) {
        errors['knownV'+k.at(-1)].push(Math.abs(ratio * speed / hidden.effective.workingSpeed - 1));
      }
    }
  }
  assert.equal(verified,86);
  for (const [k,values] of Object.entries(errors)) {
    const mean = values.reduce((a,b)=>a+b,0)/values.length;
    assert(Number.isFinite(mean));
    t.diagnostic(k+' n='+values.length+' MAPE '+(mean*100).toFixed(2)+'%');
  }
});
