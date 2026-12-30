import { number, positive, colorName } from './core.js?v=61';
import { materialOf } from './materials.js?v=67';

// First trace of new pigment at the bypass, not the time to purge the head.
// 136 s supersedes the original 135 s observation (one observation, not two).
export const BYPASS_TRIALS = Object.freeze([
  { extruder: 1, material: 'Padana', rpm: 50, seconds: 250 },
  { extruder: 1, material: 'Docento', rpm: 67, seconds: 136 },
  { extruder: 1, material: 'Docento', rpm: 70, seconds: 140 },
  { extruder: 2, material: null, rpm: 100, seconds: 510 },
  { extruder: 2, material: null, rpm: 140, seconds: 370 },
].map(Object.freeze));

export const COLOR_LEAD1_RUN = Object.freeze({ extruder: 1, material: null, basis: 'stop', lead: 700, speed: 320, rpm: 67, rpmMin: 66, rpmMax: 68 });
export const COLOR_LEAD2_RUN = Object.freeze({ extruder: 2, material: null, basis: 'stop', lead: 2300, speed: 510, rpm: 105 });
// Actual SIKORA setpoint, not a measurement of the cooled diameter.
export const PVS_DOCENTO_RUN = Object.freeze({
  extruder: 2, optionId: 'pvs-380--pvs', section: 1.5, mode: 'dual', material: 'Docento',
  speed: 300, rpm1: 63, rpm: 100, sikoraOuter: 2.87, lead: 2200, basis: 'stop',
});

export function secondLineRun({ optionId, section, material, mode = 'dual' }) {
  const run = PVS_DOCENTO_RUN;
  return optionId === run.optionId && positive(section) === run.section && material === run.material && mode === run.mode
    ? run : COLOR_LEAD2_RUN;
}

// Directional checks only. No known conversion to a stop-relative counter.
export const DECEMBER_NOTES = Object.freeze([
  { wire: 1.60, outer: 3.35, speed: 200, rpm1: 60, rpm2: 100, from: 'yellow-green', to: 'blue',
    basis: 'end', action1: 'zero', action2: 'zero', lead1: 750, lead2: 1500, whiteGreenApprox: 100,
    observed: 'bath', bathPosition: null, stopAt: null, material: null, secondResult: 'ideal' },
  { wire: 1.65, outer: 2.85, rpm1: 76.5, rpm2: 112, lead2: 1600, secondResult: 'too-late',
    basis: null, speed: null, material: null },
].map(Object.freeze));

export function bypassTurns(extruder, material) {
  const samples = BYPASS_TRIALS.filter(row => row.extruder === extruder && (extruder === 2 || row.material === material));
  return samples.length ? samples.reduce((sum, row) => sum + row.rpm * row.seconds / 60, 0) / samples.length : null;
}

const sameDiameter = (a, b) => !positive(a) || !positive(b) || positive(a) === positive(b);
const nonnegative = value => Number.isSafeInteger(number(value)) && number(value) >= 0;
// Legacy stored values used stop for E1 and end for E2. New rows carry their origin.
export const leadBasis = (extruder, basis) => ['end', 'stop'].includes(basis) ? basis : extruder === 1 ? 'stop' : 'end';

function lineEstimate(extruder, input = {}) {
  const { speed, rpm, material, practicalLead, basis, noDye, optionId, section } = input;
  const v = positive(speed), n = positive(rpm);
  const empty = { extruder, optionId, section, sikoraOuter: input.sikoraOuter, value: null, method: null, confidence: null, source: null, basis: 'stop', speed: v, rpm: n, material: materialOf(material) };
  if (noDye) return empty;
  if (nonnegative(practicalLead)) return { ...empty, value: number(practicalLead), method: 'measured-value',
    basis: leadBasis(extruder, basis), confidence: 'high', source: 'practical' };
  if (!v || !n) return empty;

  const run = extruder === 1 ? COLOR_LEAD1_RUN : secondLineRun(input);
  const ratio = v / n, anchorRatio = run.speed / run.rpm;
  const lineTurns = run.lead * run.rpm / run.speed;
  const bypass = bypassTurns(extruder, material);
  let turns = lineTurns, method = 'first-line-trial', weight = null;
  if (extruder === 1 && bypass !== null) {
    // No stop calibration with a known compound yet. Do not label the 700 m
    // trial Docento, or transfer a Docento correction to Padana.
    turns = bypass;
    method = 'material-bypass';
  } else if (extruder === 2) {
    // Local correction in turns, strongest at the observed metres per turn.
    // Its taper is a low-confidence assumption, not a universal transfer factor.
    weight = Math.min(ratio / anchorRatio, anchorRatio / ratio);
    turns = bypass - weight * (bypass - lineTurns);
    method = run === PVS_DOCENTO_RUN ? 'second-pvs-docento' : 'second-local-trial';
  }
  // Shorter lead = later switch. Round the transit count, never the RPM
  // denominator. Actual distances remain exact at their measured pairs.
  const exact = materialOf(material) === run.material && v === run.speed && n === run.rpm && sameDiameter(run.sikoraOuter, input.sikoraOuter);
  const rawTurns = turns;
  if (!exact) turns = Math.floor(rawTurns);
  const value = exact ? run.lead : Math.floor(turns * v / n);
  if (!Number.isSafeInteger(value) || value <= 0) return empty;
  return { ...empty, value, method, confidence: exact ? 'high' : 'low', source: exact ? 'practical' : 'forecast',
    turns, rawTurns, bypassTurns: bypass, lineTurns, weight, minutes: turns / n };
}

