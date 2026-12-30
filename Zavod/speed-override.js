import { number, positive, firstSpeed, secondSpeed } from './core.js?v=61';
import { materialOf } from './materials.js?v=68';
import { speedRpm } from './rpm.js?v=61';
import { withColorLeads } from './color-lead.js?v=68';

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

/** Preserve the chosen line speed even when the new mode lacks a usable RPM basis. */
export function retainWorkingSpeed(info, target) {
  const speed = positive(target);
  if (!speed) return info;
  const result = speedSetup(info, speed);
  if (!result.error) return result.info;
  return withColorLeads({ ...info, materialNote:null, effective: { ...info.effective, workingSpeed: speed, extruder1: null, extruder2: null },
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
  const basis = info.scaleFrom ?? info.effective;
  const rpm = speedRpm({ mode: info.mode, ...basis, maxSpeed: info.scaleFrom?.workingSpeed ?? baseSpeed }, speed);
  if (rpm.first === null) return { info, error: rpm.message };
  return { error: null, info: withColorLeads({ ...info, materialNote:null,
    effective: { ...info.effective, workingSpeed: speed, extruder1: rpm.first, extruder2: rpm.second },
    sources: { ...info.sources, workingSpeed: 'manual', extruder1: 'manual', extruder2: info.mode === 'dual' ? 'manual' : info.sources.extruder2 },
    stages: { first: firstSpeed(speed), second: secondSpeed(speed), working: speed, source: 'manual' },
    manualSpeed: { speed, baseSpeed },
    rpmSpeedBasis: { extruder1: speed, ...(rpm.second == null ? {} : { extruder2: speed }) },
    ...(thread ? { rpmWorkingSpeed: speed } : {}),
    rpmConflict: null,
  }) };
}
