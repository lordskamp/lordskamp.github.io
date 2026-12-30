import assert from 'node:assert/strict';
import test from 'node:test';
import { optionFor } from '../Zavod/catalog-base.js';
import { BYPASS_TRIALS, DECEMBER_NOTES, bypassTurns, colorLeadFor, journalLead, estimateColorLead1, estimateColorLead2 } from '../Zavod/color-lead.js';
import { changeButton } from '../Zavod/color-change-ui.js';
import { colorName, firstColorPoint, planDrum } from '../Zavod/core.js';
import { applyMarkingSpeed } from '../Zavod/marking.js';
import { measurementRecords } from '../Zavod/measurement-input.js';
import { productionSpeed } from '../Zavod/plan-resources.js';
import { setupFor } from '../Zavod/setup-data.js';
import { speedKey, speedSetup } from '../Zavod/speed-override.js';
import { baseline, csv } from '../Zavod/store.js';
import { compareLead } from '../Zavod/technology-ui.js';
import { docentoAdvice } from '../Zavod/materials.js';
import { lineReading, applyLineReading } from '../Zavod/line-run.js';

const cat = baseline(), option = optionFor('vvgng-p');
const select = (material, catalog = cat) => setupFor(option.id, 1.5, catalog, 'blue', { mode: 'dual', allowColorOverride: true, material });
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-8, `${a} ≠ ${b}`);

test('ПВС 1.5 Docento E2 is measured from the stop, including in the drum plan', () => {
  const input = { optionId:'pvs-380--pvs', section:1.5, material:'Docento', speed:300, rpm:100 };
  const lead = estimateColorLead2(input);
  assert.deepEqual([lead.value,lead.source,lead.basis],[2200,'practical','stop']);
  near(lead.turns, 2200 / 3);
  assert.deepEqual(firstColorPoint(15000,150,lead.value,lead.basis),{stopAt:14850,at:12650});
  const drum = { cableId:input.optionId, section:1.5, color:'yellow-green', length:15000, mode:'dual' };
  const plan = planDrum(drum,{...drum,color:'blue'},'dual',{lead2:lead.value,leadBasis2:lead.basis});
  assert.equal(plan.events.find(e=>e.extruder === 2).at,12650);
  assert.match(changeButton(lead,15000,150), /12\s?650.*За 2\s?200 м до стопу.*Практичний замір/);
  const scaled = estimateColorLead2({...input,speed:240,rpm:80});
  assert.deepEqual([scaled.turns,scaled.value,scaled.source,scaled.confidence],[733,2199,'forecast','low']);
  const changed = estimateColorLead2({...input,speed:240});
  near(changed.rawTurns, .8 * lead.turns + .2 * bypassTurns(2));
  assert.equal(changed.value, Math.floor(Math.floor(changed.rawTurns) * 2.4));
  for (const other of [{optionId:'pvs-380--shvvp'},{optionId:undefined},{section:2.5},{conductorClass:4},{material:null},{material:'Padana'},{material:'PPI'}]) {
    const result = estimateColorLead2({...input,...other});
    assert.deepEqual([result.value,result.source],[1860,'forecast']);
  }
  assert.equal(estimateColorLead2({...input,mode:'single'}).value,null);
  assert.equal(estimateColorLead2({...input,practicalLead:0,basis:'end'}).value,0);
});

test('ПВС keeps the actual 63/100 pair with a Docento recommendation and the legacy end observation', () => {
  const id = 'pvs-380--pvs';
  const setup = (material, catalog = cat) => setupFor(id,1.5,catalog,'yellow-green',{material});
  const info = setup('Docento');
  const pair = row => [row.workingSpeed,row.extruder1,row.extruder2,row.colorLead2];
  assert.deepEqual(pair(info.practical),[300,63,100,2200]);
  assert.equal(info.practical.colorLead1,null);
  assert.deepEqual(pair(info.effective),[300,63,100,2200]);
  assert.equal(info.effective.sikoraOuter,2.87);
  assert.equal(setup(null).effective.sikoraOuter,2.8);
  assert.equal(info.colorLeads[1].source,'practical');
  assert.equal(firstColorPoint(15000,150,info.colorLeads[1].value,info.colorLeads[1].basis).at,12650);
  const trial = colorLeadFor(info,2,{speed:300,rpm1:63,rpm2:100});
  assert.deepEqual([trial.value,trial.source,trial.basis],[2200,'practical','stop']);
  const legacy = setup(null);
  assert.deepEqual(pair(legacy.effective),[400,81,118,2000]);
  assert.equal(legacy.colorLeads[1].basis,'end');
  assert.equal(setup('Padana').practical.workingSpeed,400);
  const newer = {...info.stored, updatedAt:'2026-12-30', maxSpeed:270, extruder1:55, extruder2:90, colorLead2:2100};
  const updated = setup('Docento',{...cat,calibrations:[newer]});
  assert.deepEqual(pair(updated.effective),[270,55,90,2100]);
  assert.equal(updated.colorLeads[1].source,'practical');
});