export const estimateColorLead1 = input => lineEstimate(1, input);

// Validate each screw separately. A conflict on #2 cannot make a sound #1
// pair disappear or let an unrelated speed stand in for a missing one.
export function colorLeadFor(info, extruder, run = null) {
  const key = 'colorLead' + extruder, screw = 'extruder' + extruder;
  const speed = positive(run ? run.speed : info.effective?.workingSpeed);
  const mismatch = Object.hasOwn(info.rpmSpeedBasis ?? {}, screw)
    && positive(info.rpmSpeedBasis[screw]) !== speed;
  const rpm = positive(run ? run['rpm' + extruder] ?? (extruder === 1 ? run.rpm : null) : mismatch ? null : info.effective?.[screw]);
  const material = materialOf(info.material);
  const meta = info.stored?.fieldSources?.[key];
  const original = meta ?? info.stored;
  const sikoraOuter = run?.sikoraOuter ?? info.effective?.sikoraOuter;
  const samePair = sameDiameter(sikoraOuter, original?.sikoraOuter) && (!positive(original?.speed ?? original?.maxSpeed) || positive(original.speed ?? original.maxSpeed) === speed)
    && (!positive(original?.rpm ?? original?.[screw]) || positive(original.rpm ?? original[screw]) === rpm);
  const sameMaterial = materialOf(original?.material) === material;
  const sameMode = !original?.mode || original.mode === info.mode;
  const direct = !run && speed && rpm && info.stored?.leadRecords?.find(row =>
    sameDiameter(sikoraOuter, row.sikoraOuter) && positive(row.speed) === speed && positive(row[screw]) === rpm && nonnegative(row[key]));
  const practicalLead = direct ? direct[key] : !run && samePair && sameMaterial && sameMode
    ? [info.practical?.[key], info.stored?.[key]].find(nonnegative) : null;
  const noDye = info.noDye || info.option?.coreKind === 'thread' || (extruder === 2 && info.mode !== 'dual');
  const basis = direct ? direct['leadBasis' + extruder] : meta ? meta.basis : info.stored?.['leadBasis' + extruder];
  const estimate = lineEstimate(extruder, { speed, rpm, practicalLead, material, noDye, basis, sikoraOuter,
    optionId: info.option?.id, section: info.row?.section });
  if (!run && !noDye && extruder === 2 && estimate.value == null) {
    const guide = estimateColorLead2({ conductorClass: info.coreClass, section: info.row?.section, mode: info.mode });
    if (guide.value !== null) return { ...estimate, ...guide, manual: false };
  }
  return { ...estimate, manual: Boolean(run) };
}

// Only a known, matching transition without scrap can refine the local plan.
export function journalLead(rows, lead, info, drum, next) {
  if (lead.source === 'practical' || !next || !lead.material || !lead.rpm || !lead.speed || info.noDye) return lead;
  const i = lead.extruder;
  if (i === 2 && info.mode !== 'dual') return lead;
  const observation = rows.findLast(r => r?.optionId === info.option?.id && r.section === drum.section
    && r.mode === info.mode && r.coreClass === info.coreClass && r.material === lead.material
    && sameDiameter(r.sikoraOuter, lead.sikoraOuter) && r.speed === lead.speed && r['rpm' + i] === lead.rpm
    && r.from === colorName(drum.color) && r.to === colorName(next.color)
    && ['zero','switch'].includes(r['action' + i]) && ['stop','end'].includes(r.basis)
    && r.scrap === 0 && nonnegative(r['lead' + i]));
  return observation ? lineEstimate(i, { ...lead, practicalLead: observation['lead' + i], basis: observation.basis }) : lead;
}

export const firstColorLead = (info, run) => colorLeadFor(info, 1, run);

