import { compatibleMaterial, materialOf } from './materials.js?v=68';
import { CATALOG_OPTIONS } from './catalog-options.js?v=59';
import { RECIPES } from './data.js?v=59';
import { ALL_CARDS } from './reference-data.js?v=59';
import { hasPv3Modes, pv3Recipe, modeFor } from './pv3-modes.js?v=59';
import { positive } from './core.js?v=61';

export { CATALOG_OPTIONS };
export const CATALOG_CABLES = CATALOG_OPTIONS;
const canonical = { vvg: 'ВВГ', 'vvgng-p': 'ВВГнг-П', pv1: 'ПВ1', pv3: 'ПВ3', ysly: 'YSLY', 'h05vv-f': 'H05VV-F', 'pvs-shvvp': 'ПВС' };
export const optionFor = id => CATALOG_OPTIONS.find(option => option.id === id) ?? CATALOG_OPTIONS.find(option => option.practicalCableId === id && option.brand === canonical[id]) ?? CATALOG_OPTIONS.find(option => option.practicalCableId === id);
// Legacy orders can contain a bare name. Never remap a specific card or measurement ID.
export function selectionFor(id, section) {
  if (typeof id === 'string' && id.toLowerCase() === 'h05vv-f') {
    const en = optionFor('h05-en--h05vv-f');
    return en.sections.includes(Number(section)) ? en : optionFor('ysly-shared--h05vv-f');
  }
  return optionFor(id);
}
export const referenceCard = option => ALL_CARDS.find(card => card.id === option?.cardId);

export function baseFor(optionId, section) {
  const option = optionFor(optionId);
  if (!option || !option.sections.includes(Number(section))) return null;
  const old = RECIPES.find(row => row.cableId === option.practicalCableId && row.section === Number(section));
  // DRAW_6 names H05VV-F specifically; it is not a measurement of (H)05VV-F.
  if (old && !(option.brand === '(H)05VV-F' && old.source === 'DRAW_6.JPG')) return old;
  return {
    id: `${option.id}-${String(section).replace('.', '-')}`, cableId: option.id, section: Number(section),
    dorn: null, matrix: null, sikoraWire: null, sikoraOuter: null,
    extruder1: null, extruder2: null, maxSpeed: null, colorLead1: null, colorLead2: null,
    mode: option.mode ?? 'unknown', source: referenceCard(option).source,
    notes: [], uncertain: [],
  };
}

// Preserve the identifiers of existing measurements and add new reference-based bases.
export const CATALOG_BASES = [...new Map([
  ...RECIPES,
  ...CATALOG_OPTIONS.flatMap(option => option.sections.map(section => baseFor(option.id, section))),
].map(base => [base.id, base])).values()];

export function recipeIdFor(baseId, color = 'all', optionId, mode, finalDiameter) {
  const id = `${optionId ? `${optionId}::` : ''}${baseId}${mode ? `~${mode}` : color === 'all' ? '' : `~${color}`}`;
  const option = optionFor(optionId ?? CATALOG_BASES.find(base => base.id === baseId)?.cableId);
  const diameter = positive(finalDiameter);
  return option?.coreKind === 'thread' && diameter !== null ? `${id}~d${String(diameter).replace('.', '-')}` : id;
}

// Kept as the shared form/API helper: measurements belong to an extruder mode,
// while the selected colour only determines which mode the operator needs.
export const measurementColor = () => 'all';

