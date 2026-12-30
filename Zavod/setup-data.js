import { cardWarnings } from './technology.js?v=59';
import { CATALOG_OPTIONS, selectionFor, referenceCard, baseFor, practicalFor } from './catalog-base.js?v=68';
import { RECIPES } from './data.js?v=59';
import { SOURCE_ANNOTATIONS } from './reference-data.js?v=59';
import { forecastFor } from './forecast.js?v=68';
import { materialForecast, PVS_RUNS } from './material-forecast.js?v=68';
import { withColorLeads } from './color-lead.js?v=68';
import { materialOf, compatibleMaterial } from './materials.js?v=68';
import { number, firstSpeed, secondSpeed } from './core.js?v=61';
import { hasPv3Modes, modeFor, supportsSingleColorMode } from './pv3-modes.js?v=59';
import { threadSetup, threadDiameters } from './thread-settings.js?v=68';

export const VALUE_LABELS = { entered: 'Введено вручну', practical: 'Практичні', reference: 'Довідкові', forecast: 'Прогнозовані', manual: 'Орієнтовно · за твоєю швидкістю', rule: 'За налаштуванням' };
const metric = row => ({
  extruder1: number(row?.extruder1), extruder2: number(row?.extruder2), workingSpeed: number(row?.maxSpeed),
  dorn: number(row?.dorn), matrix: number(row?.matrix), sikoraWire: number(row?.sikoraWire), sikoraOuter: number(row?.sikoraOuter),
  colorLead1: number(row?.colorLead1), colorLead2: number(row?.colorLead2),
});
export function speedStages(workingSpeed, source) {
  const working = number(workingSpeed);
  return { first: firstSpeed(working), second: secondSpeed(working), working, source };
}

export function metricValues(info, key) {
  const nominal = key === 'sikoraWire' ? info.row.wireNom : key === 'sikoraOuter' ? info.row.outerNomText ?? info.row.outerNom : null;
  const reference = info.reference[key] ?? nominal ?? null;
  const referenceLabel = info.reference[key] == null && nominal != null ? 'Довідкові · номінальний діаметр' : VALUE_LABELS.reference;
  const source = info.sources[key] ?? 'reference';
  const mainLabel = source === 'reference' ? referenceLabel : source === 'rule' && key === 'matrix' ? 'Із завдання' : VALUE_LABELS[source];
  const main = { source, value: source === 'reference' ? reference : info.effective[key], label: mainLabel };
  if (info.card?.profile && (key === 'matrix' || key === 'dorn')) {
    const observed = info.practical[key];
    return [{ ...main, label: 'Довідкові · PDF с. ' + info.card.profile.page, confirmed: observed != null && observed === reference },
      ...(observed == null || observed === reference ? [] : [{ source: 'practical', value: observed, label: 'Запис для звірки', confirmed: false }])];
  }
  const forecastLabel = VALUE_LABELS.forecast;
  return [main,
    ...(source === 'reference' || reference == null ? [] : [{ source: 'reference', value: reference, label: referenceLabel }]),
    ...(source === 'forecast' && main.value === info.forecast[key] || info.forecast[key] == null ? [] : [{ source: 'forecast', value: info.forecast[key], label: forecastLabel }]),
  ].map((item, index) => ({ ...item, confirmed: index > 0 && info.practical[key] != null && item.value === info.practical[key] }));
}

