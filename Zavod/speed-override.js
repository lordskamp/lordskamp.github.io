import { number, positive, firstSpeed, secondSpeed } from './core.js?v=61';
import { speedRpm } from './rpm.js?v=61';
import { withColorLeads } from './color-lead.js?v=62';
import { DOCENTO_LIMIT, materialOf } from './materials.js?v=61';

export const SPEED_STORAGE = 'zavod-working-speeds-v1';

/** Local speed belongs to the physical mode, independent of the chosen dye. */
export function speedKey(info) {
  const variant = info.coreClass && info.coreClass !== (info.row.conductorClass ?? info.card?.conductorClass) ? ':class' + info.coreClass : '';
  return (materialOf(info.material) ? info.material + ':' : '') + variant + `${info.option.id}:${number(info.row.section)}:${info.mode}${info.option.coreKind === 'thread' ? `:d${number(info.finalDiameter) ?? 'unknown'}` : ''}`;
}

export function speedLimit(info) {
  const speeds = [info.effective.workingSpeed, info.practical.workingSpeed, info.reference.workingSpeed, info.row.maxSpeed, info.knownMaxSpeed].map(positive).filter(value => value !== null);
  return speeds.length ? Math.max(...speeds) : null;
}

/** Limit the operating pair, never the archived measurement or tooling. */
export function applyMaterialLimit(info, selected = info.material) {
  const material = materialOf(selected);
  const base = { ...info, material };
  if (material !== 'Docento') return withColorLeads(base);
  const speed = positive(info.effective?.workingSpeed), rpm = positive(info.effective?.extruder1);
  if (rpm && rpm <= DOCENTO_LIMIT) return withColorLeads(base);
  const limit = speed && rpm ? Math.floor(speed * DOCENTO_LIMIT / rpm * 10) / 10 : null;
  const limited = limit && speedSetup(base, limit);
  if (!limited || limited.error) {
    return withColorLeads({ ...base, effective: { ...info.effective, workingSpeed: null, extruder1: null, extruder2: null },
      sources: { ...info.sources, workingSpeed: null, extruder1: null, extruder2: null },
      stages: { first: null, second: null, working: null, source: null },
      speedWarning: 'Docento · для обмеження №1 потрібні узгоджені оберти й швидкість.' });
  }
  return { ...limited.info, materialLimit: limit, stages: { ...limited.info.stages, source: 'forecast' },
    sources: { ...limited.info.sources, workingSpeed: 'forecast', extruder1: 'forecast',
      ...(limited.info.effective.extruder2 != null && { extruder2: 'forecast' }) },
    speedWarning: 'Docento · швидкість знижено, щоб №1 працював до 60 об/хв.' };
}

/** Preserve the chosen line speed even when the new mode lacks a usable RPM basis. */
export function retainWorkingSpeed(info, target) {
  const speed = positive(target);
  if (!speed) return info;
  if (info.material === 'Docento' && (!positive(info.effective.workingSpeed) ||
      positive(info.effective.extruder1) * speed > DOCENTO_LIMIT * info.effective.workingSpeed)) return info;
  const result = speedSetup(info, speed);
  if (!result.error) return result.info;
  return withColorLeads({ ...info, effective: { ...info.effective, workingSpeed: speed, extruder1: null, extruder2: null },
    sources: { ...info.sources, workingSpeed: 'manual', extruder1: null, extruder2: null },
    stages: { first: firstSpeed(speed), second: secondSpeed(speed), working: speed, source: 'manual' },
    speedWarning: 'Для цієї швидкості бракує даних про оберти.' });
}

/** Always take an unmodified setup; never scale a previous local adjustment. */
export function speedSetup(info, target) {
  const speed = positive(target);
  if (!speed) return { info, error: 'Вкажи швидкість більшу за нуль.' };
  if (speed > 100000) return { info, error: 'Вкажи швидкість не більшу за 100 000 м/хв.' };
  if (speed === positive(info.effective.workingSpeed)) return { info, error: null };
  const thread = info.option.coreKind === 'thread';
  if (!thread && info.rpmConflict) return { info, error: info.rpmConflict };
  const baseSpeed = thread ? positive(info.rpmSpeedBasis && Object.hasOwn(info.rpmSpeedBasis, 'extruder1')
    ? info.rpmSpeedBasis.extruder1 : info.rpmWorkingSpeed) : positive(info.effective.workingSpeed);
  if (thread && positive(info.finalDiameter) === null) return { info, error: 'Спочатку вкажи фінальний діаметр із завдання.' };
  if (thread && baseSpeed === null) return { info, error: 'Для перерахунку джгута потрібна швидкість, за якої записані ці оберти. Додай її в адмінський замір.' };
  const rpm = speedRpm({ mode: info.mode, ...info.effective, maxSpeed: baseSpeed }, speed);
  if (rpm.first === null) return { info, error: rpm.message };
  if (info.material === 'Docento' && (rpm.first > DOCENTO_LIMIT || info.materialLimit && speed > info.materialLimit)) return { info, error: 'Docento · обери меншу швидкість для №1 до 60 об/хв.' };
  return { error: null, info: withColorLeads({ ...info,
    effective: { ...info.effective, workingSpeed: speed, extruder1: rpm.first, extruder2: rpm.second },
    sources: { ...info.sources, workingSpeed: 'manual', extruder1: 'manual', extruder2: info.mode === 'dual' ? 'manual' : info.sources.extruder2 },
    stages: { first: firstSpeed(speed), second: secondSpeed(speed), working: speed, source: 'manual' },
    manualSpeed: { speed, baseSpeed },
    rpmSpeedBasis: { extruder1: speed, ...(rpm.second == null ? {} : { extruder2: speed }) },
    ...(thread ? { rpmWorkingSpeed: speed } : {}),
    rpmConflict: null,
  }) };
}
