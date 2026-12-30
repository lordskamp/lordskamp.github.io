import { number, positive, firstSpeed, secondSpeed } from './core.js?v=61';
import { speedKey, retainWorkingSpeed } from './speed-override.js?v=68';
import { withColorLeads } from './color-lead.js?v=68';
import { cardWarnings } from './technology.js?v=59';
import { MARKING_MAX_SPEED } from './marking.js?v=68';

export const runKey = (info, marking) => speedKey(info) + (marking ? ':printer' : '');

// Only typed readings belong in the journal. A placeholder is never a measurement.
export function lineReading(info, marking, inputs) {
  function read(key, label, max = 100000) {
    const raw = String(inputs[key] ?? '').trim();
    if (!raw) return null;
    const value = positive(raw);
    if (!/^\d+(?:[.,]\d+)?$/.test(raw) || !value || value > max) throw Error('Перевір поле «' + label + '».');
    return value;
  }
  const thread = info.option.coreKind === 'thread';
  if (thread && !positive(info.finalDiameter)) throw Error('Спочатку вкажи діаметр джгута.');
  const speed = read('speed','Швидкість');
  if (!speed) throw Error('Вкажи фактичну швидкість.');
  if (marking && speed > MARKING_MAX_SPEED) throw Error('З маркуванням максимум 150 м/хв.');
  const rpm1 = read('rpm1','Шнек №1');
  const rpm2 = info.mode === 'dual' ? read('rpm2','Шнек №2') : null;
  if (!rpm1 && !rpm2) throw Error('Введи оберти хоча б одного шнека.');
  const sikoraOuter = thread ? null : read('sikoraOuter','SIKORA · ізоляція',1000);
  return { kind:'line-run', key:runKey(info, marking), optionId:info.option.id, section:number(info.row.section),
    coreClass:info.coreClass ?? null, finalDiameter:info.finalDiameter ?? null, mode:info.mode,
    marking:!!marking, material:info.material ?? null, speed, rpm1, rpm2, sikoraOuter };
}

export function applyLineReading(original, run, marking) {
  if (!run || run.key !== runKey(original, marking)) return original;
  const info = retainWorkingSpeed(original, run.speed);
  const effective = { ...info.effective }, sources = { ...info.sources }, practical = { ...info.practical };
  const rpmSpeedBasis = { ...info.rpmSpeedBasis };
  const stored = { ...info.stored, fieldSources:{ ...info.stored.fieldSources } };
  const source = run.time ? 'practical' : 'entered';
  for (const [key, value] of Object.entries({ workingSpeed:run.speed, extruder1:run.rpm1,
    extruder2:run.rpm2, sikoraOuter:run.sikoraOuter })) {
    if (value == null) continue;
    effective[key] = value;
    sources[key] = source;
    if (key.startsWith('extruder')) rpmSpeedBasis[key] = run.speed;
    if (run.time) {
      practical[key] = value;
      const field = key === 'workingSpeed' ? 'maxSpeed' : key;
      stored.fieldSources[field] = { origin:'measurement', source:'Локальний замір', speed:run.speed, updatedAt:run.time };
    }
  }
  const paired = ['extruder1','extruder2'].every(k => effective[k] == null || rpmSpeedBasis[k] === run.speed);
  const complete = effective.extruder1 && (info.mode !== 'dual' || effective.extruder2);
  const result = withColorLeads({ ...info, stored, effective, sources, practical, rpmSpeedBasis, lineRun:run,
    manualSpeed:null, materialNote:null, scaleFrom:null, rpmConflict:paired ? null : info.rpmConflict, speedWarning:complete ? null : info.speedWarning,
    stages:{first:firstSpeed(run.speed),second:secondSpeed(run.speed),working:run.speed,source} });
  return info.noDye ? result : { ...result, warnings:cardWarnings(result) };
}