export function setupFor(optionId, section, catalog, color = 'blue', options = {}) {
  const option = selectionFor(optionId, section), card = referenceCard(option), row = card.rows.find(row => row.section === Number(section));
  const base = baseFor(option.id, section);
  const material = materialOf(options.material);
  if (option.coreKind === 'thread') return withColorLeads(threadSetup({ option, card, row, base, catalog, color, material, finalDiameter: options.finalDiameter,
    stored: practicalFor(option.id, section, catalog, 'single', color, { material, finalDiameter: options.finalDiameter }) }));
  const ownRecords = [...(catalog?.recipes ?? []), ...(catalog?.calibrations ?? [])].filter(record => compatibleMaterial(record, material) && !record.deletedAt && !record.withdrawnAt && !record.retired && (!record.optionId || record.optionId === option.id)
    && (record.optionId === option.id || record.cableId === option.id || option.practicalCableId && record.cableId === option.practicalCableId));
  const measured = ownRecords.filter(record => record.origin === 'measurement' && ['single', 'dual'].includes(record.mode))
    .sort((a, b) => Number(b.section === Number(section)) - Number(a.section === Number(section)) || Number(Boolean(b.optionId)) - Number(Boolean(a.optionId))
      || String(b.updatedAt ?? b.createdAt ?? '').localeCompare(String(a.updatedAt ?? a.createdAt ?? '')) || Number(b.revision ?? 0) - Number(a.revision ?? 0))[0];
  const normalMode = option.mode !== 'unknown' ? option.mode : ownRecords.some(record => record.origin === 'measurement' && record.mode === 'single') ? 'single' : measured?.mode ?? base.mode;
  const selectedMode = options.allowColorOverride && ['single', 'dual'].includes(options.mode)
    ? options.mode : modeFor(option, color, ['single', 'dual'].includes(options.mode) ? options.mode : normalMode);
  // Scope the line sample to this selection. ПВС and ШВВП share a handwritten
  // base, but only ПВС has this measured pair. Dated admin records take priority.
  const sample = PVS_RUNS.find(r => r.optionId === option.id && r.section === Number(section) && r.mode === selectedMode && r.material === material && (!number(options.coreClass) || number(options.coreClass) === r.coreClass));
  if (sample) catalog = { ...catalog, calibrations: [...(catalog?.calibrations ?? []), sample] };
  const stored = practicalFor(option.id, section, catalog, selectedMode === 'unknown' ? undefined : selectedMode, color, { material });
  const practical = metric(stored);
  const annotations = SOURCE_ANNOTATIONS.filter(annotation => annotation[0] === card.source && annotation[2] === Number(section) && (annotation[1] === option.brand || annotation[1] === 'ПВС / ШВВП' && ['ПВС','ШВВП'].includes(option.brand)));
  const handwrittenAnnotation = annotations.find(annotation => annotation[3].startsWith('Шнек'));
  const reference = { extruder1: row.rpm1, extruder2: row.rpm2, workingSpeed: row.maxSpeed,
    dorn: row.dornText ?? row.dorn, matrix: row.matrixText ?? row.matrix, sikoraWire: null, sikoraOuter: row.sikoraPDF ?? null, colorLead1: null, colorLead2: null };
  // A source with an established extruder mode cannot supply operating values
  // for a different mode. PV3's source has separately confirmed single/dual rows.
  const sourceMode = option.referenceMode ?? option.mode;
  const referenceMode = hasPv3Modes(option) ? selectedMode : sourceMode !== 'unknown' ? sourceMode
    : handwrittenAnnotation || number(row.rpm2) > 0 ? 'dual' : base.cableId === option.id ? sourceMode : base.mode;
  if (['single', 'dual'].includes(selectedMode) && ['single', 'dual'].includes(referenceMode) && selectedMode !== referenceMode) {
    reference.extruder1 = null; reference.extruder2 = null; reference.workingSpeed = null;
  }
  const practicalSources = new Set(stored.fieldSources ? Object.values(stored.fieldSources).map(field => field.source)
    : Object.values(practical).some(value => value != null) ? [stored.source] : []);
  for (const annotation of annotations) {
    const key = annotation[3] === 'Дорн, мм' ? 'dorn' : annotation[3] === 'Діаметр жили, мм' ? 'sikoraWire' : null;
    if (key && practical[key] == null && typeof annotation[4] === 'number') { practical[key] = annotation[4]; practicalSources.add(annotation[0]); }
  }
  if (handwrittenAnnotation && selectedMode !== 'single') {
    const [first, second] = String(handwrittenAnnotation[4]).split('/').map(number);
    practical.extruder1 ??= first;
    practical.extruder2 ??= second;
    practicalSources.add(handwrittenAnnotation[0]);
  }
  const mode = selectedMode !== 'unknown' ? selectedMode : stored.origin === 'measurement' ? stored.mode : handwrittenAnnotation ? 'dual' : stored.mode !== 'unknown' ? stored.mode : option.mode ?? 'unknown';
  // A supported admin speed curve is the production setting. The printed
  // maximum remains a comparison value and must not multiply a learned RPM
  // curve to an unrelated speed between the measured sections.
  const learnedSpeedCurve = new Set(ownRecords.filter(record => record.origin === 'measurement' && !record.retired && !record.printerLimited
    && record.mode === mode && number(record.maxSpeed) > 0).map(record => Number(record.section))).size >= 2;
  const forecastRecords = [...RECIPES, ...(catalog?.recipes ?? []), ...(catalog?.calibrations ?? [])];
  const coreClass = number(options.coreClass) ?? row.conductorClass ?? card.conductorClass ?? null;
  const forecastOptions = { material, coreClass, optionId: option.id, mode: mode === 'unknown' ? undefined : mode,
    normalMode, color, workingSpeed: practical.workingSpeed ?? (learnedSpeedCurve ? null : reference.workingSpeed), matrix: number(card.profile ? reference.matrix : practical.matrix ?? reference.matrix),
    cableId: option.brand === '(H)05VV-F' && card.id === 'ysly-shared' ? 'ysly' : option.practicalCableId };
  let forecast = forecastFor(card, row, forecastRecords, forecastOptions);
  // An equally compatible measured donor curve is also a production speed
  // basis. Do not inflate its RPM back to a printed nominal maximum.
  if (!learnedSpeedCurve && practical.workingSpeed == null && (forecast.calibratedSpeedCurve || forecast.speedTrendSupported)) {
    // A printed maximum can limit an estimate, but never replaces an actual measurement.
    const limit = forecast.speedTrendSupported && number(reference.workingSpeed) > 0
      && forecast.workingSpeed > number(reference.workingSpeed) ? number(reference.workingSpeed) : null;
    forecast = forecastFor(card, row, forecastRecords, { ...forecastOptions, workingSpeed: limit });
    if (limit) {
      forecast.workingSpeed = limit;
      forecast.fieldMethods.workingSpeed += '-reference-cap';
      forecast.speed1 = firstSpeed(limit); forecast.speed2 = secondSpeed(limit);
    }
  }
  const calibratedOperatingCurve = learnedSpeedCurve || forecast.calibratedSpeedCurve || forecast.speedTrendSupported;
  const effective = {}, sources = {};
  const selectedSpeed = practical.workingSpeed ?? (calibratedOperatingCurve ? forecast.workingSpeed ?? reference.workingSpeed : reference.workingSpeed ?? forecast.workingSpeed);
  for (const key of Object.keys(reference)) {
    // Only tools are governed by the PDF. Preserve the original observations separately.
    if (card.profile && (key === 'dorn' || key === 'matrix')) {
      effective[key] = reference[key] ?? null;
      sources[key] = effective[key] == null ? null : 'reference';
      continue;
    }
    const predicted = key === 'workingSpeed' ? forecast.workingSpeed : forecast[key];
    // A catalogue's nominal outside diameter is a comparison dimension, not
    // the SIKORA setting above the selected matrix. Flat paired dimensions
    // remain their original reference text instead of a circular estimate.
    const nominal = key === 'sikoraWire' ? row.wireNom : key === 'sikoraOuter' ? row.outerNomText : null;
    const operating = ['extruder1', 'extruder2', 'workingSpeed'].includes(key);
    const rpm = key === 'extruder1' || key === 'extruder2';
    const basis = forecast.rpmSpeedBasis?.[key];
    const compatibleForecast = !rpm || (number(basis) > 0 && number(selectedSpeed) > 0 && number(basis) === number(selectedSpeed));
    const choices = rpm
      ? [['practical', practical[key]], ['forecast', compatibleForecast ? predicted : null], ['reference', reference.workingSpeed === selectedSpeed ? reference[key] : null]]
      : (key === 'sikoraOuter' && row.sikoraPDF != null) || (calibratedOperatingCurve && operating)
        ? [['practical', practical[key]], ['forecast', predicted], ['reference', reference[key] ?? nominal]]
        : [['practical', practical[key]], ['reference', reference[key] ?? nominal], ['forecast', predicted]];
    const chosen = choices.find(([,value]) => value !== null && value !== undefined && value !== '');
    sources[key] = chosen?.[0] ?? null; effective[key] = chosen?.[1] ?? null;
  }
  const rpmSpeedBasis = {};
  for (const key of ['extruder1', 'extruder2']) {
    if (effective[key] == null) continue;
    const field = stored.fieldSources?.[key];
    rpmSpeedBasis[key] = sources[key] === 'forecast' ? forecast.rpmSpeedBasis?.[key] ?? null
      : sources[key] === 'reference' ? reference.workingSpeed
        : field ? field.speed : stored.origin === 'measurement' ? null : practical.workingSpeed;
  }
  const rpmConflict = Object.values(rpmSpeedBasis).some(speed => !speed || speed !== selectedSpeed)
    ? 'Швидкість запису обертів відсутня або відрізняється. Перерахунок заблоковано.' : undefined;
  const info = { transitionRows:options.standalone ? options.observations : undefined, material, coreClass, rpmConflict, rpmSpeedBasis, annotations, option, card, row, base, stored, practical, practicalSources: [...practicalSources].filter(Boolean), reference, forecast, effective, sources,
    mode: mode === 'unknown' ? forecast.mode ?? 'unknown' : mode, normalMode, color,
    stages: speedStages(effective.workingSpeed, sources.workingSpeed) };
  const projected = materialForecast(info, [...(catalog?.recipes ?? []), ...(catalog?.calibrations ?? []), ...PVS_RUNS, ...(options.observations ?? [])]);
  const result = withColorLeads(projected);
  if (projected.materialNote) {
    for (const lead of result.colorLeads ?? []) {
      const key = 'colorLead' + lead.extruder;
      result.forecast[key] = lead.value;
      result.forecast.fieldMethods[key] = lead.method;
      result.forecast.fieldConfidence[key] = lead.confidence;
    }
  }
  return { ...result, warnings: cardWarnings(result) };
}