test('manual screw readings are paired with the current speed, with only entered fields saved', () => {
  const info = setupFor('pvs-380--pvs',1.5,cat,'yellow-green',{material:'Docento'});
  const before = structuredClone(info.effective);
  const run = lineReading(info,false,{ speed:'300', rpm1:'', rpm2:'102,5', sikoraOuter:'' });
  assert.deepEqual([run.material,run.speed,run.rpm1,run.rpm2,run.sikoraOuter],['Docento',300,null,102.5,null]);
  assert.equal(run.colorLead2,undefined);
  const temporary = applyLineReading(info,run,false);
  assert.equal(temporary.sources.extruder2,'entered');
  assert.equal(temporary.practical.extruder2,100);
  assert.deepEqual([temporary.effective.extruder1,temporary.effective.colorLead1,temporary.effective.colorLead2],[63,747,2154]);
  assert.equal(temporary.colorLeads[1].source,'forecast');
  const saved = applyLineReading(info,{...run,time:'2026-12-30T12:00:00Z'},false);
  assert.equal(saved.sources.extruder2,'practical');
  assert.equal(saved.practical.extruder2,102.5);
  assert.equal(saved.stored.fieldSources.extruder2.speed,300);
  assert.equal(applyLineReading(info,run,true),info);
  for (const other of [select('Docento'),{...info,material:null},{...info,mode:'single'},{...info,coreClass:4}]) {
    assert.equal(applyLineReading(other,run,false),other);
  }
  const changed = applyLineReading(info,lineReading(info,false,{speed:240,rpm1:'65,5'}),false);
  assert.deepEqual([changed.effective.extruder1,changed.effective.extruder2,changed.colorLeads[1].speed],[65.5,80,240]);
  assert.equal(changed.sources.extruder2,'manual');
  assert.deepEqual(info.effective,before);
  const diameter = applyLineReading(info,lineReading(info,false,{speed:300,rpm2:100,sikoraOuter:'2,8'}),false);
  assert.equal(diameter.colorLeads[1].source,'forecast');
  assert.equal(diameter.effective.sikoraOuter,2.8);
  assert.equal(diameter.effective.matrix,info.effective.matrix);
});

test('Docento advice never blocks entry, marking and missing fields still matter', () => {
  const info = select('Docento');
  assert.match(docentoAdvice(info.material,63),/рекомендовано/);
  assert.equal(docentoAdvice(info.material,60),'');
  assert.equal(docentoAdvice('PPI',75),'');
  assert.equal(lineReading(info,true,{speed:150,rpm1:70}).rpm1,70);
  assert.throws(()=>lineReading(info,true,{speed:151,rpm1:70}),/150/);
  for (const rpm1 of [null,'',' ','-1','0','34/50','NaN','53,1.3','100001']) {
    assert.throws(()=>lineReading(info,false,{speed:300,rpm1}));
  }
  assert.throws(()=>lineReading(info,false,{speed:'',rpm1:50}));
  assert.equal(lineReading({...info,mode:'single'},false,{speed:300,rpm1:61,rpm2:99}).rpm2,null);
});

test('ПВС Padana/Docento comparison is scoped, replaces neither the old end cue nor an actual operating pair', () => {
  const pvs = (material,s,extra={}) => setupFor('pvs-380--pvs',s,cat,'yellow-green',{material,...extra});
  const pair = info => ['workingSpeed','extruder1','extruder2'].map(k => info.effective[k]);
  const padana = pvs('Padana',1.5), doc = pvs('Docento',1.5);
  assert.deepEqual(pair(padana),[400,81,118]);
  assert.equal(padana.stored.material,'Padana');
  assert.deepEqual([padana.colorLeads[1].value,padana.colorLeads[1].basis],[2000,'end']);
  assert.deepEqual(pair(doc),[300,63,100]);
  assert.deepEqual([doc.colorLeads[1].value,doc.colorLeads[1].basis],[2200,'stop']);
  const projected = pvs('Docento',2.5);
  assert.deepEqual(pair(projected),[180,60.7,84.7]);
  assert.equal(projected.forecast.fieldMethods.workingSpeed,'material-pairs');
  assert.equal(projected.practical.workingSpeed,240);
  assert.equal(projected.sources.extruder1,'forecast');
  assert.deepEqual(pair(pvs('Padana',2.5)),[240,78,100]);
  assert.equal(pvs('Padana',2.5).stored.material,undefined);
  assert.notEqual(setupFor('pvs-380--shvvp',2.5,cat,'blue',{material:'Docento'}).forecast.fieldMethods.workingSpeed,'material-pairs');
  assert.notEqual(pvs('Docento',2.5,{coreClass:4}).forecast.fieldMethods.workingSpeed,'material-pairs');
  const run = {optionId:'pvs-380--pvs',mode:'dual',coreClass:5,section:1,material:'Padana',speed:400,rpm1:80,rpm2:100,sikoraOuter:2.5};
  const other = {...run,material:'Docento',speed:320,rpm1:68,rpm2:90};
  const forecast = changes => pvs('Docento',2.5,{observations:[run,{...other,...changes}]});
  assert.deepEqual(pair(forecast({})),[192,66.3,90]);
  for (const changes of [{material:null},{mode:'single'},{marking:true},{sikoraOuter:2.55},{rpm1:null},{speed:null},{inactive:true}]) {
    assert.deepEqual(pair(forecast(changes)),pair(projected));
  }
  const manual = speedSetup(select('Docento'),800).info;
  assert.deepEqual(pair(manual),[800,140,195]);
  assert.equal(manual.materialNote,null);
});

