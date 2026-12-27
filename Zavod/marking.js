import { number } from './core.js?v=61';
import { retainWorkingSpeed } from './speed-override.js?v=62';

export const MARKING_MAX_SPEED = 150;
export function applyMarkingSpeed(info, marked) {
  const current = number(info?.effective?.workingSpeed);
  if (!marked) return info;
  const limited = current !== null && current > MARKING_MAX_SPEED ? retainWorkingSpeed(info, MARKING_MAX_SPEED) : info;
  if (limited === info || !limited.manualSpeed) return { ...limited, markingLimited: true };
  return { ...limited, markingLimited: true, stages: { ...limited.stages, source: 'rule' },
    sources: { ...limited.sources, workingSpeed: 'rule', ...Object.fromEntries(['extruder1', 'extruder2']
      .filter(key => limited.effective[key] != null).map(key => [key, 'forecast'])) } };
}