export function practicalFor(optionId, section, catalog, mode, color = 'blue', options = {}) {
  const option = optionFor(optionId);
  const base = baseFor(optionId, section);
  if (!base) return null;
  const finalDiameter = positive(options.finalDiameter);
  // The internal thread section is only a catalog slot. Untagged legacy
  // records and other final diameters cannot supply this size's settings.
  const applied = [...(catalog?.recipes ?? []), ...(catalog?.calibrations ?? [])].filter(row => !row.deletedAt && !row.withdrawnAt && !row.retired
    && (option.coreKind !== 'thread' || finalDiameter !== null && positive(row.finalDiameter) === finalDiameter));
  const rows = applied.filter(row => (row.baseId || row.id) === base.id && (!row.optionId || row.optionId === option.id));
  const byLatest = (a, b) => Number(Boolean(b.optionId)) - Number(Boolean(a.optionId)) || String(b.updatedAt ?? b.createdAt ?? '').localeCompare(String(a.updatedAt ?? a.createdAt ?? '')) || Number(b.revision ?? 0) - Number(a.revision ?? 0);
  const latestMode = applied.filter(row => compatibleMaterial(row, options.material) && row.origin === 'measurement' && !row.deletedAt && ['single', 'dual'].includes(row.mode)
    && (row.optionId === option.id || !row.optionId && (row.cableId === option.id || row.cableId === option.practicalCableId)))
    .sort((a, b) => Number(b.section === Number(section)) - Number(a.section === Number(section)) || byLatest(a, b))[0];
  const normalMode = option.mode !== 'unknown' ? option.mode : applied.some(row => compatibleMaterial(row, options.material) && row.origin === 'measurement' && !row.deletedAt && row.mode === 'single'
    && (row.optionId === option.id || !row.optionId && (row.cableId === option.id || row.cableId === option.practicalCableId))) ? 'single' : latestMode?.mode ?? base.mode;
  const desiredMode = option.coreKind === 'thread' ? 'single' : mode ?? modeFor(option, color, normalMode);
  const candidates = rows.filter(row => compatibleMaterial(row, options.material) && row.origin === 'measurement' && (!['single', 'dual'].includes(desiredMode) || row.mode === desiredMode));
  const geometryRows = rows.filter(row => row.origin === 'measurement' && (row.mode === desiredMode || row.mode === 'unknown')).sort(byLatest);
  const material = materialOf(options.material);
  const latest = candidates.sort((a,b) => Number(materialOf(b.material) === material) - Number(materialOf(a.material) === material) || byLatest(a,b))[0]
    ?? geometryRows.find(r => compatibleMaterial(r, material));
  let original = rows.find(row => row.origin !== 'measurement' && row.color === 'all') ?? { ...base, baseId: base.id, color: 'all', origin: 'handwritten', revision: 0,
    ...(option.coreKind === 'thread' && finalDiameter !== null ? { finalDiameter } : {}) };
  const selectedMode = desiredMode ?? modeFor(option, color, original.mode === 'unknown' ? option.mode : original.mode);
  if (hasPv3Modes(option) && selectedMode) original = { ...pv3Recipe(original, selectedMode), color: 'all' };
  else if (['single', 'dual'].includes(selectedMode) && selectedMode !== original.mode) {
    original = { ...original, mode: selectedMode, extruder1: null, extruder2: null, maxSpeed: null, colorLead1: null, colorLead2: null };
  }
  if (latest) {
    const merged = { ...latest, uncertain: [...new Set([...(original.uncertain ?? []), ...(latest.uncertain ?? [])])], mode: ['single', 'dual'].includes(desiredMode) ? desiredMode : latest.mode, color: 'all', fieldSources: {} };
    // A different run may have been applied more recently. Retain the exact
    // operating pairs for speed changes and look up each screw independently.
    merged.leadRecords = candidates.filter(r => r.mode === merged.mode && materialOf(r.material) === material &&
      (r.colorLead1 != null || r.colorLead2 != null)).map(r => ({
      speed: r.maxSpeed, sikoraOuter: r.sikoraOuter, extruder1: r.extruder1, extruder2: r.extruder2,
      colorLead1: r.colorLead1, colorLead2: r.colorLead2, leadBasis1: r.leadBasis1, leadBasis2: r.leadBasis2,
    }));
    const measuredSpeed = candidates.find(r => r.mode === merged.mode && positive(r.maxSpeed));
    if (measuredSpeed) merged.printerLimited = measuredSpeed.printerLimited === true;
    for (const key of ['extruder1', 'extruder2', 'maxSpeed', 'dorn', 'matrix', 'sikoraWire', 'sikoraOuter', 'colorLead1', 'colorLead2']) {
      const geometry = ['dorn', 'matrix', 'sikoraWire', 'sikoraOuter'].includes(key);
      const source = (geometry ? geometryRows : candidates).find(row => (row.mode === merged.mode || geometry && row.mode === 'unknown')
        && (option.coreKind !== 'thread' || geometry || ['single', 'dual'].includes(merged.mode))
        && typeof row[key] === 'number' && Number.isFinite(row[key]) && (key.startsWith('colorLead') ? row[key] >= 0 : row[key] > 0));
      const handwritten = original.mode === merged.mode || geometry ? original[key] : null;
      // Never pair a handwritten RPM with a different measured line speed.
      const compatible = !key.startsWith('extruder') || !measuredSpeed || measuredSpeed.maxSpeed === original.maxSpeed;
      merged[key] = source?.[key] ?? (compatible ? handwritten ?? null : null);
      if (key.startsWith('colorLead')) {
        const basisKey = 'leadBasis' + key.at(-1);
        if (source?.[basisKey]) merged[basisKey] = source[basisKey];
        else delete merged[basisKey];
      }
      if (source) {
        const matched = key.startsWith('extruder') && source[key] === original[key] && original.mode === merged.mode;
        merged.fieldSources[key] = { origin: 'measurement', measurementId: source.measurementId ?? source.id,
          ...(key.startsWith('colorLead') ? { material: materialOf(source.material), basis: source['leadBasis' + key.at(-1)],
            sikoraOuter: source.sikoraOuter, rpm: positive(source['extruder' + key.at(-1)]), mode: source.mode } : {}),
          source: source.source, updatedAt: source.updatedAt, speed: positive(source.maxSpeed) ?? (matched ? positive(original.maxSpeed) : null) };
      } else if (merged[key] != null) {
        merged.fieldSources[key] = { origin: 'handwritten', source: original.source, speed: positive(original.maxSpeed),
          ...(key.startsWith('colorLead') ? { rpm: positive(original['extruder' + key.at(-1)]), material: null } : {}) };
      }
    }
    return merged;
  }
  return original;
}