export function withColorLeads(info) {
  if (info.noDye || info.option?.coreKind === 'thread') return info;
  const effective = { ...info.effective }, sources = { ...info.sources };
  const colorLeads = [1, 2].map(extruder => colorLeadFor(info, extruder));
  for (const lead of colorLeads) {
    const key = 'colorLead' + lead.extruder;
    effective[key] = lead.value;
    sources[key] = lead.source;
  }
  return { ...info, effective, sources, colorLeads };
}

// Operator's approximate advance for EXTRUDER 2, confirmed 19.10.2026.
// No screw RPM or line speeds were supplied for these anchors: do not turn
// them into invented residence-time calibrations or apply them to extruder 1.
export const COLOR_LEAD2_ANCHORS = Object.freeze([
  ...[[1, 1900], [1.5, 1600], [2.5, 1200]].map(([section, lead]) => Object.freeze({ conductorClass: 5, section, lead })),
  ...[[1.5, 1900], [2.5, 1600]].map(([section, lead]) => Object.freeze({ conductorClass: 1, section, lead })),
]);

const empty = reason => ({ value: null, extruder: 2, method: null, source: null, confidence: null, approximate: true, anchors: [], reason });

/** Approximate class/section rule; an exact practical value always wins. */
export function estimateColorLead2({ optionId, sikoraOuter, conductorClass, section, mode = 'dual', coreKind = 'metal', noDye = false, practicalLead = null, speed, rpm, material, basis } = {}) {
  if (coreKind === 'thread' || noDye || mode !== 'dual') return empty('Другий екструдер не подає барвник у цьому режимі.');
  if (nonnegative(practicalLead) || positive(speed) && positive(rpm)) {
    const lead = lineEstimate(2, { optionId, section, sikoraOuter, practicalLead, speed, rpm, material, basis });
    return { ...lead, approximate: lead.source !== 'practical', anchors: [], reason: null };
  }
  const target = positive(section), grade = number(conductorClass);
  const anchors = COLOR_LEAD2_ANCHORS.filter(anchor => anchor.conductorClass === grade);
  if (target === null || !anchors.length) return empty('Немає приблизного орієнтира зміни барвника для цього класу жили.');
  const anchor = anchors.find(row => row.section === target);
  if (anchor) return { value: anchor.lead, extruder: 2, method: 'operator-anchor', source: 'forecast', confidence: 'low',
    approximate: true, anchors: [anchor], reason: 'Приблизний орієнтир оператора, перевір за кольором у ванні.' };
  const low = [...anchors].reverse().find(row => row.section < target), high = anchors.find(row => row.section > target);
  if (!low || !high) return { ...empty('Переріз поза діапазоном приблизних орієнтирів. Потрібен замір випередження для цього режиму.'), anchors };
  // Section is the equivalent conductor area. Interpolation is only an
  // empirical hint between the supplied anchors, not a polymer-flow model.
  const weight = (target - low.section) / (high.section - low.section);
  return { value: Math.floor(low.lead + (high.lead - low.lead) * weight), extruder: 2, method: 'operator-interpolation',
    source: 'forecast', confidence: 'low', approximate: true, anchors: [low, high],
    reason: 'Приблизно між орієнтирами оператора; фактичний перехід перевір за кольором у ванні.' };
}

/**
 * Rough residence scaling for an ACTUAL lead/RPM/speed measurement.
 * If hold-up and output per turn are unchanged, time ∝ 1/RPM and metres ∝
 * V/RPM. Pigment, viscosity, temperature and stagnant flow can break this
 * approximation; neither source anchors nor unknown RPM are fabricated here.
 * Manufacturer's discussion of colour/purge dependence:
 * https://davis-standard.com/custom_blog/essential-feedscrew-and-barrel-maintenance-iii-purging-part-1-of-3/
 */
export function scaleColorLead({ lead, baseSpeed, baseRpm, speed, rpm, sameMaterial = false, sameExtruder = false } = {}) {
  const original = number(lead), v0 = positive(baseSpeed), n0 = positive(baseRpm), v = positive(speed), n = positive(rpm);
  if (sameMaterial !== true || sameExtruder !== true) return { value: null, method: null, confidence: null,
    approximate: true, reason: 'Перерахунок потребує того самого матеріалу й екструдера.' };
  if (original === null || original < 0 || [v0, n0, v, n].some(value => value === null)) return { value: null, method: null,
    confidence: null, approximate: true, reason: 'Потрібні фактичне випередження, оберти та швидкості початкового й нового режимів.' };
  const value = v === v0 && n === n0 ? original : Math.floor(original * n0 / v0) * v / n;
  if (!Number.isFinite(value)) return { value: null, method: null, confidence: null, approximate: true, reason: 'Перевір оберти та швидкості.' };
  return { value: Math.floor(value), method: 'residence-speed-rpm', confidence: 'low', approximate: true,
    reason: 'Приблизний перерахунок за відношенням швидкості лінії до обертів. Перевір фактичний вихід кольору.' };
}