test('confidence belongs to each screw and needs independent, consistent, stop-relative runs', () => {
  const info = select('Padana'), lead = info.colorLeads[0];
  const drum = {section:1.5,color:'yellow-green'}, next = {color:'blue'};
  const a = {optionId:info.option.id,section:1.5,mode:info.mode,coreClass:info.coreClass,material:info.material,
    from:colorName(drum.color),to:colorName(next.color),drumId:'a',sikoraOuter:2.6,speed:720,rpm1:126,action1:'zero',lead1:1000,basis:'stop',scrap:0};
  const b = {...a,drumId:'b',speed:880,rpm1:154,action1:'switch',lead1:1020};
  const check = changes => journalLead([a,{...b,...changes}],lead,info,drum,next);
  const medium = check({});
  assert.deepEqual([medium.confidence,medium.source,medium.sampleCount,medium.turns,medium.value],['medium','forecast',2,176,1005]);
  assert.match(changeButton([medium,info.colorLeads[1]],15000,150), /№2 · Низька впевненість.*№1 · Середня впевненість/);
  for (const changes of [{drumId:'a'},{basis:'end'},{lead1:1300},{speed:750},{action1:'off'},{to:'?'},{marking:true},{scrap:null},{scrap:2},{material:'PPI'},{sikoraOuter:null},{sikoraOuter:2.7}]) {
    assert.equal(check(changes),lead);
  }
  assert.equal(journalLead([a,b],lead,info),lead);
  const main = setupFor(info.option.id,1.5,cat,'blue',{mode:'dual',allowColorOverride:true,material:'Padana',
    standalone:true,observations:[a,{...b,to:colorName('brown')}]});
  assert.equal(main.colorLeads[0].confidence,'medium');
  assert.equal(main.colorLeads[1].confidence,'low');
});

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

test('ВВГнг-П 1,5 has an editable Docento start estimate without overwriting the untagged pair', () => {
  const before = structuredClone(cat), raw = select(null), doc = select('Docento'), padana = select('Padana'), ppi = select('PPI');
  const values = ({effective:e}) => [e.workingSpeed,e.extruder1,e.extruder2,e.colorLead1,e.colorLead2];
  assert.deepEqual(values(raw),[800,140,195,834,2186]);
  assert.deepEqual(values(doc),[342.8,60,83.6,896,2185]);
  assert.deepEqual(values(padana),[800,140,195,1188,2186]);
  assert.deepEqual(values(ppi),values(raw));
  assert.deepEqual([doc.practical.workingSpeed,doc.practical.extruder1,doc.practical.extruder2],[800,140,195]);
  assert.equal(productionSpeed(doc).value,342.8);
  assert.equal(speedSetup(doc,400).info.effective.extruder1,70);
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

test('a Docento run above 60 remains a measurement without reducing working speed', () => {
  const row = { baseId:select(null).base.id, optionId:option.id, section:1.5, origin:'measurement', mode:'dual', id:'doc',
    material:'Docento', maxSpeed:320, extruder1:67, extruder2:105, colorLead1:700, leadBasis1:'stop' };
  const info = select('Docento',{...cat, calibrations:[row]});
  assert.equal(row.extruder1,67);
  assert.equal(info.practical.colorLead1,700);
  assert.equal(info.effective.extruder1,67);
  assert.equal(info.effective.workingSpeed,320);
  assert.equal(info.colorLeads[0].source,'practical');
  assert.equal(info.effective.colorLead1,700);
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
