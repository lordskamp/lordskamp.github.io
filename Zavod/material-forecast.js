import { positive, firstSpeed, secondSpeed, fmt } from './core.js?v=61';
import { PVS_DOCENTO_RUN } from './color-lead.js?v=68';
import { RECIPES } from './data.js?v=59';
import { DOCENTO_TARGET } from './materials.js?v=68';

// The handwritten recipe is shared with ШВВП. Only the ПВС run was identified.
const pvs = PVS_DOCENTO_RUN;
const padana = RECIPES.find(r => r.id === 'pvs-shvvp-1-5');
export const PVS_RUNS = [
  { ...padana, material:'Padana', leadBasis2:'end' },
  { material:pvs.material, maxSpeed:pvs.speed, extruder1:pvs.rpm1, extruder2:pvs.rpm,
    sikoraOuter:pvs.sikoraOuter, colorLead2:pvs.lead, leadBasis2:pvs.basis, source:'Практичний замір · ПВС 1,5 · Docento' },
].map(r => ({ ...r, baseId:padana.id, cableId:padana.cableId, optionId:pvs.optionId,
  section:pvs.section, mode:pvs.mode, origin:'measurement', coreClass:5 }));

const median = values => {
  const sorted = [...values].sort((a,b) => a-b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid-1] + sorted[mid]) / 2;
};
const round = n => Math.round(n * 10) / 10;

// Compare speed and RPM per metre separately. Bypass times measure transit,
// not output per turn. Never assign a material to an untagged baseline.
function materialGroups(info, rows, screws) {
  const groups = new Map();
  for (const r of rows) {
    if (r.optionId !== info.option.id || r.mode !== info.mode || r.marking || r.printerLimited ||
        r.deletedAt || r.withdrawnAt || r.retired || r.inactive || !['Padana','Docento'].includes(r.material)) continue;
    const grade = r.coreClass ?? info.card.rows.find(row => row.section === r.section)?.conductorClass ?? info.card.conductorClass;
    if (grade !== info.coreClass || !positive(r.section) || !positive(r.sikoraOuter)) continue;
    const speed = positive(r.maxSpeed ?? r.speed);
    const rpm = screws.map(k => positive(r[k] ?? r['rpm'+k.at(-1)]));
    if (!speed || rpm.some(n => !n)) continue;
    const key = r.section + '/' + r.sikoraOuter;
    if (!groups.has(key)) groups.set(key,{section:r.section, Padana:[], Docento:[]});
    groups.get(key)[r.material].push([speed,...rpm.map(n => n / speed)]);
  }
  return groups;
}

function pairedFactors(info, groups, screws) {
  const pairs = [...groups.values()].filter(g => g.Padana.length && g.Docento.length);
  // A single operator-confirmed comparison at different SIKORA settings is
  // a provisional ПВС-only fallback. Prefer matched diameters as soon as available.
  if (!pairs.length && info.option.id === pvs.optionId && info.mode === pvs.mode && info.coreClass === 5) {
    return { sections:[pvs.section], provisional:true, speed:pvs.speed / padana.maxSpeed,
      rates:[pvs.rpm1 / pvs.speed / (padana.extruder1 / padana.maxSpeed), pvs.rpm / pvs.speed / (padana.extruder2 / padana.maxSpeed)] };
  }
  if (!pairs.length) return null;
  const factor = i => median(pairs.map(g => median(g.Docento.map(r => r[i])) / median(g.Padana.map(r => r[i]))));
  return { sections:[...new Set(pairs.map(g => g.section))], speed:factor(0), rates:screws.map((_,i) => factor(i+1)) };
}

export function materialForecast(info, rows) {
  const { material, effective:base, mode, stored } = info;
  if (!['Padana','Docento'].includes(material) || !['single','dual'].includes(mode) || info.noDye ||
      info.rpmConflict || !positive(base.workingSpeed) || stored.material === material) return info;
  const screws = mode === 'dual' ? ['extruder1','extruder2'] : ['extruder1'];
  if (screws.some(k => !positive(base[k]) || info.rpmSpeedBasis[k] !== base.workingSpeed)) return info;
  const groups = materialGroups(info,rows,screws);
  const same = groups.get(info.row.section + '/' + base.sikoraOuter);
  const factors = material === 'Docento' && pairedFactors(info,groups,screws);
  const measured = same?.[material];
  const standard = same?.Padana;
  const source = measured?.length ? measured : factors && standard?.length ? standard : null;
  const rate = i => source ? median(source.map(row => row[i+1])) : base[screws[i]] / base.workingSpeed;
  let speed = base.workingSpeed;
  let method = 'material-baseline';
  let note = material + ' · базовий режим, окремого заміру немає.';
  if (measured?.length) {
    speed = median(measured.map(row => row[0]));
    method = 'material-journal';
    note = material + ' · прогноз за журналом цього режиму.';
  } else if (factors) {
    speed = round((source ? median(source.map(row => row[0])) : speed) * factors.speed);
    method = 'material-pairs';
    note = 'Docento · оцінка за парами Padana/Docento для ' + factors.sections.map(s => fmt(s)).join(', ') + ' мм².' +
      (factors.provisional ? ' SIKORA відрізнялась (2,80 і 2,87 мм).' : '');
  } else if (material === 'Docento' && base.extruder1 > DOCENTO_TARGET) {
    speed = Math.floor(speed * DOCENTO_TARGET / base.extruder1 * 10) / 10;
    method = 'docento-start';
    note = 'Docento · стартовий прогноз за рекомендацією №1 ≈60 об/хв. Швидкість можна змінити.';
  }
  if (!(speed > 0 && speed <= 100000)) return info;
  const effective = { ...base, workingSpeed:speed }, sources = { ...info.sources, workingSpeed:'forecast' };
  const rpmSpeedBasis = {};
  for (const [i,key] of screws.entries()) {
    effective[key] = method === 'material-baseline' ? base[key]
      : round(rate(i) * speed * (method === 'material-pairs' ? factors.rates[i] : 1));
    if (!(effective[key] > 0 && effective[key] <= 100000)) return info;
    sources[key] = 'forecast';
    rpmSpeedBasis[key] = speed;
  }
  const forecast = { ...info.forecast, rpmSpeedBasis, rpmWorkingSpeed:speed,
    fieldMethods:{ ...info.forecast.fieldMethods }, fieldConfidence:{ ...info.forecast.fieldConfidence } };
  for (const k of ['workingSpeed', ...screws]) {
    forecast[k] = effective[k];
    forecast.fieldMethods[k] = method;
    forecast.fieldConfidence[k] = 'low';
  }
  return { ...info, effective, sources, forecast, rpmSpeedBasis, materialNote:note, scaleFrom:method === 'docento-start' ? base : null,
    stages:{ working:speed, first:firstSpeed(speed), second:secondSpeed(speed), source:'forecast' } };
}
