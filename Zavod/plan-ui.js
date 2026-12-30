import { localTransitions, openControl } from './technology-ui.js?v=68';
import { calculateProduction, coilLength, isCoilingBrand } from './coiling.js?v=61';
import { colorLeadFor, estimateColorLead2, journalLead } from './color-lead.js?v=68';
import { changeButton, editColorRun } from './color-change-ui.js?v=68';
import { docentoAdvice, materialOf, materialOptions } from './materials.js?v=68';
import { applyMarkingSpeed } from './marking.js?v=68';
import { VALUE_LABELS } from './setup-data.js?v=68';
import { normalizeDyeSlots, planDyeSlots, EMPTY_DYE } from './dye-slots.js?v=68';
import { COLORS, DEFAULT_RULES, colorName, dyePlan, fmt, number, planDrum, splitterFor } from './core.js?v=61';
import { MAX_DRUMS, parseJobLengths, scheduleJobs, recommendOrder, moveDrum, planSummary, drumStatus, setDrumStatus, productionSummary, journalNumbers, lastJournalNumber, nextDrumStatus } from './planner.js?v=68';
import { CATALOG_CABLES, optionFor, selectionFor } from './catalog-base.js?v=68';
import { shiftSettings, coreClass, conductorRequirements, estimateShift, requiredTools } from './plan-resources.js?v=68';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const palette = ['yellow-green', 'blue', 'brown', 'black', 'gray', 'white', 'red', 'green', 'yellow'];
const copy = value => JSON.parse(JSON.stringify(value));
const savedId = value => typeof value === 'string' && value.trim() && value.length <= 300 ? value : crypto.randomUUID();
const cableLabel = id => optionFor(id)?.label ?? id;
const isThread = id => optionFor(id)?.coreKind === 'thread';
const diameterLabel = value => number(value) > 0 ? ` Ø${fmt(number(value), 3)} мм` : '';
const savedDiameter = value => typeof value === 'number' || value === null ? value : String(value ?? '').slice(0, 12);
const streamLabel = drum => isThread(drum.cableId) ? 'Без барвника' : colorName(drum.color) + (drum.coreNumber ? ' №' + drum.coreNumber : '');
const productLabel = (id, section) => `${cableLabel(id)}${isThread(id) ? '' : ` ${fmt(section)} мм²`}`;
const requestedMode = drum => isThread(drum.cableId) ? 'single' : ['black', 'yellow-green'].includes(drum.color) ? 'dual' : drum.idealColor === true ? 'single' : ['single', 'dual'].includes(drum.mode) ? drum.mode : undefined;
const modePicker = drum => !isThread(drum.cableId) && !drum.idealColor && !['black', 'yellow-green'].includes(drum.color);
const preference = (state, cableId) => ({
  ...(!isThread(cableId) && ['single', 'dual'].includes(state.modePreferences?.[cableId]) ? { mode: state.modePreferences[cableId] } : {}),
  ...(materialOf(state.material) ? { material: state.material } : {}),
});
const options = selected => CATALOG_CABLES.map(c => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.label)}</option>`).join('');
const sections = (id, selected) => (optionFor(id)?.sections ?? []).map(s => `<option value="${s}" ${Number(selected) === s ? 'selected' : ''}>${isThread(id) ? 'Нитка' : fmt(s)}</option>`).join('');
const colorOptions = selected => COLORS.map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${c.label}</option>`).join('');
const swatch = color => `<span class="color-dot" data-color="${esc(color)}" style="--swatch:${COLORS.find(c => c.id === color)?.hex ?? '#aaa'}" aria-hidden="true"></span>`;
const classOptions = selected => `<option value="">Обери клас</option>${[1, 2, 3, 4, 5, 6].map(value => `<option value="${value}" ${coreClass(selected) === value ? 'selected' : ''}>${value}</option>`).join('')}`;
const classLabel = item => coreClass(item.coreClass) ? ` · ${coreClass(item.coreClass)} клас` : '';
const combinedMarks = drum => [drum.breakdowns, drum.joints].map(value => String(value ?? '').trim()).filter(Boolean).join('; ').slice(0, 4002);
const timeLabel = minutes => `${Math.floor(Math.ceil(minutes) / 60)} год ${Math.ceil(minutes) % 60} хв`;
const pluralRules = new Intl.PluralRules('uk-UA');
const countWord = (count, one, few, many) => ({ one, few, many, other: many })[pluralRules.select(count)];
const shiftLabels = { lunch: 'Обід', alarms: 'Повітряні тривоги', breaks: 'Перекури й перерви', startup: 'Запуск зміни', drum: 'Заміна барабана', tooling: 'Зміна інструмента / режиму', conductor: 'Зміна марки, перерізу чи класу', color: 'Зміна / стравлення кольору' };

export function restartTarget(input) {
  const raw = String(input ?? '').trim();
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(value) && value >= 0 && Number.isSafeInteger(value + 170) ? value + 170 : null;
}

export function newJob(cableId, section, extra = {}) {
  const { mode, coreClass: savedClass, ...fields } = extra;
  const colors = Array.isArray(fields.colors) ? [...fields.colors] : palette.slice(0, 3);
  return { id: crypto.randomUUID(), cableId, section, lengthsText: '', urgent: false, batchSize: 3, ...fields,
    colors, cores: colors.length,
    ...(!isThread(cableId) && coreClass(savedClass) ? { coreClass: coreClass(savedClass) } : {}),
    ...(!isThread(cableId) && ['single', 'dual'].includes(mode) ? { mode } : {}),
    ...(isThread(cableId) ? { finalDiameter: extra.finalDiameter ?? '', cores: 1, colors: ['white'], urgent: false } : {}) };
}

export function duplicateJob(previous) {
  return newJob(previous.cableId, previous.section, { ...copy(previous), id: crypto.randomUUID() });
}

/** Follow the main selection only while the initial task has not been edited. */
export function syncPlannerSelection(state) {
  const job = state.jobs?.[0], cable = optionFor(state.cableId);
  if (!cable || state.jobs.length !== 1 || state.planJobs?.length || state.planDirty || state.manualOrder || !job ||
      String(job.lengthsText ?? '').trim() || coreClass(job.coreClass) || Number(job.cores) !== (isThread(job.cableId) ? 1 : 3) || job.urgent || Number(job.batchSize) !== 3 ||
      JSON.stringify(job.colors) !== JSON.stringify(isThread(job.cableId) ? ['white'] : palette.slice(0, 3))) return false;
  const section = cable.sections.includes(Number(state.section)) ? Number(state.section) : cable.sections[0];
  const finalDiameter = String(state.finalDiameter ?? '').slice(0, 12);
  const mode = preference(state, cable.id).mode;
  if (job.cableId === cable.id && Number(job.section) === section && job.mode === mode && materialOf(job.material) === materialOf(state.material) && (!isThread(cable.id) || String(job.finalDiameter ?? '') === finalDiameter)) return false;
  job.cableId = cable.id; job.section = section;
  if (materialOf(state.material)) job.material = state.material; else delete job.material;
  if (mode) job.mode = mode; else delete job.mode;
  job.cores = isThread(cable.id) ? 1 : 3; job.colors = isThread(cable.id) ? ['white'] : palette.slice(0, 3);
  if (isThread(cable.id)) job.finalDiameter = finalDiameter;
  return true;
}

/** Keep the old locally saved queue, labels and faults when adding task planning. */
export function restorePlanner(saved, state) {
  state.dyeSlots = normalizeDyeSlots(saved?.dyeSlots);
  state.journalLast = String(saved?.journalLast ?? '').slice(0, 15);
  state.shiftSettings = shiftSettings(saved?.shiftSettings);
  state.coreStock = Object.fromEntries(Object.entries(saved?.coreStock ?? {}).filter(([key, entry]) => /^\d+(?:\.\d+)?:[1-6?]$/u.test(key) && entry && typeof entry === 'object')
    .slice(0, 200).map(([key, entry]) => [key, { ...(entry.fullLengthKm === undefined ? {} : { fullLengthKm: String(entry.fullLengthKm).slice(0, 20) }), piecesText: String(entry.piecesText ?? '').slice(0, 2000) }]));
  const restoreJobs = rows => (Array.isArray(rows) ? rows : []).slice(0, MAX_DRUMS).filter(j => j && selectionFor(j.cableId, j.section)).map(j => {
    const cable = selectionFor(j.cableId, j.section);
    return newJob(cable.id, cable.sections.includes(Number(j.section)) ? Number(j.section) : cable.sections[0], {
      id: savedId(j.id), ...(materialOf(j.material) ? { material: j.material } : {}),
      cores: j.cores ?? 3, colors: Array.isArray(j.colors) ? j.colors.filter(c => COLORS.some(row => row.id === c)) : [],
      ...(coreClass(j.coreClass) ? { coreClass: coreClass(j.coreClass) } : {}),
      ...(j.coiling === true ? { coiling: true } : {}), ...(j.idealColor === true ? { idealColor: true } : {}), ...(j.marking === true ? { marking: true } : {}), lengthsText: String(j.lengthsText ?? '').slice(0, 2000).replaceAll('*', '×'), urgent: j.urgent === true, batchSize: j.batchSize ?? 3,
      ...(['single', 'dual'].includes(j.mode) ? { mode: j.mode } : {}),
      ...(isThread(cable.id) ? { finalDiameter: savedDiameter(j.finalDiameter) } : {})
    });
  });
  state.jobs = restoreJobs(saved?.jobs);
  if (!state.jobs.length) state.jobs = [newJob(state.cableId, state.section, { ...preference(state, state.cableId), ...(isThread(state.cableId) ? { finalDiameter: String(state.finalDiameter ?? '') } : {}) })];
  state.planJobs = restoreJobs(saved?.planJobs);
  state.planDirty = saved?.planDirty === true;
  state.manualOrder = saved?.manualOrder === true;
  const validDrums = rows => {
    let active = false;
    return (Array.isArray(rows) ? rows : []).filter(d => d && COLORS.some(c => c.id === d.color)).slice(0, MAX_DRUMS).map((d, i) => {
    const cable = selectionFor(d.cableId, d.section) ?? optionFor(state.cableId);
    let status = drumStatus(d);
    if (status === 'active') { if (active) status = 'queued'; else active = true; }
    return { id: typeof d.id === 'string' && d.id.trim() && d.id.length <= 400 ? d.id : `drum-${i}`,
      ...(d.color === 'black' && Number.isInteger(d.coreNumber) && d.coreNumber > 0 && d.coreNumber <= MAX_DRUMS ? { coreNumber: d.coreNumber } : {}),
      jobId: typeof d.jobId === 'string' ? d.jobId : '', cableId: cable.id,
      section: cable.sections.includes(Number(d.section)) ? Number(d.section) : cable.sections.includes(state.section) ? state.section : cable.sections[0],
      ...(!isThread(cable.id) && coreClass(d.coreClass) ? { coreClass: coreClass(d.coreClass) } : {}),
      color: d.color, length: String(d.length ?? '').slice(0, 20), name: String(d.name ?? '').slice(0, 80), breakdowns: combinedMarks(d), ...(Number.isSafeInteger(d.journalNumber) && d.journalNumber > 0 ? { journalNumber: d.journalNumber } : {}), ...(d.coiling === true ? { coiling: true } : {}), ...(d.idealColor === true ? { idealColor: true } : {}), ...(d.marking === true ? { marking: true } : {}), status,
      ...(['single', 'dual'].includes(d.mode) ? { mode: d.mode } : {}),
      ...(materialOf(d.material) ? { material: d.material } : {}),
      ...(isThread(cable.id) ? { finalDiameter: savedDiameter(d.finalDiameter) } : {}) };
    });
  };
  if (Array.isArray(saved?.drums)) state.drums = validDrums(saved.drums);
  else state.drums = validDrums(state.drums);
  const seen = new Set();
  for (const drum of state.drums) { if (seen.has(drum.id)) drum.id = crypto.randomUUID(); seen.add(drum.id); }
  const restoreSnapshot = plan => plan && Array.isArray(plan.drums) ? {
    drums: validDrums(plan.drums), planJobs: restoreJobs(plan.planJobs), manualOrder: plan.manualOrder === true,
    reason: ['clear', 'status', 'edit'].includes(plan.reason) ? plan.reason : 'edit'
  } : null;
  state.previousPlan = restoreSnapshot(saved?.previousPlan);
  state.clearedPlan = restoreSnapshot(saved?.clearedPlan);
  // Older workbooks stored clear and undo in a single slot.
  if (state.previousPlan?.reason === 'clear') {
    state.clearedPlan = state.previousPlan;
    state.previousPlan = null;
  }
}