export function tableSetups(catalog, selected = '') {
  return CATALOG_OPTIONS.filter(option => !selected || option.id === selected).flatMap(option => {
    if (option.coreKind === 'thread') return threadDiameters(catalog).map(finalDiameter => setupFor(option.id, option.sections[0], catalog, 'white', { finalDiameter }));
    return option.sections.flatMap(section => {
    const standard = setupFor(option.id, section, catalog, supportsSingleColorMode(option) ? 'brown' : 'blue');
    const modes = new Set([standard.mode]);
    if (supportsSingleColorMode(option) || hasPv3Modes(option) || standard.mode === 'single') modes.add('dual');
    for (const record of [...(catalog?.recipes ?? []), ...(catalog?.calibrations ?? [])]) {
      if (record.origin === 'measurement' && !record.deletedAt && record.section === section && ['single', 'dual'].includes(record.mode)
          && (record.optionId === option.id || !record.optionId && (record.cableId === option.id || record.cableId === option.practicalCableId))) modes.add(record.mode);
    }
    if (modes.size > 1) modes.delete('unknown');
    return [...modes].map(mode => mode === standard.mode ? standard : setupFor(option.id, section, catalog,
      mode === 'single' ? 'brown' : supportsSingleColorMode(option) ? 'blue' : 'black', {mode}));
    });
  });
}
