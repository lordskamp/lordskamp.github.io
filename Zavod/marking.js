import { number } from './core.js?v=60';
import { retainWorkingSpeed } from './speed-override.js?v=60';

export const MARKING_MAX_SPEED = 150;
export function applyMarkingSpeed(info, marked) {
  const current = number(info?.effective?.workingSpeed);
  return marked && current !== null && current > MARKING_MAX_SPEED ? retainWorkingSpeed(info, MARKING_MAX_SPEED) : info;
}