export function createPlannerUI({ state, getSetup, persist, toast, haptic, onCableInfo, onCompleted }) {
  let drag = null, scrollFrame = null, playerId = null, numbering = new Map();
  const restartCounters = new Map();
  const setupCache = new Map();
  let transitions = localTransitions();
  let activePane = 'player';
  const builder = $('job-builder');
  const editor = $('drum-editor');
  const editDialog = $('drum-dialog');
  const queue = $('drums');
  const panel = $('drum-player');
  function setPane(pane, scroll = false) {
    activePane = state.drums.length ? pane : 'queue';
    $('view-plan').setAttribute('data-pane', activePane);
    $('view-plan').querySelectorAll('button[data-pane]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.pane === activePane));
      button.disabled = button.dataset.pane === 'player' && !state.drums.length;
    });
    if (scroll) {
      window.scrollTo?.({ top: 0, behavior: 'instant' });
      if (activePane === 'queue') revealSelection();
    }
  }
  function backToDrum() {
    if (builder.open) { builder.open = false; return true; }
    if (activePane !== 'queue' || !state.drums.length || !window.matchMedia('(max-width: 959px)').matches) return false;
    setPane('player', true);
    return true;
  }
  function revealSelection() {
    const row = queue.querySelector('[aria-current="true"]');
    if (row) row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function prepare() {
    builder.open = true;
    window.scrollTo?.({ top: 0, behavior: 'instant' });
    builder.querySelector('summary')?.focus({ preventScroll: true });
  }
  $('prepare-plan').addEventListener('click', prepare);
  $('view-plan').querySelectorAll('button[data-pane]').forEach(button => {
    button.addEventListener('click', () => setPane(button.dataset.pane, true));
  });
  builder.addEventListener('toggle', () => {
    if (!builder.open && !$('view-plan').hidden) {
      $('prepare-plan').focus?.({ preventScroll: true });
      window.scrollTo?.({ top: 0, behavior: 'instant' });
    }
  });

  state.shiftSettings ??= shiftSettings(); state.coreStock ??= {}; state.dyeSlots = normalizeDyeSlots(state.dyeSlots);
  const journalInput = $('journal-last'), journalHelp = $('journal-help');
  journalInput.value = state.journalLast ?? '';
  function journalValidity() {
    const invalid = Boolean(journalInput.value.trim()) && lastJournalNumber(journalInput.value) === null;
    journalInput.setAttribute('aria-invalid', String(invalid));
    journalHelp.textContent = invalid ? 'Вкажи цілий невід’ємний номер.' : 'Останній записаний номер. Наступні номери — у черзі.';
    journalHelp.classList.toggle('error', invalid);
  }
  journalValidity();
  journalInput.addEventListener('input', () => {
    state.journalLast = journalInput.value; journalValidity(); persist(); renderQueue();
  });
  const slotPanel = $('dye-slots');
  slotPanel.innerHTML = '<summary>Барвники</summary><div class="dye-slot-panel"><p>Які барвники вже у відсіках?</p><div class="dye-slot-grid">' + state.dyeSlots.map((value, i) => `<label>№${Math.floor(i / 2) + 1} · відсік ${i % 2 + 1}<select data-dye-slot="${i}"><option value="">Невідомо</option><option value="empty" ${value === EMPTY_DYE ? 'selected' : ''}>Порожній</option>${COLORS.filter(color => color.id !== 'yellow-green').map(color => `<option value="${esc(color.id)}" ${color.id === value ? 'selected' : ''}>${esc(color.label)}</option>`).join('')}</select></label>`).join('') + '</div><small>Наявність у відсіку не означає, що він зараз подається.</small><button type="button" class="secondary" data-order-dyes>Перебудувати чергу</button></div>';
  slotPanel.addEventListener('change', event => {
    const index = Number(event.target.dataset.dyeSlot);
    if (!Number.isInteger(index) || index < 0 || index > 3) return;
    state.dyeSlots[index] = normalizeDyeSlots([event.target.value])[0];
    if (!state.manualOrder) state.drums = recommendOrder(state.drums, { slots: state.dyeSlots });
    persist(); renderQueue();
  });
  slotPanel.addEventListener('click', event => {
    if (!event.target.closest('[data-order-dyes]')) return;
    if (state.drums.length > 1) { savePrevious(); state.drums = recommendOrder(state.drums, { slots: state.dyeSlots }); state.manualOrder = false; persist(); renderQueue(); }
    slotPanel.open = false;
  });
  const drumTitle = drum => {
    const job = state.planJobs.find(j => j.id === drum.jobId);
    return isThread(drum.cableId) ? cableLabel(drum.cableId) + diameterLabel(drum.finalDiameter) : `${cableLabel(drum.cableId)} ${job ? fmt(job.colors.length) + '×' : ''}${fmt(drum.section)}${classLabel(drum)}`;
  };
  const setup = drum => {
    const mode = requestedMode(drum);
    const key = JSON.stringify([drum.cableId, drum.section, drum.color, drum.finalDiameter, mode, drum.coreClass, drum.marking === true, materialOf(drum.material)]);
    if (!setupCache.has(key)) {
      const info = applyMarkingSpeed(getSetup(drum.cableId, drum.section, drum.color, drum.finalDiameter, mode, false, drum.coreClass, materialOf(drum.material), drum.marking === true), drum.marking);
      setupCache.set(key, info);
    }
    return setupCache.get(key);
  };
  function result(drum, i, info = setup(drum)) {
    const next = drumStatus(drum) === 'done' ? null : nextDrum(i);
    const nextInfo = next ? setup(next) : null;
    const rules = { ...DEFAULT_RULES, ...state.rules };
    const [firstLead, secondLead] = [1,2].map(screw => journalLead(transitions, colorLeadFor(info, screw), info, drum, next));
    if (info.mode === 'dual' && secondLead.value === null && !info.noDye) {
      const fallback = estimateColorLead2({ conductorClass: coreClass(drum.coreClass) ?? info.coreClass,
        section: drum.section, mode: info.mode, noDye: info.noDye });
      const legacy = info.forecast?.fieldMethods?.colorLead2;
      if (fallback.value !== null) Object.assign(secondLead, { value: fallback.value, method: fallback.method, source: 'forecast', confidence: 'low' });
      else if (!coreClass(drum.coreClass) && ['operator-anchor', 'operator-interpolation'].includes(legacy)
        && number(info.effective?.colorLead2) !== null && number(info.effective.colorLead2) >= 0) {
        Object.assign(secondLead, { value: number(info.effective.colorLead2), method: legacy, source: 'forecast' });
      }
    }
    if (firstLead.value === null && (!info.effective || rules.lead1 !== DEFAULT_RULES.lead1)
      && !(optionFor(drum.cableId)?.id === 'pvs-380--pvs' && drum.color === 'yellow-green' && next?.color === 'brown' && nextInfo?.mode === 'single')) {
      Object.assign(firstLead, { value: rules.lead1, method: 'default-lead' });
    }
    if (secondLead.value === null && (!info.effective || rules.lead2 !== DEFAULT_RULES.lead2)) {
      Object.assign(secondLead, { value: rules.lead2, basis: 'end', method: 'default-lead' });
    }
    rules.skipFirstLead = firstLead.value === null;
    rules.skipSecondLead = secondLead.value === null;
    for (const lead of [firstLead, secondLead]) {
      if (lead.value !== null) rules['lead' + lead.extruder] = lead.value;
      rules['leadBasis' + lead.extruder] = lead.basis;
    }
    const brand = optionFor(drum.cableId)?.brand;
    const coiling = isCoilingBrand(brand);
    const production = calculateProduction(drum.length, drum.breakdowns, drum.joints, coiling, coilLength(brand, drum.section));
    // A one-extruder drum does not alter the installed splitter. Walk back
    // to the last known dual-extruder requirement; threads break that context.
    let mountedSplitter = null;
    for (let pos = i; pos >= 0; pos--) {
      const earlier = pos === i ? drum : state.drums[pos];
      if (isThread(earlier.cableId)) break;
      const earlierInfo = setup(earlier);
      mountedSplitter = splitterFor(earlier.color, earlierInfo.mode, earlierInfo.noDye);
      if (mountedSplitter) break;
    }
    const planned = planDrum({ ...drum, length: production.target ?? drum.length, mode: info.mode, noDye: info.noDye }, next ? { ...next, mode: nextInfo.mode, noDye: nextInfo.noDye } : null, info.mode, { ...rules, currentSplitter: mountedSplitter });
    const errors = [...new Set([...planned.errors, ...production.errors])];
    const stopAt = planned.transition ? Math.max(0, planned.length - rules.bath) : null;
    const leads = errors.length ? [] : [planned.firstDyeChange && firstLead, planned.secondDyeChange && secondLead].filter(Boolean);
    for (const lead of leads) {
      if (lead.value == null) planned.warnings.push(`Для №${lead.extruder} момент перемикання не визначено. Перевір швидкість і оберти.`);
      if (lead.method === 'default-lead') planned.warnings.push(`Для №${lead.extruder} використано загальне налаштування, а не перевірений замір. Момент перемикання потрібно уточнити.`);
    }
    planned.events = errors.length ? [] : planned.events.filter(e => {
      if (e.fromStop || e.at <= stopAt) return true;
      planned.warnings.push(`№${e.extruder} · старий відлік від кінця дає точку після зупинки. Звір замір.`);
      return false;
    });
    return { ...planned, errors, target: errors.length ? null : planned.target, splice: production.splice, production, stopAt, coiling, leads,
      firstLead: leads.includes(firstLead) ? firstLead : null, secondLead: leads.includes(secondLead) ? secondLead : null };
  }
  function editFirstChange(i) {
    const drum = state.drums[i], r = result(drum, i);
    if (r.leads.length) editColorRun(r.leads, r.length, state.rules.bath, drum.marking);
  }
  const nextDrum = i => state.drums.slice(i + 1).find(d => drumStatus(d) !== 'done');
  function transitionText(drum, i) {
    const next = nextDrum(i), r = result(drum, i);
    if (!next || drumStatus(drum) === 'done') return '';
    if (r.errors.length) return r.errors.join(' ');
    let colorTransition = '';
    if (r.transition) {
      const events = r.events.map(e => `Барвник №${e.extruder} — ${e.fromStop ? e.lead === 0 ? 'після зупинки' : (r.leads.find(l => l.extruder === e.extruder)?.source === 'practical' ? 'за ' : 'орієнтовно за ') + fmt(e.lead) + ' м до зупинки' : 'за ' + fmt(e.lead) + ' м до кінця кабелю'}, на ${fmt(e.at)} м.`);
      colorTransition = `Далі — ${colorName(next.color).toLowerCase()}. Екран: ${r.formula}. Планова зупинка: ${fmt(r.stopAt)} м. ${events.join(' ')}${r.warnings.length ? ' ' + r.warnings.join(' ') : ''}`.trim();
    }
    if (!r.setupChange && !r.headUnknown) return colorTransition;
    const changes = [];
    const splitterTiming = r.transition ? ' під час зупинки з відкритими байпасами' : '';
    if (r.headChange) changes.push((next.color === 'yellow-green' ? 'поставити розсікач для жовто-зеленого' : 'поставити розсікач для суцільного кольору') + splitterTiming);
    else if (r.headUnknown) changes.push((next.color === 'yellow-green' ? 'перевірити розсікач для жовто-зеленого' : 'перевірити розсікач для суцільного кольору') + splitterTiming);
    if (r.cableChange) changes.push(`перейти на ${drumTitle(next)}`);
    if (r.modeChange) changes.push('змінити режим екструдерів');
    if (r.matrixChange) changes.push(`змінити матрицю на ${fmt(setup(next).effective.matrix, 3)} мм`);
    if (next.color !== drum.color && !r.transition && !isThread(next.cableId)) changes.push(`налаштувати ${colorName(next.color).toLowerCase()}`);
    const core = isThread(drum.cableId) ? 'нитки' : 'жили';
    const stop = r.cableChange && r.target > 0 ? `Зупинка на ${fmt(r.length - r.target)} м раніше для зміни ${core}` : r.cableChange && r.target === 0 ? `Для зміни ${core} потрібен окремий план зупинки` : 'Далі — зупинка';
    return `${colorTransition ? colorTransition + ' ' : ''}${stop}: ${changes.join('; ')}.`;
  }
  function transitionSteps(r) {
    const before = r.events.filter(event => !(event.fromStop && event.lead === 0));
    const after = r.events.filter(event => event.fromStop && event.lead === 0);
    const timing = event => event.fromStop ? `за ${fmt(event.lead)} м до планової зупинки` : `за ${fmt(event.lead)} м до кінця кабелю`;
    const first = before.length ? before.map(event => `<b>${r.leads.find(l => l.extruder === event.extruder)?.source === 'practical' ? '' : '≈ '}${fmt(event.at)} м</b> — барвник №${event.extruder}: ${esc(event.dye.toLowerCase())} (${timing(event)})`).join('<br>')
      : after.length ? 'Перемкнути барвник після зупинки.' : 'Уточнити момент перемикання барвників.';
    const stoppedDyes = after.map(event => ` Після зупинки перемкнути барвник №${event.extruder}: ${esc(event.dye.toLowerCase())}.`).join('');
    const splitter = r.headChange ? `Змінити розсікач на ${r.nextColor === 'yellow-green' ? 'смугастий' : 'звичайний'}`
      : r.headUnknown ? `Перевірити, чи встановлено ${r.nextColor === 'yellow-green' ? 'смугастий' : 'звичайний'} розсікач` : '';
    const setup = [splitter ? `${splitter} під час зупинки, поки байпаси відкриті.` : '', r.modeChange ? 'Змінити режим екструдерів під час зупинки.' : ''].filter(Boolean).join(' ');
    return `<ol class="steps"><li>${first}</li><li>Планова зупинка — ${fmt(r.stopAt)} м.${stoppedDyes}</li><li>Відкрити байпаси та стравлювати пластикат.</li>${setup ? `<li>${setup}</li>` : ''}<li>Стравити через основну головку до нормального кольору.</li><li>Запустити лінію. Після появи якісного кабелю додати 170 м до фактичного показу й встановити перекидання. На вихідному барабані відмотати неякісну ділянку, щоб залишився якісний попередній кабель.</li></ol><p class="quiet formula">${esc(r.formula)}</p>`;
  }
  function productionDetails(drum, r) {
    if (r.errors.length) return `<p class="error">${r.errors.map(esc).join('<br>')}</p>`;
    const supply = isThread(drum.cableId) ? '' : `<p class="quiet">Жили на цей барабан · <b>${fmt(number(drum.length) / 1000, 3)} км</b>${esc(classLabel(drum))}. Втрати окремо.</p>`;
    const splice = r.splice?.spliceCount ? `<p>На лейбл <b data-splice-label>${esc(r.splice.label)}</b></p>` : '';
    const coils = r.coiling ? `<p>Бухтовка · <b>${fmt(r.production.coils)} × ${fmt(r.production.size)} м</b>${r.production.remainder ? ' · залишок ' + fmt(r.production.remainder) + ' м' : ''}</p>
      <p>Додатково <b>+${fmt(r.production.waste)} м</b> · потрібно <b>${fmt(r.production.target)} м</b>. Неповні відрізки до позначок не входять у бухти.</p>` : '';
    return supply + splice + coils;
  }
  function instructions(drum, i, r) {
    if (r.errors.length) return '';
    if (r.transition) return transitionSteps(r);
    const note = r.cableChange ? `Зупинися раніше. Решта ${isThread(drum.cableId) ? 'нитки' : 'жили'} вже у ванні. Резерв зміни кольору не додається.` :
      r.setupChange ? isThread(drum.cableId) ? 'Перехід після зупинки. Без барвника.' : 'Перехід після зупинки. Випередження зміни барвника не розраховується.' :
      isThread(drum.cableId) ? 'Без барвника.' : 'Без поправки на зміну кольору.';
    return `<p>${note}</p>${r.cableChange ? `<p class="quiet formula">${esc(r.formula)}</p>` : ''}<p>${esc(transitionText(drum, i))}</p>`;
  }
  function jobTotal(job) {
    if (!String(job.lengthsText ?? '').trim()) return '';
    const parsed = parseJobLengths(job.lengthsText);
    if (parsed.errors.length) return parsed.errors.join(' ');
    const metres = parsed.lengths.reduce((sum, length) => sum + length, 0);
    const count = parsed.lengths.length * (isThread(job.cableId) ? 1 : job.colors.length);
    return count ? `${count} ${countWord(count, 'барабан', 'барабани', 'барабанів')} · ${fmt(metres * (isThread(job.cableId) ? 1 : job.colors.length) / 1000, 3)} км` : 'Обери колір';
  }
  function renderJobs() {
    $('jobs').innerHTML = state.jobs.map((job, i) => `<article class="job-card" data-job="${esc(job.id)}">
      <div class="job-heading"><h2>Провід ${i + 1}</h2><div><button type="button" class="icon-button" data-job-action="up" aria-label="Провід ${i + 1} вгору" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" class="icon-button" data-job-action="down" aria-label="Провід ${i + 1} вниз" ${i === state.jobs.length - 1 ? 'disabled' : ''}>↓</button><button type="button" class="icon-button" data-job-action="remove" aria-label="Прибрати провід ${i + 1}" ${state.jobs.length === 1 ? 'disabled' : ''}>×</button></div></div>
      <div class="job-fields form-grid"><label>Марка<select data-job-field="cableId">${options(job.cableId)}</select></label><label ${isThread(job.cableId) ? 'hidden' : ''}>Переріз жили, мм²<select data-job-field="section">${sections(job.cableId, job.section)}</select></label>${isThread(job.cableId) ? `<label>Фінальний діаметр, мм<input data-job-field="finalDiameter" inputmode="decimal" maxlength="12" value="${esc(job.finalDiameter)}" placeholder="Із завдання"></label>` : `<label>Клас жили<select data-job-field="coreClass">${classOptions(job.coreClass)}</select></label>`}<label>Пластик<select data-job-field="material">${materialOptions(job.material)}</select></label><label class="job-lengths">${isThread(job.cableId) ? 'Довжини барабанів' : 'Довжини кожного кольору'}, км<input data-job-field="lengthsText" maxlength="2000" value="${esc(job.lengthsText)}" placeholder="3×15 + 3×15 + 11"></label></div>
      <fieldset class="job-colors" ${isThread(job.cableId) ? 'hidden' : ''}><legend>Кольори жил</legend>${COLORS.map(c => `<label class="color-choice" title="${c.label}"><input type="checkbox" data-job-color="${c.id}" aria-label="${c.label}" ${job.colors.includes(c.id) ? 'checked' : ''}>${swatch(c.id)}<span>${esc(c.label)}</span></label>`).join('')}</fieldset>
      <label class="black-count" ${job.colors.includes('black') && !isThread(job.cableId) ? '' : 'hidden'}>Чорний × <input type="number" inputmode="numeric" min="1" max="500" data-job-field="blackCount" value="${job.colors.filter(c => c === 'black').length || 1}"></label>
      <div class="job-conditions" ${isThread(job.cableId) ? 'hidden' : ''}><label title="Один екструдер, крім чорного та жовто-зеленого"><input type="checkbox" data-job-field="idealColor" ${job.idealColor ? 'checked' : ''}> Ідеальний колір</label><label title="Принтер, швидкість до 150 м/хв"><input type="checkbox" data-job-field="marking" ${job.marking ? 'checked' : ''}> З маркуванням</label></div><p class="job-conditions-help" ${isThread(job.cableId) ? 'hidden' : ''}><span class="ideal-help">1 екструдер, крім чорного та жовто-зеленого.</span><span class="marking-help">Принтер, швидкість до 150 м/хв.</span></p>
      <p class="job-total quiet" data-job-total="${esc(job.id)}">${esc(jobTotal(job))}</p></article>`).join('');
  }
  function resourceData() {
    const draft = state.planDirty ? scheduleJobs(state.jobs) : null;
    const drums = draft ? draft.drums : state.drums;
    return { drums, draft, stock: conductorRequirements(drums, state.coreStock), shift: estimateShift(drums, setup, state.shiftSettings), tools: requiredTools(drums, setup) };
  }
  const stockTitle = group => `${fmt(group.section)} мм² · ${group.coreClass ? group.coreClass + ' клас' : 'клас не вказано'}`;
  function stockResult(group) {
    if (group.errors.length) return `<p class="error">${group.errors.map(esc).join(' ')}</p>`;
    return `<div class="stock-result-line"><strong>${fmt(group.totalMetres / 1000, 3)} <small>км</small></strong><span>${group.fullDrums === null ? 'Вкажи місткість' : group.fullDrums === 0 ? 'Залишків вистачає' : `Ще <b>${group.fullDrums}</b> ${countWord(group.fullDrums, 'повний барабан', 'повні барабани', 'повних барабанів')}`}</span></div>
      ${group.leftover > 0 ? `<p class="quiet">Лишиться ≈ ${fmt(group.leftover / 1000, 3)} км</p>` : ''}`;
  }
  function shiftResult(shift) {
    if (!shift.pendingCount) return '<p class="quiet">Чергу виконано</p>';
    return `<div class="shift-detail"><span>Повністю</span><strong>${shift.completedDrums} / ${shift.pendingCount} барабанів</strong></div>
      ${shift.partial?.metres > 0 ? `<div class="shift-detail"><span>Наступний</span><strong>≈ ${fmt(shift.partial.metres / 1000, 3)} / ${fmt(shift.partial.length / 1000, 3)} км</strong></div>` : ''}
      <p class="quiet">${shift.blocked ? 'Далі бракує швидкості або довжини.' : shift.fits ? 'Завдання поміщається у зміну.' : shift.minimumShifts !== null ? `На все завдання — від ${shift.minimumShifts} змін.` : 'Завдання перевищує зміну.'} Обід і простої враховано.</p>`;
  }
  function renderResources() {
    const container = $('plan-resources'); if (!container) return;
    const opened = new Map(['shift', 'stock', 'tools'].map(name => [name, container.querySelector(`[data-resource-panel="${name}"]`)?.open]));
    const data = resourceData();
    if (data.draft?.errors.length) {
      container.innerHTML = '<p class="error">Перевір довжини й кольори завдання.</p>'; return;
    }
    if (!data.drums.length) { container.innerHTML = '<p>Додай барабан або заповни завдання для розрахунку.</p>'; return; }
    const toolValue = (value, source) => value === null ? 'Немає даних' : `${source === 'forecast' ? '≈ ' : ''}${typeof value === 'number' ? fmt(value, 3) : esc(value)}`;
    const stockMetres = data.stock.reduce((sum, group) => sum + group.totalMetres, 0);
    const summary = (label, value, unit) => `<span class="resource-heading">${label}</span><strong class="resource-number">${value}<small>${unit}</small></strong>`;
    container.innerHTML = `${state.planDirty ? '<p class="notice">Розрахунок для зміненого завдання</p>' : ''}<div class="plan-metrics" ${state.planDirty ? 'data-draft' : ''}>
      <details class="resource-panel" data-resource-panel="shift" ${opened.get('shift') ? 'open' : ''}><summary>${summary('За 12 годин', data.shift.blocked && !data.shift.rows.length ? '—' : '≈ ' + fmt(data.shift.possibleMetres / 1000, 3), 'км')}</summary><div class="resource-body" data-shift-result>${shiftResult(data.shift)}</div></details>
      ${data.stock.length ? `<details class="resource-panel" data-resource-panel="stock" ${opened.get('stock') ? 'open' : ''}><summary>${summary('Жила на завдання', fmt(stockMetres / 1000, 3), 'км')}</summary><div class="resource-body">
        ${data.stock.map(group => `<section class="stock-group" data-stock-key="${esc(group.key)}"><h3>${esc(stockTitle(group))}</h3><div class="form-grid"><label>Повний барабан, км<input data-stock-field="fullLengthKm" inputmode="decimal" maxlength="20" placeholder="Місткість" value="${esc(group.fullLengthKm)}"></label><label>Залишки, м<input data-stock-field="piecesText" inputmode="text" maxlength="2000" placeholder="3200, 5400" value="${esc(group.piecesText)}"></label></div>${!group.coreClass ? '<p class="error">Обери клас жили</p>' : ''}<div data-stock-result aria-live="polite">${stockResult(group)}</div></section>`).join('')}
        </div></details>` : ''}
      <details class="resource-panel" data-resource-panel="tools" ${opened.get('tools') ? 'open' : ''}><summary>${summary('Інструмент', data.tools.length, countWord(data.tools.length, 'набір', 'набори', 'наборів'))}</summary><div class="resource-body">
        <div class="resource-table-wrap"><table class="resource-table"><thead><tr><th>Провід</th><th>Дорн, мм</th><th>Матриця, мм</th></tr></thead><tbody>${data.tools.map(item => `<tr><th scope="row">${esc(productLabel(item.cableId, item.section))}${isThread(item.cableId) ? esc(diameterLabel(item.finalDiameter)) : esc(classLabel(item))}</th><td>${toolValue(item.dorn, item.dornSource)}</td><td>${toolValue(item.matrix, item.matrixSource)}</td></tr>`).join('')}</tbody></table></div>
        <p class="quiet">Звір дорн із фактичним діаметром жили.</p></div></details></div>`;
  }
  $('plan-resources')?.addEventListener('input', event => {
    const stockField = event.target.dataset.stockField;
    if (['fullLengthKm', 'piecesText'].includes(stockField)) {
      const groupElement = event.target.closest('[data-stock-key]'), key = groupElement?.dataset.stockKey;
      if (!key) return;
      state.coreStock[key] = { ...state.coreStock[key], [stockField]: event.target.value };
      persist(); const group = resourceData().stock.find(item => item.key === key);
      if (group) groupElement.querySelector('[data-stock-result]').innerHTML = stockResult(group);
    }
  });
  function resourcesText() {
    const data = resourceData(), lines = [];
    if (data.draft?.errors.length) return ['Розрахунки завдання: перевір довжини та кольори.'];
    const shift = data.shift;
    lines.push(`За зміну 12 год: ≈ ${fmt(shift.possibleMetres / 1000, 3)} км, ${shift.completedDrums} повних барабанів. ${shift.blocked ? 'Далі бракує швидкості або довжини.' : `Хід лінії ${timeLabel(shift.runningMinutes)}, запуск і переходи ${timeLabel(shift.setupMinutes)}.`}`);
    lines.push(`Поправки, хв: ${Object.entries(shift.settings).map(([key, value]) => `${shiftLabels[key]}: ${value}`).join(', ')}.`);
    for (const group of data.stock) lines.push(`Жила ${stockTitle(group)}: на все завдання ${fmt(group.totalMetres / 1000, 3)} км, залишилось ${fmt(group.remainingMetres / 1000, 3)} км; залишки ${group.piecesText || 'немає'} м; повний барабан ${group.fullLengthKm || 'не вказано'} км; ще повних барабанів: ${group.fullDrums ?? 'уточни дані'}.${group.errors.length ? ' ' + group.errors.join(' ') : ''}`);
    lines.push('Інструмент на все завдання:');
    for (const item of data.tools) lines.push(`${productLabel(item.cableId, item.section)}${classLabel(item)}${isThread(item.cableId) ? diameterLabel(item.finalDiameter) : ''}: дорн ${item.dorn ?? 'немає даних'}, матриця ${item.matrix ?? 'немає даних'} мм.`);
    lines.push('Інструмент за класом окремо не виміряний; перевір фактичний діаметр жили. Метраж без технологічних втрат.');
    return lines;
  }
  function renderSummary() {
    renderResources();
    const s = planSummary(state.drums.map(drum => ({ ...drum, mode: setup(drum).mode })), state.planJobs), progress = productionSummary(state.drums, state.planJobs);
    const pending = state.drums.filter(d => drumStatus(d) !== 'done');
    $('plan-summary').innerHTML = `${s.drumCount ? `<div class="queue-progress"><div><b>${progress.doneCount} / ${s.drumCount} готово</b><span>${fmt(s.totalMetres / 1000, 3)} км</span></div><progress value="${progress.doneCount}" max="${s.drumCount}" aria-label="Виконання черги"></progress></div>` : ''}
      ${[...s.errors, ...s.warnings].map(w => `<p class="error">${esc(w)}</p>`).join('')}`;
    $('queue-changes').innerHTML = s.drumCount > 1 ? `<p class="queue-changes">Переходи в черзі · розсікач: <b>${s.headChanges}</b> · колір: <b>${s.colorChanges}</b> · жила: <b>${s.cableChanges}</b></p>` : '';
    $('resource-open').textContent = state.planDirty ? 'Ресурси чернетки' : 'Ресурси зміни';
    $('plan-order-status').hidden = !state.planDirty && !state.manualOrder;
    $('plan-order-status').textContent = state.planDirty ? 'Завдання змінено — онови чергу' : 'Ручний порядок';
    $('undo-plan').hidden = !state.previousPlan;
    $('restore-cleared-plan').hidden = !state.clearedPlan;
    $('undo-menu').hidden = !state.previousPlan;
    $('restore-plan-order').disabled = pending.length < 2;
    $('clear-plan').disabled = !state.drums.length;
    $('copy-plan').disabled = $('print-plan').disabled = !state.drums.length;
    $('view-plan').setAttribute('data-empty', String(!state.drums.length));
  }
  const statusLabels = { queued: 'Не готово', active: 'В роботі', done: 'Готово' };
  const nextLabels = { queued: 'Почати', active: 'Позначити готовим', done: 'Повернути до черги' };
  function statusButton(drum, player = false) {
    const status = drumStatus(drum);
    return `<button type="button" class="queue-status" ${player ? 'data-player' : 'data-action'}="cycle-status" data-current-status="${status}" aria-label="${statusLabels[status]}. ${nextLabels[status]}" title="${nextLabels[status]}">${statusLabels[status]}</button>`;
  }
  function classChange(drum, i) {
    const prev = coreClass(state.drums[i - 1]?.coreClass), current = coreClass(drum.coreClass);
    return prev && current && prev !== current ? `Жила: ${current} клас` : '';
  }
  function compact(drum, i) {
    const r = result(drum, i), status = drumStatus(drum);
    const title = isThread(drum.cableId) ? cableLabel(drum.cableId) + diameterLabel(drum.finalDiameter) : `${cableLabel(drum.cableId)} ${fmt(drum.section)}`;
    const journal = numbering.get(drum.id);
    const tags = [];
    if (status !== 'done') {
      if (classChange(drum, i)) tags.push(classChange(drum, i));
      if (drum.marking) tags.push('Принтер · до 150 м/хв');
      if (r.errors.length) tags.push('Перевір довжину');
      else if (r.target === 0) tags.push('Перевір зупинку');
      else if (r.transition) {
        for (const event of r.events) {
          const measured = r.leads.find(lead => lead.extruder === event.extruder)?.source === 'practical';
          tags.push(`№${event.extruder} ${event.fromStop && event.lead === 0 ? 'після стопу' : (measured ? '' : '≈') + fmt(event.at) + ' м'}`);
        }
        if (!r.events.length || r.warnings.length) tags.push('Перевір зміну барвника');
      } else if (r.cableChange) tags.push(isThread(drum.cableId) ? 'Зміна нитки' : 'Зміна жили');
      if (r.headChange || r.headUnknown) tags.push('Розсікач');
      if (r.modeChange) tags.push('Режим');
      if (r.matrixChange) tags.push('Матриця');
    }
    return `<span class="journal-number" title="${journal == null ? 'Позиція в черзі' : 'Номер у журналі'}">${journal == null ? String(i + 1).padStart(2,'0') : '№' + journal}</span>
      ${isThread(drum.cableId) ? '<span></span>' : swatch(drum.color)}
      <span class="drum-title"><b>${esc(title)}${drum.coreNumber ? ' №' + drum.coreNumber : ''}</b><small>${esc(streamLabel(drum))}</small></span>
      <span class="drum-length">${fmt(number(drum.length) === null ? null : number(drum.length) / 1000, 3)} км</span>
      ${tags.length ? `<small class="queue-alert">${tags.map(esc).join(' · ')}</small>` : ''}`;
  }
  function neighborIndex(i, direction) {
    const target = i + direction;
    return target >= 0 && target < state.drums.length ? target : -1;
  }
  function cardMarkup(drum, i) {
    const status = drumStatus(drum);
    const label = esc(`${drumTitle(drum)}, ${streamLabel(drum).toLowerCase()}, ${fmt(drum.length)} м`);
    return `<article class="drum queue-card ${status === 'active' ? 'is-active' : status === 'done' ? 'is-done' : ''}" data-drum="${esc(drum.id)}" data-status="${status}" data-color="${esc(drum.color)}">
      <button class="drag-handle" type="button" data-drag-handle aria-label="Перетягнути: ${label}. Стрілки переміщують вгору та вниз.">
        <svg width="14" height="22" viewBox="0 0 14 22" aria-hidden="true" fill="currentColor"><path d="M2 2h3v3H2zm7 0h3v3H9zM2 9h3v3H2zm7 0h3v3H9zM2 16h3v3H2zm7 0h3v3H9z"/></svg>
      </button>
      <button type="button" class="drum-summary" data-action="select" aria-current="${drum.id === playerId}">${compact(drum, i)}</button>
      ${statusButton(drum)}
      <button class="edit-row" type="button" aria-label="Редагувати: ${label}" data-action="edit" aria-haspopup="dialog">⋯</button>
    </article>`;
  }
  let draft = null;
  editDialog.addEventListener('close', () => {
    if (editDialog.open) return;
    draft = null;
    // The invoking row or player button may have been redrawn during editing.
    if (document.activeElement !== document.body || $('view-plan').hidden) return;
    const id = editor.querySelector('[data-drum]')?.dataset.drum;
    const row = id && queue.querySelector(`[data-drum="${window.CSS.escape(id)}"] .edit-row`);
    const button = row?.getClientRects().length ? row : panel.querySelector('[data-player="edit"]');
    button?.focus({ preventScroll: true });
  });
  function openEditor(i, added = null) {
    const original = added ?? state.drums[i];
    if (!original) return;
    const drum = copy(original);
    draft = { drum, index: i, added: !!added };
    const locked = drumStatus(drum) === 'queued' ? '' : 'disabled';
    const journal = numbering.get(drum.id);
    $('drum-dialog-title').textContent = added ? 'Новий барабан' : 'Барабан ' + (journal == null ? i + 1 : '№' + journal);
    const modeField = `<label class="drum-mode-picker" data-mode-picker ${modePicker(drum) ? '' : 'hidden'}>Екструдери<select data-field="mode" ${locked}><option value="" ${!drum.mode ? 'selected' : ''}>Авто</option><option value="single" ${drum.mode === 'single' ? 'selected' : ''}>1</option><option value="dual" ${drum.mode === 'dual' ? 'selected' : ''}>2</option></select></label><label data-class-picker ${isThread(drum.cableId) ? 'hidden' : ''}>Клас жили<select data-field="coreClass" ${locked}>${classOptions(drum.coreClass)}</select></label>`;
    editor.innerHTML = `<div class="drum-fields" data-drum="${esc(drum.id)}">
      ${locked ? '<p class="notice">Щоб змінити параметри, поверни барабан до черги.</p>' : ''}
      <div class="form-grid"><label>Провід<select data-field="cableId" ${locked}>${options(drum.cableId)}</select></label><label ${isThread(drum.cableId) ? 'hidden' : ''}>Переріз, мм²<select data-field="section" ${locked}>${sections(drum.cableId, drum.section)}</select></label><label data-diameter-picker ${isThread(drum.cableId) ? '' : 'hidden'}>Фінальний діаметр, мм<input data-field="finalDiameter" inputmode="decimal" maxlength="12" value="${esc(drum.finalDiameter)}" placeholder="Із завдання" ${locked}></label><label data-color-picker ${isThread(drum.cableId) ? 'hidden' : ''}>Колір<select data-field="color" ${locked}>${colorOptions(drum.color)}</select></label>${modeField}<label>Пластик<select data-field="material" ${locked}>${materialOptions(drum.material)}</select></label><label>Потрібна довжина, м<input data-field="length" inputmode="numeric" value="${esc(drum.length)}" maxlength="20" ${locked}></label><label>Примітка до барабана<input data-field="name" maxlength="80" value="${esc(drum.name)}"></label><label>Пробій / з’єднання, м<input data-field="breakdowns" maxlength="4002" placeholder="3682; 9240" value="${esc(combinedMarks(drum))}"></label></div><p class="quiet">Пробої та з’єднання вказуй за загальним лічильником у метрах, через крапку з комою.</p>
      <p class="error" role="alert" data-editor-error></p><div data-output="${esc(drum.id)}">${productionDetails(drum, result(drum, i))}</div>
      <div class="order-controls" ${added ? 'hidden' : ''}>
        <button type="button" class="secondary" data-action="up" ${neighborIndex(i, -1) < 0 ? 'disabled' : ''}>↑ Вгору</button>
        <button type="button" class="secondary" data-action="down" ${neighborIndex(i, 1) < 0 ? 'disabled' : ''}>↓ Вниз</button>
        <button type="button" class="secondary" data-action="info">Налаштування лінії</button>
        <button type="button" class="danger" data-action="remove">Прибрати</button>
      </div>
      <div class="actions">
        <button type="button" class="secondary" data-close="drum-dialog">Скасувати</button>
        <button type="button" class="primary" data-action="save">Готово</button>
      </div>
    </div>`;
    editDialog.showModal();
    editDialog.scrollTop = 0;
  }
  function renderPlayer() {
    if (!state.drums.length) { panel.hidden = true; panel.innerHTML = ''; playerId = null; return; }
    panel.hidden = false;
    let index = state.drums.findIndex(drum => drum.id === playerId);
    if (index < 0) {
      index = state.drums.findIndex(drum => drumStatus(drum) === 'active');
      if (index < 0) index = state.drums.findIndex(drum => drumStatus(drum) !== 'done');
      if (index < 0) index = 0;
      playerId = state.drums[index].id;
    }
    const drum = state.drums[index], info = setup(drum), r = result(drum, index);
    const value = key => {
      const v = info.effective?.[key];
      if (v == null) return '—';
      const approximate = ['forecast', 'manual'].includes(info.sources?.[key]);
      return (approximate ? '≈ ' : '') + esc(typeof v === 'string' && number(v) === null ? v : fmt(v, 3));
    };
    const metric = (label, content, unit = '', source = '') => `<div title="${esc(VALUE_LABELS[source] ?? '')}"><span>${label}${unit ? ' <small>' + unit + '</small>' : ''}</span><strong>${content}</strong></div>`;
    const thread = isThread(drum.cableId);
    const dye = dyePlan(drum.color, info.mode, { noDye: info.noDye });
    const screen = r.errors.length || r.target <= 0 ? '—' : fmt(r.target);
    const slotPlan = planDyeSlots(state.drums.map(item => ({ ...item, mode: setup(item).mode })), state.dyeSlots);
    const currentSteps = slotPlan.find(item => item.id === drum.id)?.steps ?? [];
    const next = nextDrum(index), nextSteps = slotPlan.find(item => item.id === next?.id)?.steps ?? [];
    const description = (step, after) => {
      const label = colorName(step.color).toLowerCase();
      const event = after ? r.events.find(item => item.extruder === step.extruder) : null;
      const timing = event ? `; орієнтир перемикання — ${fmt(event.at)} м` : '';
      if (step.kind === 'available') return `№${step.extruder}, відсік ${step.slot}: ${label} вже є${timing}; перевір подачу`;
      if (step.kind === 'unknown') return `№${step.extruder}: потрібен ${label}${timing}; перевір невказані відсіки`;
      const when = event ? `до перемикання на ${fmt(event.at)} м` : 'до початку барабана';
      const replace = step.replaces === EMPTY_DYE ? 'порожній відсік' : `замість ${colorName(step.replaces).toLowerCase()}`;
      return `№${step.extruder}, відсік ${step.slot}: підготуй ${label} ${replace} ${when}; перевір активний відсік`;
    };
    const journal = numbering.get(drum.id);
    const job = state.planJobs.find(j => j.id === drum.jobId);
    const title = thread ? cableLabel(drum.cableId) + diameterLabel(drum.finalDiameter) :
      `${cableLabel(drum.cableId)} ${job ? fmt(job.colors.length) + '×' : ''}${fmt(drum.section)} мм²`;
    const toolUnit = info.card?.profile ? 'мм · PDF' : 'мм';
    const splitter = thread || info.mode === 'unknown' ? 'Уточни' : info.mode === 'single' ? 'Будь-який' : drum.color === 'yellow-green' ? 'Смугастий' : 'Звичайний';
    const warnings = new Set([...r.errors, ...r.warnings, ...(info.warnings ?? [])]);
    if (info.materialNote) warnings.add(info.materialNote);
    if (info.speedWarning) warnings.add(info.speedWarning);
    const advice = docentoAdvice(info.material, info.effective?.extruder1);
    if (advice) warnings.add(advice);
    if (drum.marking) warnings.add('Маркування · увімкни принтер. Швидкість до 150 м/хв.');
    const change = !r.errors.length && r.transition;
    const setupNotes = [];
    if (r.headChange || r.headUnknown) setupNotes.push(`${r.headChange ? 'Змінити' : 'Перевірити'} розсікач${change ? ' під час зупинки з відкритими байпасами' : ''} · ${next?.color === 'yellow-green' ? 'смугастий' : 'звичайний'}`);
    if (r.modeChange) setupNotes.push('Змінити режим екструдерів');
    if (r.matrixChange) setupNotes.push('Змінити матрицю');
    if (r.cableChange) setupNotes.push(`Зміна ${thread ? 'нитки' : 'жили'} · ${drumTitle(next)}`);
    const stepNotes = state.dyeSlots.some(Boolean) && currentSteps.length ? `<div class="dye-cues"><b>На цей барабан</b>${currentSteps.map(step => `<p>${esc(description(step, false))}.</p>`).join('')}${nextSteps.some(step => step.kind === 'load' || r.events.some(event => event.extruder === step.extruder)) ? `<b>Підготувати далі</b>${nextSteps.filter(step => step.kind === 'load' || r.events.some(event => event.extruder === step.extruder)).map(step => `<p>${esc(description(step, true))}.</p>`).join('')}` : ''}<small>Перевір активний відсік на установці.</small></div>` : '';
    const currentClass = classChange(drum, index);
    const context = [currentClass, drum.name].filter(Boolean).map(esc).join(' · ');
    const upcoming = change && next ? `<span class="wire-label">→ ${swatch(next.color)}${esc(streamLabel(next))}</span>` : '';
    panel.innerHTML = `
      <div class="player-top">
        <button type="button" data-player="previous" aria-label="Попередній барабан" ${index === 0 ? 'disabled' : ''}>←</button>
        <span>Барабан ${index + 1} / ${state.drums.length}</span>
        <button type="button" data-player="next" aria-label="Наступний барабан" ${index === state.drums.length - 1 ? 'disabled' : ''}>→</button>
        ${statusButton(drum, true)}
      </div>
      <div class="player-title">
        <h2>${journal == null ? '' : `<span title="Номер у журналі">№${journal}</span> `}${esc(title)}</h2>
        <button type="button" class="text-action" data-player="edit" aria-haspopup="dialog">Редагувати</button>
        <div class="wire-path"><span class="wire-label">${thread ? '' : swatch(drum.color)}${esc(streamLabel(drum))}</span>${upcoming}${drum.material ? `<small>${esc(drum.material)}</small>` : ''}</div>
        ${context ? `<p class="quiet">${context}</p>` : ''}
      </div>
      <div class="player-run">
      <div class="player-target">
        <div><span>Довжина кабелю</span><strong>${fmt(number(drum.length))} <small>м</small></strong></div>
        <div><span>На екрані</span><strong>${screen} <small>м</small></strong></div>
      </div>
      ${change ? changeButton(r.leads, r.length, state.rules.bath, 'player', r) : ''}
      ${!change && r.setupChange && !r.errors.length ? `<p class="change-note">${r.target > 0 ? 'Зупинка на ' + screen + ' м' : 'Уточни зупинку'}</p>` : ''}
      ${change ? `<div class="player-restart">
        <label>Показ після запуску, м<input data-restart-counter inputmode="numeric" autocomplete="off" maxlength="15" value="${esc(restartCounters.get(drum.id) ?? '')}" placeholder="Коли колір якісний"></label>
        <div><span>Перекидання · +170 м</span><strong><output data-restart-target aria-live="polite">—</output> <small>м</small></strong></div>
      </div>` : ''}
      ${r.splice?.spliceCount && !r.errors.length ? `<p>На лейбл <b data-splice-label>${esc(r.splice.label)}</b></p>` : ''}
      ${r.coiling && !r.errors.length && r.production.waste ? `<p>Бухтовка · додатково <b>+${fmt(r.production.waste)} м</b></p>` : ''}
      </div>
      <div class="player-settings">
      <div class="player-grid">
        ${metric('Швидкість', value('workingSpeed'), 'м/хв', info.sources?.workingSpeed)}
        ${metric('Шнек №1', value('extruder1'), 'об/хв', info.sources?.extruder1)}
        ${thread ? '' : metric('Шнек №2', info.mode === 'single' ? 'Вимкнено' : value('extruder2'), info.mode === 'single' ? '' : 'об/хв', info.sources?.extruder2)}
        ${thread ? '' : metric('Розсікач', splitter)}
        ${thread ? '' : metric('SIKORA · жила', value('sikoraWire'), 'мм', info.sources?.sikoraWire) + metric('SIKORA · ізол.', value('sikoraOuter'), 'мм', info.sources?.sikoraOuter)}
        ${metric('Дорн', value('dorn'), toolUnit, info.sources?.dorn)}${metric('Матриця', value('matrix'), toolUnit, info.sources?.matrix)}
        ${r.coiling && !r.errors.length ? metric('Бухтовка', fmt(r.production.coils) + ' × ' + fmt(r.production.size) + ' м') : ''}
      </div>
      ${!thread && dye?.valid ? `<p class="player-dye">Барвник №1 · ${esc(dye.first)}${info.mode === 'dual' ? ' / №2 · ' + esc(dye.second) : ''}</p>` : ''}
      </div>
      ${setupNotes.length ? `<p class="change-note">${setupNotes.map(esc).join(' · ')}</p>` : ''}
      ${warnings.size ? `<div class="notices">${[...warnings].map(w => `<p>${esc(w)}</p>`).join('')}</div>` : ''}
      ${drumStatus(drum) === 'done' ? '<button type="button" class="text-action" data-player="report">Фактичні значення</button>' : ''}
      <div class="player-actions">
        <button type="button" class="secondary" data-player="info">Налаштування</button>
        <button type="button" class="primary" data-player="control">Контроль і журнал</button>
      </div>
      <details class="player-instructions">
        <summary>Інструкція й деталі</summary>
        ${instructions(drum, index, r)}${stepNotes}
        ${!thread && !r.errors.length ? `<p class="quiet">Жили на барабан · ${fmt(number(drum.length) / 1000, 3)} км${esc(classLabel(drum))}</p>` : ''}
        <p class="quiet">≈ Орієнтовне значення · — дані відсутні</p>
      </details>`;
    refreshRestart(panel, drum.id);
  }
  function controlFor(id, afterSave) {
    const index = state.drums.findIndex(drum => drum.id === id);
    if (index < 0) return;
    const drum = state.drums[index];
    openControl(drum, setup(drum), numbering.get(id), nextDrum(index), () => {
      renderOutputs();
      afterSave?.();
    });
  }
  function refreshRestart(panel, drumId) {
    const input = panel.querySelector('[data-restart-counter]'), output = panel.querySelector('[data-restart-target]');
    if (!input || !output) return;
    const target = restartTarget(input.value);
    input.setAttribute('aria-invalid', String(target === null && Boolean(input.value.trim())));
    output.textContent = target === null ? '—' : fmt(target);
    restartCounters.set(drumId, input.value);
  }
  $('drum-player').addEventListener('input', event => {
    if (event.target.matches('[data-restart-counter]') && playerId) refreshRestart($('drum-player'), playerId);
  });
  $('drum-player').addEventListener('click', event => {
    const button = event.target.closest('[data-player]');
    if (!button || button.disabled) return;
    const index = state.drums.findIndex(drum => drum.id === playerId);
    if (index < 0) return;
    if (button.dataset.player === 'report') return report(state.drums[index]);
    if (button.dataset.player === 'edit') return openEditor(index);
    if (button.dataset.player === 'cycle-status') return cycleStatus(index, true);
    if (button.dataset.player === 'info') return onCableInfo?.(state.drums[index]);
    if (button.dataset.player === 'first-change' && index >= 0) return editFirstChange(index);
    if (button.dataset.player === 'control') return controlFor(playerId);
    const next = index + (button.dataset.player === 'next' ? 1 : -1);
    if (next < 0 || next >= state.drums.length) return;
    selectDrum(next);
    const preferred = panel.querySelector(`[data-player="${button.dataset.player}"]:not(:disabled)`);
    (preferred ?? panel.querySelector('[data-player="cycle-status"]'))?.focus({ preventScroll: true });
  });
  function selectDrum(i) {
    playerId = state.drums[i].id;
    renderPlayer();
    queue.querySelectorAll('[aria-current]').forEach((node, row) => node.setAttribute('aria-current', String(row === i)));
    setPane('player');
    if (window.matchMedia?.('(max-width: 959px)').matches) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      panel.querySelector('.player-top button:not(:disabled)')?.focus({ preventScroll: true });
    } else revealSelection();
  }
  function renderQueue() {
    transitions = localTransitions();
    setupCache.clear(); numbering = journalNumbers(state.drums, state.journalLast);
    renderSummary(); renderPlayer(); setPane(activePane);
    queue.innerHTML = state.drums.map(cardMarkup).join('') ||
      `<div class="empty-queue"><h2>Черга порожня</h2><p>Підготуй завдання або додай один барабан.</p>
        ${state.clearedPlan ? '<button type="button" class="secondary" data-undo-clear>Повернути очищену чергу</button>' : ''}
        ${state.jobs.some(job => job.lengthsText) ? '<button class="secondary" type="button" data-generate-queue>Скласти із завдання</button>' : ''}</div>`;
  }
  function renderOutputs() {
    renderQueue();
    if (draft && editDialog.open) previewDraft();
  }
  function previewDraft() {
    const { drum, index } = draft;
    const error = editor.querySelector('[data-editor-error]');
    if (error) error.textContent = '';
    const output = editor.querySelector('[data-output]');
    if (output) output.innerHTML = productionDetails(drum, result(drum, index));
  }
  function render() {
    $('plan-title').textContent = 'План барабанів';
    renderJobs(); renderQueue();
    revealSelection();
  }
  function snapshot(reason) {
    return copy({ drums: state.drums, planJobs: state.planJobs, manualOrder: state.manualOrder, reason });
  }
  function savePrevious(reason = 'edit') { state.previousPlan = snapshot(reason); }
  function reordered(id, targetIndex, focus = false) {
    const from = state.drums.findIndex(d => d.id === id);
    if (from < 0 || from === targetIndex) return;
    savePrevious(); state.drums = moveDrum(state.drums, id, targetIndex); state.manualOrder = true;
    persist(); renderQueue(); haptic();
    $('plan-live').textContent = `Барабан ${from + 1} переміщено на позицію ${targetIndex + 1}.`;
    if (focus) queue.querySelector(`[data-drum="${window.CSS.escape(id)}"] [data-drag-handle]`)?.focus();
  }
  function generate() {
    const planned = scheduleJobs(state.jobs, state.drums, { slots: state.dyeSlots, previousJobs: state.planJobs });
    if (planned.errors.length) { $('job-message').textContent = planned.errors.join('\n'); return; }
    savePrevious(); state.drums = planned.drums; state.planJobs = copy(state.jobs); state.planDirty = false; state.manualOrder = false;
    playerId = null;
    activePane = 'player';
    persist(); renderQueue(); builder.open = false;
    $('job-message').textContent = '';
    if (planned.warnings?.length) toast(planned.warnings.join(' '));
    setPane('player', true);
    revealSelection();
    haptic();
  }
  function updateJob(event) {
    const card = event.target.closest('[data-job]');
    if (!card) return;
    const job = state.jobs.find(j => j.id === card.dataset.job), field = event.target.dataset.jobField;
    if (field === 'lengthsText' && event.target.value.includes('*')) {
      const { selectionStart, selectionEnd, selectionDirection } = event.target;
      event.target.value = event.target.value.replaceAll('*', '×');
      if (selectionStart !== null && selectionStart !== undefined) event.target.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    }
    if (event.target.dataset.jobColor) {
      const color = event.target.dataset.jobColor;
      if (event.target.checked && !job.colors.includes(color)) job.colors.push(color);
      if (!event.target.checked) job.colors = job.colors.filter(c => c !== color);
      job.cores = job.colors.length;
    } else if (field === 'blackCount') {
      const n = Number(event.target.value);
      if (!Number.isInteger(n) || n < 1 || n > MAX_DRUMS) {
        event.target.value = job.colors.filter(c => c === 'black').length;
        $('job-message').textContent = 'Кількість чорних жил має бути від 1 до ' + MAX_DRUMS;
        return;
      }
      const start = job.colors.indexOf('black');
      job.colors = job.colors.filter(c => c !== 'black');
      job.colors.splice(start, 0, ...Array(n).fill('black'));
      job.cores = job.colors.length;
    } else if (field) {
      if (field === 'urgent' || field === 'coiling') job[field] = event.target.checked;
      else if (['section', 'batchSize'].includes(field)) job[field] = number(event.target.value);
      else if (field === 'idealColor' || field === 'marking') job[field] = event.target.checked;
      else if (field === 'material') { if (materialOf(event.target.value)) job.material = event.target.value; else delete job.material; }
      else if (field === 'coreClass') { if (coreClass(event.target.value)) job.coreClass = coreClass(event.target.value); else delete job.coreClass; }
      else job[field] = event.target.value;
      if (field === 'cableId') { const cable = optionFor(job.cableId); if (!cable.sections.includes(Number(job.section))) job.section = cable.sections[0];
        const mode = preference(state, job.cableId).mode; if (mode) job.mode = mode; else delete job.mode;
        if (isThread(job.cableId)) { job.cores = 1; job.colors = ['white']; job.urgent = false; delete job.coreClass; }
        else if (job.cores === 1 && JSON.stringify(job.colors) === JSON.stringify(['white'])) { job.cores = 3; job.colors = palette.slice(0, 3); }
      }
      job.cores = job.colors.length;
    } else return;
    state.planDirty = true; persist(); $('job-message').textContent = '';
    if (field === 'cableId' || event.target.dataset.jobColor === 'black') renderJobs();
    else card.querySelector('[data-job-total]').textContent = jobTotal(job);
    renderSummary();
  }
  $('jobs').addEventListener('input', updateJob);
  $('jobs').addEventListener('click', event => {
    const button = event.target.closest('[data-job-action]'); if (!button) return;
    const i = state.jobs.findIndex(j => j.id === button.closest('[data-job]').dataset.job);
    if (button.dataset.jobAction === 'remove' && state.jobs.length > 1) {
      if (!window.confirm('Прибрати провід із завдання?')) return;
      state.jobs.splice(i, 1);
    }
    else { const next = i + (button.dataset.jobAction === 'up' ? -1 : 1); if (next >= 0 && next < state.jobs.length) [state.jobs[i], state.jobs[next]] = [state.jobs[next], state.jobs[i]]; }
    state.planDirty = true; persist(); renderJobs(); renderSummary();
  });
  $('add-job').addEventListener('click', () => {
    if (state.jobs.length >= 50) return toast('У завданні вже 50 проводів.');
    state.jobs.push(state.jobs.length ? duplicateJob(state.jobs.at(-1)) : newJob(state.cableId, state.section, { ...preference(state, state.cableId), ...(isThread(state.cableId) ? { finalDiameter: String(state.finalDiameter ?? '') } : {}) })); state.planDirty = true; persist(); renderJobs(); renderSummary();
    $('jobs').querySelector('[data-job]:last-child [data-job-field="lengthsText"]')?.focus();
  });
  $('generate-plan').addEventListener('click', generate);
  $('restore-plan-order').addEventListener('click', () => {
    savePrevious(); state.drums = recommendOrder(state.drums, { slots: state.dyeSlots }); state.manualOrder = false; persist(); renderQueue(); haptic();
  });
  function restoreQueue(cleared = false) {
    const previous = cleared ? state.clearedPlan : state.previousPlan;
    if (!previous) return;
    if (cleared && state.drums.length && !window.confirm('Замінити поточну чергу очищеною? Поточну можна буде повернути через «Скасувати дію».')) return;
    state.previousPlan = cleared && state.drums.length ? snapshot('edit') : null;
    if (cleared) state.clearedPlan = null;
    state.drums = previous.drums; state.planJobs = previous.planJobs; state.manualOrder = previous.manualOrder;
    state.planDirty = JSON.stringify(state.jobs) !== JSON.stringify(state.planJobs);
    persist(); renderQueue(); toast(previous.reason === 'clear' ? 'Чергу повернуто.' : 'Дію скасовано.');
  }
  function syncSelection() {
    const changed = syncPlannerSelection(state);
    if (changed) persist();
    return changed;
  }
  for (const id of ['undo-plan', 'undo-menu']) $(id).addEventListener('click', () => restoreQueue());
  $('restore-cleared-plan').addEventListener('click', () => restoreQueue(true));
  $('clear-plan').addEventListener('click', () => {
    if (!state.drums.length || !window.confirm('Очистити всю чергу? Завдання залишиться.')) return;
    state.clearedPlan = snapshot('clear'); state.previousPlan = null;
    state.drums = []; state.planJobs = []; state.manualOrder = false; state.planDirty = false;
    persist(); renderQueue(); toast('Чергу очищено.');
  });
  $('add-drum').addEventListener('click', () => {
    if (state.drums.length >= MAX_DRUMS) return toast(`У плані вже ${MAX_DRUMS} барабанів.`);
    openEditor(state.drums.length, { id: crypto.randomUUID(), jobId: '', cableId: state.cableId, section: state.section, color: state.color, length: '15000', name: '', breakdowns: '', status: 'queued', ...preference(state, state.cableId), ...(isThread(state.cableId) ? { finalDiameter: String(state.finalDiameter ?? '') } : {}) });
  });
  editor.addEventListener('input', event => {
    const card = event.target.closest('[data-drum]'), field = event.target.dataset.field;
    if (!card || !field) return;
    if (!draft || draft.drum.id !== card.dataset.drum) return;
    const { drum } = draft;
    drum[field] = field === 'section' ? Number(event.target.value) : field === 'coiling' ? event.target.value === 'true' : event.target.value;
    if (field === 'breakdowns') delete drum.joints;
    if (field === 'material' && !materialOf(drum.material)) delete drum.material;
    if (field === 'color' && drum.color !== 'black') delete drum.coreNumber;
    if (field === 'coreClass') { if (coreClass(event.target.value)) drum.coreClass = coreClass(event.target.value); else delete drum.coreClass; }
    if (field === 'mode' && !['single', 'dual'].includes(drum.mode)) delete drum.mode;
    if (field === 'cableId') {
      const cable = optionFor(drum.cableId); if (!cable.sections.includes(drum.section)) drum.section = cable.sections[0];
      const select = card.querySelector('[data-field="section"]'); select.innerHTML = sections(drum.cableId, drum.section);
      select.closest('label').hidden = isThread(drum.cableId);
      card.querySelector('[data-diameter-picker]').hidden = !isThread(drum.cableId);
      card.querySelector('[data-color-picker]').hidden = isThread(drum.cableId);
      card.querySelector('[data-class-picker]').hidden = isThread(drum.cableId);
      if (isThread(drum.cableId)) delete drum.coreClass;
      card.querySelector('[data-field="coreClass"]').value = String(coreClass(drum.coreClass) ?? '');
    }
    if (field === 'cableId' || field === 'color') card.querySelector('[data-mode-picker]').hidden = !modePicker(drum);
    previewDraft();
  });
  function report(drum) {
    onCompleted?.(drum, setup(drum), numbering.get(drum.id));
  }
  function cycleStatus(i, fromPlayer = false) {
    const drum = state.drums[i], desired = nextDrumStatus(drum), assigned = journalNumbers(state.drums, state.journalLast).get(drum.id);
    savePrevious('status'); state.drums = setDrumStatus(state.drums, drum.id, desired);
    const updated = state.drums.find(row => row.id === drum.id);
    if (desired === 'queued') delete updated.journalNumber;
    else if (assigned != null) updated.journalNumber = assigned;
    if (desired === 'active' || fromPlayer) playerId = drum.id;
    persist(); renderQueue(); haptic();
    $('plan-live').textContent = `${drumTitle(drum)}, ${streamLabel(drum)}: ${statusLabels[desired].toLowerCase()}.`;
    const target = fromPlayer ? panel.querySelector('[data-player="cycle-status"]') :
      queue.querySelector(`[data-drum="${window.CSS.escape(drum.id)}"] [data-action="cycle-status"]`);
    target?.focus({ preventScroll: true });
    if (desired === 'done') report(updated);
  }
  function drumAction(event) {
    if (event.target.closest('[data-generate-queue]')) { prepare(); generate(); return; }
    if (event.target.closest('[data-undo-clear]')) return restoreQueue(true);
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    const id = button.closest('[data-drum]').dataset.drum;
    const i = state.drums.findIndex(d => d.id === id);
    const action = button.dataset.action;
    if (draft?.drum.id === id && editDialog.open) {
      const { drum, added } = draft;
      const changed = added || JSON.stringify(drum) !== JSON.stringify(state.drums[i]);
      if (action === 'save') {
        if (!added && i < 0) return;
        if (!changed) return editDialog.close();
        const error = editor.querySelector('[data-editor-error]');
        const invalid = message => {
          error.textContent = message;
          error.scrollIntoView({ block: 'nearest' });
        };
        const length = number(drum.length);
        if (!Number.isSafeInteger(length) || length <= 0) return invalid('Вкажи довжину в цілих метрах.');
        if (isThread(drum.cableId) && drum.finalDiameter && !(number(drum.finalDiameter) > 0)) return invalid('Перевір діаметр.');
        const errors = result(drum, draft.index).errors;
        if (errors.length) return invalid(errors[0]);
        savePrevious();
        if (added) { state.drums.push(drum); playerId = id; }
        else state.drums[i] = drum;
        state.manualOrder = true;
        editDialog.close(); persist(); renderQueue();
        if (added) selectDrum(state.drums.length - 1);
        return;
      }
      if (changed && action !== 'remove') {
        const output = editor.querySelector('[data-editor-error]');
        output.textContent = 'Збережи зміни кнопкою «Готово» або скасуй їх перед іншою дією.';
        return;
      }
    }
    if (i < 0) return;
    if (action === 'cycle-status') return cycleStatus(i);
    if (action === 'select') return selectDrum(i);
    if (action === 'edit') return openEditor(i);
    if (action === 'remove' && !window.confirm('Прибрати барабан із черги?')) return;
    if (editDialog.open) editDialog.close();
    if (action === 'info') return onCableInfo?.(state.drums[i]);
    if (action === 'remove') {
      savePrevious(); state.drums.splice(i, 1); state.manualOrder = true; persist(); renderQueue();
    } else if (action === 'up' || action === 'down') {
      const target = neighborIndex(i, action === 'up' ? -1 : 1);
      if (target >= 0) reordered(state.drums[i].id, target, true);
    }
  }
  queue.addEventListener('click', drumAction);
  editor.addEventListener('click', drumAction);
  $('drums').addEventListener('keydown', event => {
    if (!event.target.matches('[data-drag-handle]') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const id = event.target.closest('[data-drum]').dataset.drum, i = state.drums.findIndex(d => d.id === id);
    const next = neighborIndex(i, event.key === 'ArrowUp' ? -1 : 1);
    if (next >= 0 && next < state.drums.length) reordered(id, next, true);
  });
  function markDrop() {
    if (!drag?.started) return;
    $('drums').querySelectorAll('.drop-before,.drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
    const cards = [...$('drums').querySelectorAll('[data-drum]')];
    const element = document.elementFromPoint(drag.x, drag.y)?.closest('[data-drum]');
    const hovered = cards.includes(element) ? element : null;
    const card = hovered ?? cards.find(el => el.getBoundingClientRect().bottom > drag.y) ?? cards.at(-1);
    if (!card) return;
    const rect = card.getBoundingClientRect(), index = state.drums.findIndex(d => d.id === card.dataset.drum), after = drag.y > rect.top + rect.height / 2;
    const insertion = index + (after ? 1 : 0);
    drag.target = Math.max(0, Math.min(state.drums.length - 1, insertion - (drag.from < insertion ? 1 : 0)));
    if (drag.target !== drag.from) card.classList.add(after ? 'drop-after' : 'drop-before');
    if (drag.preview) {
      drag.preview.style.left = `${Math.max(8, Math.min(window.innerWidth - drag.preview.offsetWidth - 8, drag.x))}px`;
      drag.preview.style.top = `${Math.max(drag.preview.offsetHeight + 8, drag.y - 12)}px`;
      drag.preview.querySelector('small').textContent = `Позиція ${drag.from + 1} → ${drag.target + 1}`;
    }
  }
  function scrollDrag() {
    if (!drag?.started) return;
    const inner = queue.scrollHeight > queue.clientHeight;
    const rect = queue.getBoundingClientRect();
    const top = inner ? Math.max(rect.top, 0) : 0;
    const bottom = inner ? Math.min(rect.bottom, window.innerHeight) : window.innerHeight;
    const edge = Math.min(65, (bottom - top) / 4);
    const delta = drag.y < top + edge ? drag.y - top - edge : drag.y > bottom - edge ? drag.y - bottom + edge : 0;
    if (delta) {
      const amount = Math.sign(delta) * Math.min(18, Math.ceil(Math.abs(delta) / 4));
      if (inner) queue.scrollTop += amount;
      else window.scrollBy(0, amount);
      markDrop();
    }
    scrollFrame = window.requestAnimationFrame(scrollDrag);
  }
  function cancelDrag() {
    if (scrollFrame !== null) window.cancelAnimationFrame(scrollFrame);
    scrollFrame = null;
    $('drums').querySelectorAll('.is-dragging,.drop-before,.drop-after').forEach(el => el.classList.remove('is-dragging', 'drop-before', 'drop-after'));
    const previous = drag; drag = null;
    previous?.preview?.remove();
    if (previous?.handle.hasPointerCapture(previous.pointer)) previous.handle.releasePointerCapture(previous.pointer);
  }
  $('drums').addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-drag-handle]');
    if (!handle || event.button !== 0 || drag) return;
    event.preventDefault(); handle.focus({ preventScroll: true });
    const card = handle.closest('[data-drum]'), from = state.drums.findIndex(d => d.id === card.dataset.drum);
    drag = { id: card.dataset.drum, from, target: from, handle, card, pointer: event.pointerId, x: event.clientX, y: event.clientY, startY: event.clientY, started: false };
    handle.setPointerCapture(event.pointerId);
  });
  $('drums').addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.started && Math.abs(drag.y - drag.startY) > 5) {
      drag.started = true; drag.card.classList.add('is-dragging');
      const drum = state.drums[drag.from], preview = document.createElement('div');
      preview.className = 'drag-preview'; preview.setAttribute('aria-hidden', 'true');
      preview.innerHTML = `${isThread(drum.cableId) ? '' : swatch(drum.color)}<span><b>${esc(drumTitle(drum))}</b><small></small></span>`;
      document.body.append(preview); drag.preview = preview;
      haptic(); scrollDrag();
    }
    markDrop();
  });
  $('drums').addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { id, target, started } = drag;
    cancelDrag();
    if (!started) return;
    // Keep the captured node mounted through touchend. Removing it inside
    // pointerup can cause Chromium to swallow the next tap.
    if (event.pointerType === 'touch') window.requestAnimationFrame(() => reordered(id, target, true));
    else reordered(id, target, true);
  });
  $('drums').addEventListener('pointercancel', cancelDrag);
  $('drums').addEventListener('lostpointercapture', () => { if (drag) cancelDrag(); });
  document.addEventListener('keydown', event => { if (drag && event.key === 'Escape') { event.preventDefault(); cancelDrag(); } });
  window.addEventListener('blur', cancelDrag);
  // Build the full sheet only for print. Screen rows never own a copy of
  // every editor, option list and set of instructions.
  window.addEventListener('beforeprint', () => {
    if ($('view-plan').hidden) return;
    $('print-drums').innerHTML = `<h2>План барабанів</h2>${resourcesText().map(line => `<p>${esc(line)}</p>`).join('')}` +
      state.drums.map((d, i) => {
        const r = result(d, i), info = setup(d), journal = numbering.get(d.id);
        const v = key => `${info.sources?.[key] === 'forecast' ? '≈' : ''}${esc(info.effective?.[key] ?? '—')}`;
        const restart = restartTarget(restartCounters.get(d.id));
        return `<article><h3>${journal == null ? i + 1 : '№' + journal} · ${esc(drumTitle(d))} · ${esc(streamLabel(d))} · ${fmt(d.length)} м · ${statusLabels[drumStatus(d)]}</h3>
          <p>${esc(d.name)} ${esc(d.material)} ${d.marking ? 'Маркування · до 150 м/хв' : ''} ${v('workingSpeed')} м/хв · №1 ${v('extruder1')} / №2 ${info.mode === 'single' ? 'вимкнено' : v('extruder2')} об/хв · ${isThread(d.cableId) ? '' : 'SIKORA ' + v('sikoraWire') + ' / ' + v('sikoraOuter') + ' мм · '}Дорн ${v('dorn')} мм · Матриця ${v('matrix')} мм</p>
          <p>На екрані <b>${r.target > 0 ? fmt(r.target) + ' м' : 'Уточни'}</b> ${r.transition && restart !== null ? ' · перекидання ' + fmt(restart) + ' м' : ''}</p>
          ${productionDetails(d,r)}${r.warnings.concat(info.warnings ?? [],info.speedWarning || [], docentoAdvice(info.material, info.effective?.extruder1) || []).map(w => `<p>${esc(w)}</p>`).join('')}
          ${instructions(d,i,r)}</article>`;
      }).join('');
  });
  window.addEventListener('afterprint', () => { $('print-drums').innerHTML = ''; });
  return { render, renderQueue, renderOutputs, backToDrum, controlFor, result, transitionText, setup, drumTitle, syncSelection, resourcesText, journalNumber: drum => journalNumbers(state.drums, state.journalLast).get(drum.id) };
}
