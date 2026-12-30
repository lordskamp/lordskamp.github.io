import { initReports } from './reports.js?v=67';
import { openTechnology, download, comparison } from './technology-ui.js?v=67';
import { initPhotoImport } from './photo-ui.js?v=67';
import { CATALOG_CABLES as CABLES, CATALOG_BASES as RECIPES, optionFor, selectionFor, baseFor, recipeIdFor } from './catalog-base.js?v=67';
import { COLORS, DEFAULT_RULES, number, fmt, colorName } from './core.js?v=61';
import { createPlannerUI, restorePlanner } from './plan-ui.js?v=67';
import { drumStatus } from './planner.js?v=67';
import { initTelegram, haptic, openSource, setBackHandler } from './telegram.js?v=59';
import { FIELDS, catalogArchive, cachedCatalog, loadCatalog, api } from './store.js?v=67';
import { setupFor, tableSetups, metricValues, VALUE_LABELS } from './setup-data.js?v=67';
import { SOURCE_ANNOTATIONS } from './reference-data.js?v=59';
import { initSplicePlanner } from './splice-ui.js?v=61';
import { inferMeasurementMode, measurementRecords, measurementSignature, refreshPendingMeasurements } from './measurement-input.js?v=67';
import { SPEED_STORAGE, speedLimit, speedSetup, retainWorkingSpeed } from './speed-override.js?v=67';
import { createLineEditor } from './line-editor.js?v=67';
import { runKey } from './line-run.js?v=67';
import { applyMarkingSpeed } from './marking.js?v=67';
import { modeFor } from './pv3-modes.js?v=59';
import { leadBasis } from './color-lead.js?v=67';
import { setupLeads, changeButton, editColorRun, colorSources } from './color-change-ui.js?v=67';
import { docentoAdvice, materialOf, materialOptions } from './materials.js?v=67';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const STORAGE = 'zavod-workbook-v1';
const DRAFT = 'zavod-measurement-draft-v1';
const DRAFTS = 'zavod-measurement-drafts-v3';
const LEGACY_DRAFTS = 'zavod-measurement-drafts-v2';
const RULES = [['bath', 'У ванні, м'], ['reserve', 'Запас до перекидання, м'], ['lead2', 'Барвник №2 — за, м'], ['lead1', 'Барвник №1 — за до зупинки, м']];
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
const cableLabel = id => optionFor(id)?.label ?? id;
const isThread = id => optionFor(id)?.coreKind === 'thread';
const productLabel = (id, section, diameter) => `${cableLabel(id)}${isThread(id) ? number(diameter) > 0 ? ` Ø${fmt(number(diameter), 3)} мм` : '' : ` ${fmt(section)} мм²`}`;
const colorLabel = id => id === 'all' ? '' : colorName(id);
const date = value => value ? new Date(value).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' }) : '';
const cableOptions = () => CABLES.map(row => `<option value="${row.id}">${esc(row.label)}</option>`).join('');
const colorOptions = selected => COLORS.map(row => `<option value="${row.id}" ${row.id === selected ? 'selected' : ''}>${esc(row.label)}</option>`).join('');
const sectionOptions = id => CABLES.find(row => row.id === id).sections.map(value => `<option value="${value}">${isThread(id) ? 'Нитка' : fmt(value)}</option>`).join('');

function restore() {
  const state = { version: 1, cableId: optionFor('vvgng-p').id, section: 1.5, color: 'blue', finalDiameter: '', modePreferences: {}, setupExtruderModes: {}, rules: { ...DEFAULT_RULES }, overrides: {}, currentTarget: '15000', drums: ['blue', 'brown', 'yellow-green'].map((color, i) => ({ id: `drum-${i}`, color, length: '15000', name: '', breakdowns: '' })) };
  const saved = read(STORAGE);
  if (saved?.version !== 1) { restorePlanner(null, state); return state; }
  const cable = selectionFor(saved.cableId, saved.section);
  if (cable) { state.cableId = cable.id; state.section = cable.sections.includes(Number(saved.section)) ? Number(saved.section) : cable.sections[0]; }
  if (COLORS.some(row => row.id === saved.color)) state.color = saved.color;
  state.finalDiameter = String(saved.finalDiameter ?? '').slice(0, 12);
  for (const [id, mode] of Object.entries(saved.setupExtruderModes ?? {})) if (CABLES.some(cable => cable.id === id) && ['single', 'dual'].includes(mode)) state.setupExtruderModes[id] = mode;
  for (const [id, mode] of Object.entries(saved.modePreferences ?? {})) if (CABLES.some(cable => cable.id === id) && ['single', 'dual'].includes(mode)) state.modePreferences[id] = mode;
  for (const [key] of RULES) if (Number.isInteger(number(saved.rules?.[key])) && number(saved.rules[key]) >= 0) state.rules[key] = number(saved.rules[key]);
  if (saved.overrides && typeof saved.overrides === 'object') state.overrides = saved.overrides;
  if (typeof saved.currentTarget === 'string') state.currentTarget = saved.currentTarget.slice(0, 20);
  if (typeof saved.colorLength === 'string') state.colorLength = saved.colorLength.slice(0, 12);
  state.material = materialOf(saved.material);
  restorePlanner(saved, state);
  return state;
}
const state = restore();
let catalog = cachedCatalog();
let view = 'setup', toastTimer, syncing = false, catalogRequest = null, authorized = false, authenticating = false;
let formReady = false, formMode = null, formDraftContext = null, expectedRevision = 0, pendingSave = null, journal = [], nextJournal = null, busy = false;
let deletedMeasurement = null, measurementDirty = false;
function allowReplacement() {
  return !measurementDirty || window.confirm('Замінити незбережені значення у формі?');
}
let setupFromPlan = false, setupPlanMarking = false, planDrum = null;
const planLocked = () => planDrum && (drumStatus(planDrum) !== 'queued' || planDrum.idealColor || ['black','yellow-green'].includes(planDrum.color));
const savedSpeeds = read(SPEED_STORAGE);
const localSpeeds = savedSpeeds && typeof savedSpeeds === 'object' && !Array.isArray(savedSpeeds) ? savedSpeeds : {};
let speedEditContext = null;
let currentLead = [];
const selectedMaterial = () => materialOf(planDrum ? planDrum.material : state.material);
const lineEditor = createLineEditor({ write, date, productLabel, toast, onChange(key, action) {
  delete localSpeeds[key];
  if (action !== 'apply') write(SPEED_STORAGE, localSpeeds);
  renderSetup(); haptic();
} });
const localSetup = (cableId, section, color, finalDiameter, mode, allowColorOverride = false, coreClass, material, marking = false) => {
  const preferred = mode ?? (allowColorOverride ? 'dual' : undefined);
  const original = setupFor(cableId, section, catalog, color, { finalDiameter, coreClass, material, mode: allowColorOverride ? preferred : preferred ? modeFor(optionFor(cableId), color, preferred) : undefined, allowColorOverride });
  const base = lineEditor.apply(original, marking), selected = localSpeeds[runKey(base,marking)];
  return selected == null ? base : retainWorkingSpeed(base, selected);
};
const setup = () => applyMarkingSpeed(localSetup(state.cableId, state.section, planDrum?.color ?? 'blue', state.finalDiameter, planDrum?.mode ?? state.setupExtruderModes[state.cableId] ?? 'dual', true, planDrum?.coreClass, selectedMaterial(), setupPlanMarking), setupFromPlan && setupPlanMarking);
const recipe = color => {
  const result = setup(color);
  return { ...result.stored, ...result.effective, color: planDrum?.color ?? 'blue', mode: result.mode, maxSpeed: result.effective.workingSpeed, optionId: result.option.id, finalDiameter: result.finalDiameter, noDye: result.noDye };
};
const display = value => typeof value === 'string' && number(value) === null ? esc(value) : fmt(value);
const persist = () => { if (!write(STORAGE, state)) toast('План не зберігся на пристрої. Скопіюй його перед закриттям.'); };
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500); }
initSplicePlanner({ toast, initialDraft: read(STORAGE)?.splicePlan });
const reports = initReports({ toast, esc, productLabel, date, syncCatalog, showJournal, read, write });
const planner = createPlannerUI({ onCompleted: reports.open, state, getSetup: localSetup, persist, toast, haptic, onCableInfo: drum => {
  state.cableId = drum.cableId; state.section = drum.section; state.color = drum.color;
  planDrum = { ...drum, mode: planner.setup(drum).mode };
  if (isThread(drum.cableId)) state.finalDiameter = String(drum.finalDiameter ?? '');
  setupFromPlan = true; setupPlanMarking = drum.marking === true; persist(); renderSelectors(); showView('setup');
} });

function syncBackHandler() {
  const modal = document.querySelector('dialog[open]');
  if (modal) setBackHandler(() => modal.close());
  else if (view === 'setup') setBackHandler(setupFromPlan ? () => showView('plan') : null);
  else setBackHandler(() => {
    if (view === 'plan' && planner.backToDrum()) return;
    showView('setup');
  });
}
const dialogObserver = new window.MutationObserver(syncBackHandler);
for (const dialog of document.querySelectorAll('dialog')) dialogObserver.observe(dialog, { attributeFilter: ['open'] });

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const root = document.documentElement;
  root.dataset.systemTheme = systemTheme.matches ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = window.getComputedStyle(root).getPropertyValue('--paper').trim();
}
systemTheme.addEventListener('change', applyTheme);
new window.MutationObserver(applyTheme).observe(document.documentElement, { attributeFilter: ['data-telegram-theme'] });
applyTheme();

function showView(next) {
  if (next === 'table' && view === 'setup') $('table-filter').value = state.cableId;
  const adminSetup = next === 'admin' ? setup() : null;
  view = next;
  if (next !== 'setup') { planDrum = null; setupFromPlan = false; setupPlanMarking = false; }
  for (const name of ['setup', 'plan', 'table', 'admin']) $('view-' + name).hidden = next !== name;
  document.querySelectorAll('[data-view]').forEach(button => button.toggleAttribute('data-active', button.dataset.view === next));
  syncBackHandler();
  if (next === 'setup') renderSetup();
  if (next === 'plan') { planner.syncSelection(); renderPlan(); }
  if (next === 'table') renderTable();
  if (next === 'admin') {
    $('visits-panel').open = false;
    void enterAdmin(adminSetup);
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
  const heading = $('view-' + next).querySelector('h1');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  haptic();
}
function renderSelectors() {
  $('cable').innerHTML = cableOptions(); $('cable').value = state.cableId;
  $('section').innerHTML = sectionOptions(state.cableId); $('section').value = String(state.section);
  $('section').closest('label').hidden = isThread(state.cableId);
  $('thread-diameter-picker').hidden = !isThread(state.cableId);
  $('color').closest('label').hidden = true;
  $('thread-final-diameter').value = state.finalDiameter;
  $('color').innerHTML = colorOptions(state.color);
}
const shortSource = { entered: 'Введено вручну', practical: 'Замір', reference: 'Карта', manual: 'Вручну', forecast: 'Прогноз', rule: 'Завдання' };

function renderSetup() {
  const info = setup(), r = recipe(), thread = isThread(state.cableId);
  const single = info.mode === 'single';
  renderColorChange(info);
  const label = $('cable').selectedOptions[0]?.textContent ?? '';
  $('cable').title = label;
  $('cable').closest('label').classList.toggle('wide', label.length > 8);
  const value = key => {
    const v = info.effective[key];
    const predicted = info.sources[key] === 'forecast' || key !== 'workingSpeed' && info.sources[key] === 'manual';
    const text = display(v);
    return `<strong class="readout${text.length > 4 ? ' long' : ''}">${predicted && v != null ? '<span class="estimate-mark" aria-label="Орієнтовно">≈</span>' : ''}${text}</strong>`;
  };
  const source = key => info.effective[key] == null ? 'Немає даних'
    : info.sources[key] === 'manual' && key !== 'workingSpeed' ? 'Перерахунок'
    : shortSource[info.sources[key]] ?? 'Уточнити';
  const warnings = new Set(info.warnings ?? []);
  if (info.speedWarning) warnings.add(info.speedWarning);
  const advice = docentoAdvice(info.material, info.effective.extruder1);
  if (advice) warnings.add(advice);
  if (thread && info.effective.extruder1 == null) warnings.add('Вкажи діаметр із завдання.');
  if (setupFromPlan && setupPlanMarking) warnings.add('Маркування · увімкни принтер. Швидкість до 150 м/хв.');
  if (info.sources.workingSpeed === 'forecast') warnings.add('Прогноз швидкості — перевір на лінії.');
  for (const key of single ? ['extruder1'] : ['extruder1', 'extruder2']) {
    const basis = number(info.forecast.rpmSpeedBasis?.[key]);
    if (info.lineRun && ['entered','practical'].includes(info.sources[key])) continue;
    if (!info.manualSpeed && info.forecast[key] != null && (!basis || basis !== number(info.effective.workingSpeed))) {
      warnings.add(`№${key.at(-1)} · ${basis ? 'прогноз для іншої швидкості, ' + fmt(basis) + ' м/хв.' : 'швидкість заміру невідома.'}`);
    } else if (info.sources[key] === 'forecast' && info.forecast.fieldConfidence?.[key] === 'low') {
      warnings.add(`№${key.at(-1)} · мало даних для прогнозу. Перевір на лінії.`);
    }
  }
  const flag = key => info.effective[key] == null ? 'Немає даних' : '';
  const rpm = n => {
    const key = 'extruder' + n, off = n === 2 && single;
    const action = info.sources[key] === 'entered' ? 'Вручну' : info.lineRun?.['rpm'+n] && info.sources[key] === 'practical' ? 'Мій замір' : 'Змінити';
    return `<button type="button" class="instrument" data-screw="${n}" ${off ? 'disabled' : 'aria-haspopup="dialog"'}>
      <span>Шнек №${n} <small>об/хв</small></span>
      ${off ? '<strong class="readout off">—</strong>' : value(key)}
      ${off ? '' : '<small><u>' + action + '</u></small>'}
    </button>`;
  };
  const dimension = (key, title) => {
    const icon = key === 'dorn' ? 'DORN' : key === 'matrix' ? 'MATRIX' : '';
    return `<div>${icon ? '<img src="./' + icon + '.svg" alt="" width="32" height="46">' : ''}<span>${title} <small>мм</small></span>${value(key)}</div>`;
  };
  const mode = thread ? 'Для джгута' : planLocked() ? 'За завданням' : '';
  const context = planDrum && !thread ? `<span class="wire-label"><i class="color-dot" data-color="${esc(planDrum.color)}" style="--swatch:${COLORS.find(c => c.id === planDrum.color)?.hex}" aria-hidden="true"></i>${esc(colorName(planDrum.color))}</span>` : '';
  $('values').innerHTML = `
    <div class="instrument-bar">
      <button type="button" id="toggle-extruder-2" class="extruder-toggle" aria-pressed="${!single}"
        aria-label="${single ? 'Увімкнути' : 'Вимкнути'} екструдер №2" ${mode ? 'disabled' : ''}>
        <i aria-hidden="true"></i> №2 · ${single ? 'Вимкнено' : 'Увімкнено'}${mode ? `<small>${mode}</small>` : ''}
      </button>
      ${context}<button type="button" class="text-action" data-dialog="source-details" aria-haspopup="dialog">Деталі</button>
    </div>
    <div class="production">
      ${rpm(1)}${thread ? '' : rpm(2)}
      <button type="button" class="instrument" id="edit-working-speed" aria-label="Змінити робочу швидкість, ${fmt(info.stages.working)} м/хв" aria-haspopup="dialog">
        <span>Робоча <small>м/хв</small></span>${value('workingSpeed')}
        <small>${flag('workingSpeed')}<u>Змінити</u></small>
      </button>
    </div>
    <div class="speed-stages"><span>Запуск <b>${fmt(info.stages.first)}</b> м/хв</span><span>Проміжна <b>${fmt(info.stages.second)}</b> м/хв</span></div>
    <section class="setup-geometry" aria-label="Розміри в міліметрах">
      ${thread ? '' : dimension('sikoraWire','SIKORA · жила') + dimension('sikoraOuter','SIKORA · ізоляція')}
      ${dimension('dorn','Дорн')}${dimension('matrix','Матриця')}
    </section>
    ${warnings.size ? `<div class="notices">${[...warnings].map(w => `<p>${esc(w)}</p>`).join('')}</div>` : ''}`;
  const comparisons = ['extruder1', ...(single ? [] : ['extruder2']), ...(thread ? [] : ['sikoraWire', 'sikoraOuter']), 'dorn', 'matrix', 'workingSpeed'].map(key => {
    const title = FIELDS.find(([field]) => field === (key === 'workingSpeed' ? 'maxSpeed' : key))?.[1];
    const values = key.startsWith('extruder') ? [
      ['Замір', info.practical[key], info.stored.fieldSources?.[key]?.speed ?? info.practical.workingSpeed],
      ['Прогноз', info.forecast[key], info.forecast.rpmSpeedBasis?.[key]],
      ['Карта', info.reference[key], info.reference.workingSpeed],
    ].map(([label, value, speed]) => `${label}${speed ? ' · ' + fmt(speed) + ' м/хв' : ''} <b>${display(value)}</b>`)
      : metricValues(info, key).filter(item => item.value != null).map(item => `${esc(item.label)} <b>${display(item.value)}</b>`);
    const origin = info.effective[key] != null && info.card.profile && ['dorn','matrix'].includes(key) ? 'Карта PDF' : source(key);
    return `<div><dt>${esc(title)}<br><small>Активне · ${origin}</small></dt><dd>${values.join('<br>') || '—'}</dd></div>`;
  }).join('');
  const colorLead = thread ? '' : colorSources(info, currentLead);
  $('source-content').innerHTML = `<p>≈ — розраховане значення. ${thread ? 'Один екструдер, без барвника.' : ''}</p><dl class="setup-comparisons">${comparisons}</dl>${colorLead}${sourceContent(r, info)}`;
  $('open-plan').hidden = Boolean(planDrum);
  $('plan-control').hidden = !planDrum;
  $('return-to-plan').hidden = !planDrum;
}
function renderColorChange(info) {
  const field = $('color-length');
  const index = planDrum ? state.drums.findIndex(d => d.id === planDrum.id) : -1;
  const planned = index >= 0 ? planner.result(state.drums[index], index, info) : null;
  currentLead = isThread(state.cableId) ? [] : planned ? planned.leads : setupLeads(info);
  $('material').innerHTML = materialOptions(info.material);
  $('material').options[0].textContent = 'Не задано';
  $('material').disabled = Boolean(planned && drumStatus(state.drums[index]) !== 'queued');
  $('first-change').hidden = !currentLead.length;
  $('length-label').hidden = !currentLead.length;
  $('color-point').hidden = !currentLead.length;
  field.readOnly = Boolean(planned);
  field.value = planned ? String(planned.length ?? '') : state.colorLength ?? '';
  renderColorPoint();
}
function renderColorPoint() {
  const length = $('color-length');
  length.setAttribute('aria-invalid', String(Boolean(length.value.trim()) && (!Number.isSafeInteger(number(length.value)) || number(length.value) <= state.rules.bath)));
  $('color-point').innerHTML = currentLead.length ? changeButton(currentLead, $('color-length').value, state.rules.bath) : '';
}
$('material').addEventListener('change', event => {
  const material = materialOf(event.target.value);
  if (planDrum) {
    const drum = state.drums.find(d => d.id === planDrum.id);
    if (!drum || drumStatus(drum) !== 'queued') return;
    drum.material = planDrum.material = material;
  } else state.material = material;
  persist(); renderSetup(); haptic();
});
$('color-length').addEventListener('input', event => {
  if (planDrum || !currentLead.length) return;
  state.colorLength = event.target.value;
  renderColorPoint(); persist();
});
$('color-point').addEventListener('click', event => {
  if (event.target.closest('[data-setup="first-change"]') && currentLead.length) editColorRun(currentLead, $('color-length').value, state.rules.bath, setupPlanMarking);
});
function checkSpeed(value) {
  if (setupPlanMarking && number(value) > 150) return { error: 'З маркуванням максимум 150 м/хв.' };
  return speedSetup(speedEditContext.info, value);
}
function previewWorkingSpeed() {
  if (!speedEditContext) return;
  const { info, error } = checkSpeed($('working-speed-input').value);
  const message = error || docentoAdvice(info.material, info.effective.extruder1);
  $('working-speed-message').textContent = message;
  $('working-speed-message').classList.toggle('error', Boolean(error));
  $('working-speed-message').hidden = !message;
  $('working-speed-preview').textContent = error ? '—' : `№1: ${fmt(info.effective.extruder1)}${info.mode === 'dual' ? ` · №2: ${fmt(info.effective.extruder2)}` : ' · №2 вимкнено'} об/хв`;
  $('apply-working-speed').disabled = Boolean(error);
}
function baseSetup() {
  return setupFor(state.cableId, state.section, catalog, planDrum?.color ?? 'blue', { material: selectedMaterial(), coreClass: planDrum?.coreClass, finalDiameter: state.finalDiameter, mode: planDrum?.mode ?? state.setupExtruderModes[state.cableId] ?? 'dual', allowColorOverride: true });
}
function openWorkingSpeed() {
  const info = lineEditor.apply(baseSetup(), setupPlanMarking);
  speedEditContext = { info, key: runKey(info,setupPlanMarking) };
  $('working-speed-input').value = String(setup().effective.workingSpeed ?? '');
  const limit = speedLimit(info);
  $('working-speed-limit').textContent = `Початкова: ${fmt(info.effective.workingSpeed)} м/хв.${limit === null ? '' : ` Найбільша в записах: ${fmt(limit)}.`}`;
  $('reset-working-speed').hidden = localSpeeds[speedEditContext.key] == null;
  previewWorkingSpeed(); $('working-speed-dialog').showModal();
  $('working-speed-input').focus(); $('working-speed-input').select();
}
function saveWorkingSpeed(reset = false) {
  if (!speedEditContext) return;
  const speed = number($('working-speed-input').value);
  if (!reset && checkSpeed(speed).error) { previewWorkingSpeed(); return; }
  if (reset || speed === number(speedEditContext.info.effective.workingSpeed)) delete localSpeeds[speedEditContext.key];
  else localSpeeds[speedEditContext.key] = speed;
  const saved = write(SPEED_STORAGE, localSpeeds);
  $('working-speed-dialog').close(); renderSetup();
  $('edit-working-speed').focus({ preventScroll: true });
  if (view === 'plan') renderPlan();
  toast(saved ? reset ? 'Початкову швидкість повернуто' : 'Швидкість та оберти перераховано' : 'Швидкість застосовано. Не вдалося зберегти її на пристрої.');
  haptic();
}
function sourceContent(r, selectedInfo) {
  const original = RECIPES.find(row => row.id === (r.baseId || r.id));
  const info = selectedInfo ?? setupFor(r.optionId || optionFor(r.cableId)?.id || state.cableId, r.section, catalog, r.color && r.color !== 'all' ? r.color : 'blue', { mode: r.mode, finalDiameter: r.finalDiameter }), references = [info.card];
  const thread = info.option.coreKind === 'thread';
  const photos = new Set([info.card.source, r.source, ...info.practicalSources]);
  const annotations = SOURCE_ANNOTATIONS.filter(([photo,brand,section]) => photos.has(photo)
    && (brand === info.option.brand || brand === 'ПВС / ШВВП' && ['ПВС','ШВВП'].includes(info.option.brand)
      || brand === 'ВВГ' && info.option.brand === 'ВВГнг-П' && photo === 'DRAW_3.JPG') && (section === r.section || section === null));
  const rowNotes = [
    info.row.dornAlternative ? `Альтернативний довідковий дорн: ${fmt(info.row.dornAlternative)} мм.` : '',
    info.row.speedAlternative ? `У довідці записані дві швидкості: ${info.row.speedAlternative} м/хв; умови не уточнені.` : '',
    info.row.construction ? `Конструкція жили за довідкою: ${info.row.construction}.` : '',
    info.row.note,
  ].filter(Boolean);
  const practicalDetails = [r.origin === 'measurement' ? 'адмінські заміри' : '', date(r.updatedAt), ...info.practicalSources.filter(Boolean).map(source => !/\.(jpg|png|webp)$/i.test(source) ? esc(source) : `<a class="source-link" href="./${esc(source)}">Фото запису</a>`)].filter(Boolean);
  const notes = r.origin === 'measurement' && !authorized ? [] : [...(r.notes || []), ...(r.uncertain || [])];
  const threadDetails = thread ? `<p>Дорн — 0,95 мм. Матриця — фінальний діаметр із завдання +0,2 мм. Робоча швидкість для нового діаметра — близько 600 м/хв.</p><details><summary>Заміри та розрахунок обертів</summary>${(info.forecast.anchors ?? []).map(anchor => `<p>Ø${fmt(anchor.finalDiameter, 3)} мм · ${fmt(anchor.extruder1)} об/хв при ${fmt(anchor.workingSpeed)} м/хв</p>`).join('')}<p>Для іншого діаметра оцінюємо подачу за площею та практичними замірами. При зміні швидкості оберти перераховуються пропорційно. Це наближення; нові заміри уточнюють його.</p></details>` : '';
  return `${info.card.source ? `<p>Довідкові · <a class="source-link" href="./${esc(info.card.source)}">Фото</a></p>` : '<p>Замість жили — нитка. SIKORA не використовується; фінальний діаметр береться із завдання.</p>'}${Object.values(info.practical).some(value=>value!=null) ? `<p>Практичні${practicalDetails.length ? ' · ' + practicalDetails.join(' · ') : ''}</p>` : '<p>Практичні значення ще не визначено.</p>'}
    ${notes.map(note => `<p>${esc(note.replace(/максимальна швидкість/gi, 'робоча швидкість'))}</p>`).join('')}
    ${r.origin === 'measurement' && original && !thread ? `<details><summary>Початковий рукописний запис</summary>${numbersList(original)}${[...original.notes, ...original.uncertain].map(note => `<p>${esc(note)}</p>`).join('')}</details>` : ''}
    ${thread ? threadDetails : forecastContent(info.forecast)}${annotations.length ? `<details><summary>Приписки на фото</summary>${annotations.map(([photo,brand,,label,value,note]) => `<p><b>${esc(brand)} · ${esc(label)}: ${display(value)}</b><br>${esc(note)} · <a class="source-link" href="./${esc(photo)}">Фото</a></p>`).join('')}</details>` : ''}${thread ? '' : `<details><summary>Примітки до довідкових карт</summary>${rowNotes.map(note => `<p>${esc(note)}</p>`).join('')}${references.map(card => `<p><b>${esc(info.option.label)}</b> · <a class="source-link" href="./${esc(card.source)}">Фото</a></p>${card.notes.map(note => `<p>${esc(note)}</p>`).join('')}`).join('')}</details>`}`;
}
function forecastContent(forecast) {
  const methods = forecast.fieldMethods || {};
  if (!forecast.method && !Object.keys(methods).length) return forecast.reason ? `<p>${esc(forecast.reason)}</p>` : '';
  const sections = [...new Set((forecast.anchors || []).map(anchor => number(anchor.section)).filter(section => section !== null))].sort((a, b) => a - b);
  const borrowed = (forecast.borrowedFrom || []).map(row => typeof row === 'string' ? optionFor(row)?.label || row : row.label || row.brand || optionFor(row.optionId)?.label).filter(Boolean);
  const confidenceLabels = { high: 'висока', medium: 'середня', low: 'низька' };
  const methodLabel = method => ({
    interpolation: 'Між практичними замірами',
    'speed-normalized-interpolation': 'Між замірами, приведеними до однакової швидкості',
    'nominal-residual-interpolation': 'За конструкцією жили та поправками практичних замірів',
    'nearest-secondary-load': 'За найближчим заміром другого екструдера та швидкістю',
    'paired-balance': 'За співвідношенням обертів у парних замірах',
    'validated-secondary-blend': 'Комбінація парних та найближчих замірів після перевірки на прихованих точках',
    'paired-balance-interpolation': 'Між парними замірами двох екструдерів',
    'measured-value': 'За заміром цього перерізу',
    'geometry-calibrated': 'Розміри уточнено за власними замірами',
    'related-geometry': 'Розміри за схожими кабелями',
    'nominal-geometry': 'За конструкцією жили',
    'matrix-measured-allowance': 'Матриця та поправка власних замірів',
    'matrix-operator-allowance': 'Матриця + приблизно 0,15 мм',
    'matrix-related-allowance': 'Матриця та поправка схожих кабелів',
    'matrix-default-allowance': 'Матриця та поправка за перерізом жили',
    'load-extrapolation': 'Навантаження та швидкості схожих кабелів',
    'related-load': 'Швидкості схожих кабелів',
    'annular-flow': 'Площа ізоляції та швидкість лінії',
    'empirical-extrapolation': 'Продовження власної практичної кривої',
    'related-empirical': 'Практичні оберти схожих кабелів',
    'measured-lead': 'Практичне випередження зміни барвника',
    'first-line-trial': 'За швидкістю й обертами №1 від заміру 700 м до зупинки',
    'material-bypass': 'Байпас №1 для вибраного пластику',
    'second-local-trial': 'Байпас №2 з поправкою за лінійним заміром',
    'second-pvs-docento': 'Байпас №2 і замір ПВС 1,5 на Docento при 300 м/хв і 100 об/хв',
    'operator-anchor': 'Приблизний орієнтир для другого екструдера',
    'operator-interpolation': 'Між приблизними орієнтирами для другого екструдера',
    'default-lead': 'Стандартна поправка',
  })[method?.replace('-at-selected-speed', '')] ?? 'За практичними замірами й конструкцією жили';
  const details = Object.entries(methods).map(([key, value]) => {
    const field = FIELDS.find(([field]) => field === (key === 'workingSpeed' ? 'maxSpeed' : key));
    if (!field) return '';
    const method = typeof value === 'string' ? value : value?.method;
    const confidence = typeof value === 'object' ? value?.confidence : forecast.fieldConfidence?.[key] ?? (typeof forecast.confidence === 'object' ? forecast.confidence?.[key] : null);
    return `<div><dt>${esc(field[1])}</dt><dd>${esc(methodLabel(method))}${confidenceLabels[confidence] ? ` · впевненість ${confidenceLabels[confidence]}` : ''}</dd></div>`;
  }).filter(Boolean);
  return `<p>Прогноз спирається на практичні заміри та конструкцію жили. Кожен новий збережений замір уточнює розрахунок.</p>${sections.length ? `<p>Використані перерізи: ${sections.map(section => fmt(section)).join(', ')} мм².</p>` : ''}${borrowed.length ? `<p>Записи споріднених проводів: ${esc([...new Set(borrowed)].join(', '))}.</p>` : ''}${confidenceLabels[forecast.confidence] ? `<p>Впевненість у прогнозі: ${confidenceLabels[forecast.confidence]}.</p>` : ''}${details.length ? `<details><summary>Як отримано прогноз</summary><dl class="forecast-methods">${details.join('')}</dl></details>` : ''}`;
}
function showLocalCatalog() {
  const snapshot = catalog.calibrationSnapshot;
  const date = snapshot?.retrievedOn ? new Date(snapshot.retrievedOn + 'T12:00:00').toLocaleDateString('uk-UA') : null;
  const label = catalog.source === 'snapshot' ? 'Заміри на сайті' : 'Заміри на пристрої';
  $('connection').textContent = label + (catalog.source === 'snapshot' && date ? ' · ' + date : '');
  $('table-status').textContent = 'Калькулятор і план працюють локально. Оновлення з Worker зберігається на цьому пристрої.';
}

// Network access is optional and initiated only by a refresh or an admin action.
async function syncCatalog(notify = false) {
  if (syncing) return catalogRequest.then(() => true, () => false);
  syncing = true;
  $('refresh-table').disabled = true;
  $('table-status').textContent = 'Оновлюю таблицю…';
  try {
    catalogRequest = loadCatalog(); catalog = await catalogRequest;
    $('connection').textContent = 'Спільна таблиця · оновлено ' + new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    $('table-status').textContent = 'Збережені адмінські заміри відображаються тут як практичні значення.';
    if (notify) toast('Таблицю оновлено');
    return true;
  } catch {
    showLocalCatalog();
    if (notify) toast('Немає зв’язку. Показано збережені значення.');
    return false;
  } finally {
    $('refresh-table').disabled = false;
    syncing = false; renderSetup(); if (view === 'table') renderTable(); if (view === 'plan') renderPlan(); if (formReady) updateMeasurementHints();
  }
}

function renderTable() {
  const filter = $('table-filter').value;
  const rows = tableSetups(catalog, filter);
  $('table-count').textContent = `${isThread(filter) ? 'Діаметрів' : 'Розмірів'}: ${new Set(rows.map(info => `${info.option.id}:${isThread(info.option.id) ? info.finalDiameter : info.row.section}`)).size}`;
  $('table-section-heading').textContent = isThread(filter) ? 'Діаметр, мм' : 'мм² / Ø, мм';
  $('table-core-heading').hidden = isThread(filter);
  $('table-outer-heading').hidden = isThread(filter);
  $('table-body').innerHTML = rows.map(info => {
    const cell = key => {
      if (key === 'extruder2' && info.mode === 'single') return '<span class="table-value table-off">Вимк.</span>';
      const main = metricValues(info, key)[0], value = info.effective[key];
      if (value == null) return '—';
      const source = info.sources[key] ?? main?.source;
      return `<span class="table-value">${display(value)}</span>${VALUE_LABELS[source] ? `<small class="table-source" data-source="${source}">${esc(VALUE_LABELS[source])}</small>` : ''}`;
    };
    const stage = value => value == null ? '—' : `<span class="table-value">${fmt(value)}</span>${VALUE_LABELS[info.stages.source] ? `<small class="table-source" data-source="${info.stages.source}" title="Розраховано за робочою швидкістю">${esc(VALUE_LABELS[info.stages.source])}</small>` : ''}`;
    return `<tr class="table-effective"><th scope="row">${esc(info.option.label)}<small class="table-mode">${info.noDye ? '№1 · без барвника' : info.mode === 'dual' ? '№1 + №2' : info.mode === 'single' ? 'Тільки №1' : 'Режим не визначено'}${info.coreClass ? ' · кл. ' + info.coreClass : ''}</small></th><td>${isThread(info.option.id) ? `Ø${fmt(info.finalDiameter, 3)}` : fmt(info.row.section)}</td><td>${cell('extruder1')}</td><td>${cell('extruder2')}</td>${['sikoraWire','sikoraOuter','dorn','matrix'].map(key=>`<td${isThread(filter) && key.startsWith('sikora') ? ' hidden' : ''}>${isThread(info.option.id) && key.startsWith('sikora') ? '<span class="table-off">Не використ.</span>' : cell(key)}</td>`).join('')}<td>${stage(info.stages.first)}</td><td>${stage(info.stages.second)}</td><td>${cell('workingSpeed')}</td><td><button type="button" class="back" data-record="${esc(info.option.id)}|${info.row.section}|${info.mode}|${info.color || 'blue'}|${info.finalDiameter ?? ''}">${info.warnings?.length ? 'Звірити' : isThread(info.option.id) ? 'Пояснення' : 'Карта ↗'}</button></td></tr>`;
  }).join('');
}
function numbersList(row) { return `<p>Пластик · ${materialOf(row.material) ?? 'не вказано'}</p><dl class="numbers-list">${FIELDS.filter(([key]) => !isThread(row.optionId || row.cableId) || !key.startsWith('sikora') && !key.startsWith('colorLead')).map(([key, label]) => `<div><dt>${key.startsWith('colorLead') ? 'Барвник №' + key.at(-1) + (leadBasis(Number(key.at(-1)), row['leadBasis' + key.at(-1)]) === 'end' ? ' до кінця, м' : ' до зупинки, м') : esc(label)}</dt><dd>${key === 'extruder2' && row.mode === 'single' ? 'Вимк.' : fmt(row[key])}</dd></div>`).join('')}</dl>`; }
function openRecord(id) {
  const [optionId,section,mode,selectedColor = 'blue',finalDiameter] = id.split('|'), info = setupFor(optionId,Number(section),catalog, selectedColor, { mode, finalDiameter }), row = { ...info.stored, mode: info.mode, optionId, color: selectedColor, finalDiameter: info.finalDiameter };
  const recipeId = recipeIdFor(info.base.id, 'all', optionId, mode, info.finalDiameter);
  $('record-content').innerHTML = `<p><b>${esc(productLabel(optionId, row.section, info.finalDiameter))}</b> · ${info.noDye ? '№1 · без барвника' : mode === 'dual' ? '№1 + №2' : mode === 'single' ? '№1' : 'Режим не визначено'}</p>${sourceContent(row, info)}<details><summary>Карта й контроль</summary>${comparison(info)}</details>${authorized ? `<div class="actions"><button class="primary" type="button" data-edit="${esc(info.base.id)}" data-option="${esc(info.option.id)}" data-mode="${mode}" data-color="${selectedColor}" data-diameter="${info.finalDiameter ?? ''}">Записати новий замір</button><button class="secondary" type="button" data-history="${esc(recipeId)}">Історія змін</button></div><div id="record-history"></div>` : ''}`;
  $('record-dialog').showModal();
}

function renderPlan() {
  planner.render();
}
async function copyPlan() {
  const lines = ['План барабанів', ...planner.resourcesText()];
  state.drums.forEach((drum, i) => {
    const result = planner.result(drum, i), info = planner.setup(drum), r = { mode: info.mode };
    const labeled = key => `${display(info.effective[key])} (${info.sources[key] === 'manual' ? 'орієнтовно · за твоєю швидкістю' : VALUE_LABELS[info.sources[key]] ?? 'ще не визначено'})`;
    const sikora = isThread(drum.cableId) ? '' : ` Сікора ${labeled('sikoraWire')} / ${labeled('sikoraOuter')}.`;
    lines.push(`\nБарабан ${i + 1}${planner.journalNumber(drum) == null ? '' : ' · журнал №' + planner.journalNumber(drum)}${drum.name ? ' · ' + drum.name : ''}: ${planner.drumTitle(drum)} · ${isThread(drum.cableId) ? 'без барвника' : colorName(drum.color) + (drum.coreNumber ? ' №' + drum.coreNumber : '')}, ${drum.length} м.`, `Оберти шнека №1 ${labeled('extruder1')}, №2 ${r.mode === 'single' ? 'вимк.' : labeled('extruder2')} об/хв.${sikora} Дорн ${labeled('dorn')}, матриця ${labeled('matrix')}. Швидкості: 1 — ${fmt(info.stages.first)}, 2 — ${fmt(info.stages.second)}, робоча — ${labeled('workingSpeed')} м/хв.`, `Стан: ${drumStatus(drum) === 'done' ? 'готово' : drumStatus(drum) === 'active' ? 'в роботі' : 'у черзі'}. ${result.target > 0 ? `На екрані: ${fmt(result.target)} м.` : 'Завдання зупинки потребує уточнення.'}`, ...result.errors, ...(result.warnings || []), 'Пластик · ' + (info.material ?? 'не вказано'), ...result.events.map(e => {
      const lead = result.leads.find(l => l.extruder === e.extruder);
      const source = lead?.source === 'practical' ? 'практичний замір' : 'прогноз · низька впевненість';
      return `${fmt(e.at)} м · барвник №${e.extruder} — ${e.dye} · ${fmt(e.lead)} м до ${lead?.basis === 'end' ? 'кінця' : 'зупинки'} · ${source}`;
    }));
    if (drum.marking) lines.push('Маркування: увімкнути принтер; швидкість не більше 150 м/хв.');
    if (result.transition) lines.push(`Планова зупинка: ${fmt(result.stopAt)} м. Стравити через байпас і головку, запустити лінію; після появи якісного кабелю додати 170 м до поточного показу для перекидання. Відмотати неякісну ділянку.`);
    if (result.setupChange) lines.push(planner.transitionText(drum, i));
    if (result.splice?.spliceCount && !result.splice.errors.length) lines.push('На лейбл: ' + result.splice.label);
    if (result.coiling && !result.errors.length) lines.push(`Бухтовка: ${result.production.coils} × ${result.production.size} м; додатково ${result.production.waste} м.`);
  });
  try { await navigator.clipboard.writeText(lines.join('\n')); toast('План скопійовано'); } catch { toast('Копіювання недоступне. Скористайся кнопкою «Друк».'); }
}

async function enterAdmin(initial = setup()) {
  const prepared = prepareAdminMeasurement(initial), initialForm = formReady ? JSON.stringify(formValues()) : null;
  if (authorized || authenticating) return;
  authenticating = true;
  try {
    const auth = await api('/admin/auth', { method: 'POST', admin: true });
    authorized = true; $('admin-gate').hidden = true; $('admin-content').hidden = false; $('admin-who').textContent = '@' + auth.username;
    void reports.refresh();
    await syncCatalog();
    if (view === 'admin' && prepared === 'new' && initialForm === JSON.stringify(formValues())) newMeasurement(setupFor(initial.option.id, initial.row.section, catalog, initial.color,
      { mode: initial.mode, allowColorOverride: true, material: initial.material, finalDiameter: initial.finalDiameter }));
    $('import-old').hidden = !Object.keys(state.overrides).length;
  } catch (error) { $('admin-message').textContent = error.message; }
  finally { authenticating = false; }
}
function selectedBase() { return baseFor($('measure-cable').value, Number($('measure-section').value)); }
function exactRevision(baseId, color, optionId, mode, finalDiameter) {
  const id = recipeIdFor(baseId, color, optionId, mode, finalDiameter);
  return catalog.recipes.find(row => row.id === id)?.revision ?? catalog.recipeRevisions?.[id] ?? 0;
}
const draftKey = row => `${row.optionId || optionFor(row.cableId)?.id}|${row.section ?? RECIPES.find(base => base.id === row.baseId)?.section}|${row.mode || 'unknown'}${isThread(row.optionId || row.cableId) ? `|d${number(row.finalDiameter) ?? ''}` : ''}${materialOf(row.material) ? '|' + row.material : ''}`;
function draftFor(optionId, section, mode, finalDiameter, material) {
  const drafts = read(DRAFTS) || {}, context = draftKey({ optionId, section, mode, finalDiameter, material });
  return [read(DRAFT), drafts[context], ...Object.values(drafts).reverse(), ...Object.values(read(LEGACY_DRAFTS) || {}).reverse()].find(row => row
    && materialOf(row.material) === materialOf(material)
    && (row.optionId || optionFor(row.cableId)?.id) === optionId
    && baseFor(optionId, section)?.id === row.baseId
    && (!isThread(optionId) || number(row.finalDiameter) === number(finalDiameter)));
}
function prepareAdminMeasurement(info) {
  if (busy) return;
  if (formReady && materialOf($('measure-material').value) === info.material && $('measure-cable').value === state.cableId && Number($('measure-section').value) === state.section
      && (!isThread(state.cableId) || number($('measure-final-diameter').value) === number(state.finalDiameter))) return;
  saveDraft();
  const draft = draftFor(state.cableId, state.section, info.mode, state.finalDiameter, info.material);
  if (draft && baseFor(draft.optionId || state.cableId, state.section)?.id === draft.baseId) {
    fillMeasurement(draft, draft.expectedRevision);
    if ((draft.pendingSave?.id || draft.pendingSave?.entries?.length) && draft.pendingSave?.signature) pendingSave = draft.pendingSave;
    $('save-message').textContent = 'Відновлено незавершений замір для цього проводу.';
    return 'draft';
  }
  newMeasurement(info); return 'new';
}
function newMeasurement(info = setup()) {
  fillMeasurement({ baseId: info.base.id, material: info.material, colorLead1: null, colorLead2: null, mode: info.mode,
    optionId: info.option.id, color: info.color || state.color, note: '', ...(isThread(info.option.id) ? { finalDiameter: info.finalDiameter } : {}) });
}
function fillMeasurement(row, revision) {
  const base = RECIPES.find(r => r.id === row.baseId || r.id === row.id);
  if (!base) return;
  $('measurement-form').hidden = false; $('journal').hidden = true;
  $('new-measurement').textContent = '＋ Новий замір';
  $('new-measurement').setAttribute('aria-pressed', 'true'); $('show-journal').setAttribute('aria-pressed', 'false');
  const option = row.optionId ? optionFor(row.optionId) : optionFor(base.cableId);
  $('measure-cable').innerHTML = cableOptions(); $('measure-cable').value = option.id;
  $('measure-section').innerHTML = sectionOptions(option.id); $('measure-section').value = String(base.section);
  $('measure-section').closest('label').hidden = isThread(option.id);
  $('measure-thread-diameter-picker').hidden = !isThread(option.id);
  $('measure-final-diameter').value = isThread(option.id) ? String(row.finalDiameter ?? '') : '';
  $('measurement-rpm-help').textContent = isThread(option.id) ? '№2 вимкнений · без барвника' : '0 у полі №2 — вимкнено.';
  $('rpm-pair').closest('label').hidden = isThread(option.id);
  // A suggested value must not silently become part of a new admin measurement.
  if (row.fieldSources) {
    row = { ...row };
    for (const [key, meta] of Object.entries(row.fieldSources)) {
      if (meta.origin !== 'measurement' || meta.measurementId !== (row.measurementId ?? row.id)) row[key] = null;
    }
    if (row.maxSpeed == null) delete row.printerLimited;
  }
  if (isThread(option.id)) row = { ...row, mode: 'single', extruder2: 0, dorn: .95, matrix: number(row.finalDiameter) > 0 ? Math.round((number(row.finalDiameter) + .2) * 1000) / 1000 : null };
  formMode = row.mode || 'unknown';
  formDraftContext = draftKey({ ...row, optionId: option.id, section: base.section });
  $('measure-material').innerHTML = materialOptions(row.material);
  const fieldOrder = ['extruder1', 'extruder2', 'sikoraWire', 'sikoraOuter', 'dorn', 'matrix', 'colorLead1', 'colorLead2', 'maxSpeed'];
  $('measurement-fields').innerHTML = fieldOrder.map(key => {
    const label = FIELDS.find(([field]) => field === key)[1], lead = key.startsWith('colorLead');
    const heading = key === 'colorLead1' && !isThread(option.id) ? '<div class="measurement-color-heading"><h3>Зміна барвника</h3></div>' : '';
    const rpm = key.startsWith('extruder');
    const basis = lead && row[key] != null && row[key] !== '' ? leadBasis(Number(key.at(-1)), row['leadBasis' + key.at(-1)]) : 'stop';
    const title = rpm ? `№${key.at(-1)}, об/хв` : lead ? `№${key.at(-1)} · за, м`
      : key === 'sikoraWire' ? 'SIKORA · жила, мм' : key === 'sikoraOuter' ? 'SIKORA · ізоляція, мм' : label;
    return `${heading}<label${key === 'maxSpeed' ? ' class="measurement-speed"' : isThread(option.id) && key === 'extruder1' ? ' class="measurement-rpm-single"' : ''}${isThread(option.id) && (key.startsWith('sikora') || lead || key === 'extruder2') ? ' hidden' : ''}>${rpm ? `<span data-rpm-label="${key}">${esc(title)}</span>` : esc(title)}<input name="${key}" inputmode="${lead ? 'numeric' : 'decimal'}" aria-describedby="hint-${key}${rpm ? ' measurement-rpm-help' : ''}"${isThread(option.id) && ['extruder2','dorn','matrix'].includes(key) ? ' readonly' : ''} autocomplete="off" value="${row[key] == null ? key === 'extruder2' && row.mode === 'single' ? '0' : '' : esc(row[key])}" maxlength="${rpm ? 25 : 12}"><small class="field-hint" id="hint-${key}" hidden></small>${lead ? `<select name="leadBasis${key.at(-1)}" aria-label="Відлік №${key.at(-1)}"><option value="stop">До зупинки</option><option value="end" ${basis === 'end' ? 'selected' : ''}>До кінця кабелю</option></select>` : ''}</label>`;
  }).join('');
  $('rpm-pair').checked = false;
  updateMeasurementControls();
  $('printer-limited').checked = row.printerLimited === true;
  $('measure-note').value = row.note || '';
  if ($('measurement-note')) $('measurement-note').open = Boolean(row.note);
  expectedRevision = row.mode === formMode && revision != null ? revision : exactRevision(base.id, 'all', option.id, formMode, row.finalDiameter);
  measurementDirty = revision != null;
  pendingSave = null; formReady = true; $('save-message').textContent = '';
  $('refresh-measurement').hidden = true;
}
function formValues() {
  const values = { baseId: selectedBase().id, optionId: $('measure-cable').value, section: Number($('measure-section').value), color: 'all', note: $('measure-note').value };
  if (materialOf($('measure-material').value)) values.material = $('measure-material').value;
  if ($('printer-limited').checked) values.printerLimited = true;
  if (isThread(values.optionId)) values.finalDiameter = $('measure-final-diameter').value;
  for (const [key] of FIELDS) values[key] = isThread(values.optionId) && (key.startsWith('sikora') || key.startsWith('colorLead')) ? '' : $('measurement-form').elements.namedItem(key).value;
  for (const i of [1,2]) if (values['colorLead' + i].trim()) values['leadBasis' + i] = $('measurement-form').elements.namedItem('leadBasis' + i).value;
  values.mode = inferMeasurementMode(values);
  return values;
}
function saveDraft() {
  if (!formReady || !selectedBase()) return;
  const draft = { ...formValues(), publish: true, expectedRevision, pendingSave }, drafts = read(DRAFTS) || {};
  const context = draftKey(draft);
  if (formDraftContext && formDraftContext !== context) delete drafts[formDraftContext];
  formDraftContext = context;
  drafts[context] = draft;
  const stored = write(DRAFTS, drafts);
  if (!write(DRAFT, draft) || !stored) $('save-message').textContent = 'Не вдалося зберегти чернетку на пристрої. Не закривай форму.';
}
function updateMeasurementControls() {
  const form = $('measurement-form');
  const mode = inferMeasurementMode({ extruder1: form.elements.namedItem('extruder1')?.value, extruder2: form.elements.namedItem('extruder2')?.value });
  if (formMode !== mode) {
    formMode = mode;
    expectedRevision = exactRevision(selectedBase().id, 'all', $('measure-cable').value, mode, $('measure-final-diameter').value);
  }
  const input = form.elements.namedItem('colorLead2');
  if (input) input.disabled = mode === 'single';
  const basis = form.elements.namedItem('leadBasis2');
  if (basis) basis.disabled = mode === 'single';
  updateMeasurementHints();
}
function updateMeasurementHints() {
  const base = selectedBase(), form = $('measurement-form');
  if (!base || !form.elements.namedItem('extruder1')) return;
  const optionId = $('measure-cable').value;
  const mode = inferMeasurementMode({ optionId, extruder1: form.elements.namedItem('extruder1').value, extruder2: form.elements.namedItem('extruder2').value });
  const info = setupFor(optionId, base.section, catalog, mode === 'single' ? 'brown' : state.color, { material: $('measure-material').value, mode, finalDiameter: $('measure-final-diameter').value });
  for (const [key] of FIELDS) {
    const input = form.elements.namedItem(key);
    if (!input) continue;
    const field = key === 'maxSpeed' ? 'workingSpeed' : key;
    const off = info.mode === 'single' && ['extruder2', 'colorLead2'].includes(key);
    const value = off ? key === 'extruder2' ? 0 : null : key.startsWith('colorLead') ? null : info.practical[field] ?? info.forecast[field] ?? info.effective[field];
    const hint = input.nextElementSibling;
    hint.hidden = off || input.readOnly || value == null || value === '';
    const source = info.practical[field] != null ? 'З журналу' : info.forecast[field] != null ? 'Прогноз ≈' : 'Карта';
    hint.textContent = hint.hidden ? '' : source + ' ' + (typeof value === 'number' ? fmt(value, 3) : value);
    input.placeholder = input.readOnly ? '' : 'Факт';
  }
}
function loadSelectedMeasurement(mode, restoreDraft = false) {
  const optionId = $('measure-cable').value;
  const section = Number($('measure-section').value);
  const finalDiameter = $('measure-final-diameter').value;
  const material = materialOf($('measure-material').value);
  const info = setupFor(optionId, section, catalog, mode === 'single' ? 'brown' : state.color, { mode: typeof mode === 'string' ? mode : undefined, finalDiameter, material });
  const selectedMode = typeof mode === 'string' ? mode : info.mode;
  if (restoreDraft) {
    const draft = draftFor(optionId, section, selectedMode, finalDiameter, material);
    if (draft && baseFor(optionId, section)?.id === draft.baseId) {
      fillMeasurement(draft, draft.expectedRevision);
      if ((draft.pendingSave?.id || draft.pendingSave?.entries?.length) && draft.pendingSave?.signature) pendingSave = draft.pendingSave;
      saveDraft(); return 'draft';
    }
  }
  const values = { baseId: info.base.id, material, colorLead1: null, colorLead2: null, mode: selectedMode, optionId, color: 'all', note: '', ...(isThread(optionId) ? { finalDiameter } : {}) };
  if (selectedMode === 'unknown') for (const key of ['extruder1', 'extruder2', 'maxSpeed', 'colorLead1', 'colorLead2']) values[key] = null;
  fillMeasurement(values); saveDraft(); return 'new';
}
async function saveMeasurement(event) {
  event.preventDefault();
  if (busy) return;
  const raw = formValues();
  let inputs;
  try { inputs = measurementRecords(raw); } catch (error) { $('save-message').textContent = error.message; return; }
  if (inputs.some(r => r.material || r.leadBasis1 || r.leadBasis2) && !catalog.materialMeasurements) {
    $('save-message').textContent = 'Для збереження пластику й відліку потрібен оновлений Worker. Онови підключення до таблиці.';
    return;
  }
  const signature = measurementSignature(inputs);
  if (measurementSignature(pendingSave?.signature) !== signature || !pendingSave?.entries?.length) pendingSave = { signature, entries: inputs.map(input => ({
    mode: input.mode, id: inputs.length === 1 && measurementSignature(pendingSave?.signature) === signature && pendingSave.id ? pendingSave.id : crypto.randomUUID(), expectedRevision: input.mode === raw.mode ? expectedRevision : exactRevision(input.baseId, input.color, input.optionId, input.mode, input.finalDiameter), recorded: false, published: false,
  })) };
  pendingSave.signature = signature;
  saveDraft();
  busy = true; $('save-measurement').disabled = true; $('save-message').textContent = 'Зберігаю…';
  $('measurement-form').querySelectorAll('input, select, textarea').forEach(control => { control.disabled = true; });
  let activeEntry = null;
  try {
    for (const input of inputs) {
      const entry = pendingSave.entries.find(row => row.mode === input.mode);
      if (entry.published) continue;
      activeEntry = entry;
      // Recheck every unfinished snapshot, including retries recorded by an
      // older API that may have omitted a newly supported field. This POST is
      // idempotent; changed snapshots require explicit refresh and a new ID.
      const saved = await api('/admin/measurements', { method: 'POST', admin: true, body: { ...input, id: entry.id } });
      if (['material', 'leadBasis1', 'leadBasis2'].some(key => input[key] && saved.measurement?.[key] !== input[key])) {
        throw new Error('Сервер не зберіг пластик або відлік. Онови Worker перед публікацією заміру.');
      }
      entry.recorded = true; saveDraft();
      const id = recipeIdFor(input.baseId, input.color, input.optionId, input.mode, input.finalDiameter);
      const result = await api('/admin/recipes/' + encodeURIComponent(id), { method: 'PUT', admin: true, body: { measurementId: entry.id, expectedRevision: entry.expectedRevision } });
      catalog.recipes = [...catalog.recipes.filter(row => row.id !== result.recipe.id), result.recipe];
      catalog.recipeRevisions = { ...(catalog.recipeRevisions || {}), [result.recipe.id]: result.recipe.revision };
      entry.published = true; entry.expectedRevision = result.recipe.revision;
      if (input.mode === raw.mode) expectedRevision = result.recipe.revision;
      saveDraft(); renderSetup();
    }
    const refreshed = await syncCatalog();
    $('save-message').textContent = refreshed ? `${inputs.length > 1 ? 'Обидва режими збережено.' : 'Збережено.'} Практичні значення й прогнози оновлено для всіх користувачів.` : 'Замір збережено. Онови таблицю після відновлення зв’язку, щоб отримати перераховані прогнози.';
    $('refresh-measurement').hidden = true;
    const drafts = read(DRAFTS) || {}; delete drafts[draftKey(raw)]; write(DRAFTS, drafts);
    write(DRAFT, null); measurementDirty = false; pendingSave = null; haptic('success');
  } catch (error) {
    if (error.status === 409 && activeEntry) { activeEntry.conflict = true; saveDraft(); }
    const recorded = pendingSave.entries.some(entry => entry.recorded), completed = pendingSave.entries.filter(entry => entry.published).length;
    if (recorded) await syncCatalog();
    const conflictMessage = error.message === 'Запис із цим номером уже існує.'
      ? 'Збережений раніше запис відрізняється від введених значень. Онови таблицю та збережи їх як новий замір; усі поля залишилися у формі.'
      : 'Інший замір змінив цей режим. Онови таблицю, перевір свої значення та збережи їх як новий замір.';
    $('save-message').textContent = (completed ? 'Один режим збережено. Другий ще не завершено; введені значення залишилися у формі. ' : error.status !== 409 && recorded ? 'Замір уже доповнює практичні значення. Оновлення основного запису ще не підтверджено. ' : '') + (error.status === 409 ? conflictMessage : error.message);
    $('refresh-measurement').hidden = !recorded && !activeEntry?.conflict;
    saveDraft(); haptic('error');
  } finally {
    busy = false; $('save-measurement').disabled = false;
    $('measurement-form').querySelectorAll('input, select, textarea').forEach(control => { control.disabled = false; });
    updateMeasurementControls();
  }
}
async function showJournal(more = false) {
  $('measurement-form').hidden = true; $('journal').hidden = false;
  $('new-measurement').textContent = measurementDirty ? 'До чернетки' : '＋ Новий замір';
  $('new-measurement').setAttribute('aria-pressed', 'false'); $('show-journal').setAttribute('aria-pressed', 'true');
  if (!more) { void reports.refresh(); journal = []; $('journal-list').textContent = 'Завантажую…'; }
  $('more-journal').disabled = true;
  try {
    const result = await api('/admin/measurements' + (more && nextJournal ? '?before=' + encodeURIComponent(nextJournal) : ''), { admin: true });
    journal.push(...result.measurements); nextJournal = result.next;
    $('journal-list').innerHTML = journal.length ? journal.map(row => `<article class="card journal-entry"><h2>${esc(productLabel(row.optionId || row.cableId, row.section, row.finalDiameter))}${row.color === 'all' ? '' : ' · ' + esc(colorLabel(row.color))}</h2><p class="quiet">${esc(date(row.createdAt))} · ${row.mode === 'dual' ? '№1 + №2' : row.mode === 'single' ? '№1' : 'Режим не вказано'}</p>${row.note ? `<p>${esc(row.note)}</p>` : ''}<details><summary>Значення</summary>${numbersList(row)}</details><div class="journal-actions"><button class="back" type="button" data-reuse="${esc(row.id)}">Взяти за основу →</button><details><summary>Інші дії</summary><button class="danger delete-measurement" type="button" data-delete-measurement="${esc(row.id)}">Видалити замір</button></details></div></article>`).join('') : '<p class="card">Поки немає перевірених замірів.</p>';
    $('more-journal').hidden = !nextJournal;
  } catch (error) { if (!more) $('journal-list').textContent = error.message; else toast(error.message); }
  finally { $('more-journal').disabled = false; }
}
async function deleteMeasurement(id) {
  const row = journal.find(entry => entry.id === id);
  if (busy || !row || !window.confirm('Видалити замір ' + productLabel(row.optionId || row.cableId, row.section, row.finalDiameter) + ' від ' + date(row.createdAt) + '? Налаштування буде перераховано.')) return;
  busy = true; $('journal-message').textContent = 'Видаляю…';
  try {
    await api('/admin/measurements/' + encodeURIComponent(id), { method: 'DELETE', admin: true });
    deletedMeasurement = id; $('undo-delete-measurement').hidden = false;
    const refreshed = await syncCatalog(); await showJournal();
    const values = formReady ? formValues() : null;
    if (values) expectedRevision = exactRevision(values.baseId, values.color, values.optionId, values.mode, values.finalDiameter);
    $('journal-message').textContent = refreshed ? 'Замір видалено. Налаштування та прогноз перераховано за рештою записів.' : 'Замір видалено на сервері. Не вдалося оновити налаштування на цьому пристрої — онови таблицю після відновлення зв’язку.';
    haptic('success');
  } catch (error) { $('journal-message').textContent = error.message; haptic('error'); }
  finally { busy = false; }
}
async function undoDeleteMeasurement() {
  if (busy || !deletedMeasurement) return;
  busy = true; $('undo-delete-measurement').disabled = true;
  try {
    await api('/admin/measurements/' + encodeURIComponent(deletedMeasurement) + '/restore', { method: 'POST', admin: true });
    deletedMeasurement = null; $('undo-delete-measurement').hidden = true; await showJournal();
    await syncCatalog();
    $('journal-message').textContent = 'Замір повернуто в журнал. Щоб знову використати його налаштування, візьми за основу й збережи.';
  } catch (error) { $('journal-message').textContent = error.message; }
  finally { busy = false; $('undo-delete-measurement').disabled = false; }
}
async function showHistory(id) {
  const target = $('record-history'); target.textContent = 'Завантажую…';
  try {
    const { history } = await api('/admin/history/' + encodeURIComponent(id), { admin: true });
    target.innerHTML = history.length ? history.map(row => `<details class="extra"><summary>${esc(date(row.updatedAt))} · версія ${row.revision}</summary>${numbersList(row)}${(row.notes || []).map(note => `<p>${esc(note)}</p>`).join('')}</details>`).join('') : '<p>Цей рядок ще не змінювали.</p>';
  } catch (error) { target.textContent = error.message; }
}
function importOld() {
  const entries = Object.entries(state.overrides).filter(([key]) => RECIPES.some(row => key.startsWith(row.id + ':')));
  $('record-content').innerHTML = '<p>Старі уточнення з цього пристрою. Обери запис, перевір його й збережи як замір.</p>' + entries.map(([key]) => { const [id, mode, color] = key.split(':'); const row = RECIPES.find(r => r.id === id); return `<p><button type="button" class="secondary" data-old="${esc(key)}">${esc(cableLabel(row.cableId))} ${fmt(row.section)} · ${esc(colorLabel(color))} · ${mode === 'single' ? '№1' : '№1 і №2'}</button></p>`; }).join('');
  $('record-dialog').showModal();
}

// Close action menus before activating a second dialog, changing views or printing.
document.addEventListener('click', event => {
  const action = event.target.closest('.actions-menu button:not([data-close])');
  if (action) action.closest('dialog').close();
}, true);

document.addEventListener('click', event => {
  const target = event.target.closest('button, a'); if (!target) return;
  if ((target.dataset.edit || target.dataset.reuse || target.dataset.old) && (busy || !allowReplacement())) return;
  if (target.dataset.dialog) {
    const dialog = $(target.dataset.dialog);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  if (target.dataset.view) showView(target.dataset.view);
  if (target.dataset.close) $(target.dataset.close).close();
  if (target.classList.contains('source-link')) { event.preventDefault(); openSource(target.href); }
  if (target.dataset.record) openRecord(target.dataset.record);
  if (target.id === 'edit-working-speed') openWorkingSpeed();
  if (target.dataset.screw) lineEditor.open(target.dataset.screw, baseSetup(), setup(), setupPlanMarking, planDrum, $('color-length').value, state.rules.bath);
  if (target.id === 'tech-open') openTechnology(setup(), catalog, id => {
    $('cable').value = id;
    $('cable').dispatchEvent(new window.Event('change'));
  });
  if (target.id === 'toggle-extruder-2' && !planLocked() && !isThread(state.cableId)) {
    const current = setup();
    const mode = current.mode === 'single' ? 'dual' : 'single';
    const next = setupFor(state.cableId, state.section, catalog, planDrum?.color ?? 'blue', { material: selectedMaterial(), coreClass: planDrum?.coreClass, finalDiameter: state.finalDiameter, mode, allowColorOverride: true });
    if (number(current.effective.workingSpeed) > 0) { localSpeeds[runKey(next,setupPlanMarking)] = current.effective.workingSpeed; write(SPEED_STORAGE, localSpeeds); }
    if (planDrum) {
      planDrum.mode = mode;
      const drum = state.drums.find(row => row.id === planDrum.id);
      if (drum) drum.mode = mode;
    }
    state.setupExtruderModes[state.cableId] = mode;
    state.modePreferences[state.cableId] = mode;
    persist(); renderSetup(); haptic();
    $('toggle-extruder-2')?.focus({ preventScroll: true });
  }
  if (target.dataset.edit) { const base = RECIPES.find(r => r.id === target.dataset.edit); const info = setupFor(target.dataset.option, base.section, catalog, target.dataset.color || 'blue', { mode: target.dataset.mode, finalDiameter: target.dataset.diameter }); $('record-dialog').close(); showView('admin'); fillMeasurement({ ...info.stored, mode: info.mode, color: 'all', optionId: target.dataset.option, note: '', ...(isThread(target.dataset.option) ? { finalDiameter: info.finalDiameter } : {}) }); }
  if (target.dataset.history) void showHistory(target.dataset.history);
  if (target.dataset.reuse) { fillMeasurement(journal.find(row => row.id === target.dataset.reuse)); measurementDirty = true; saveDraft(); }
  if (target.dataset.deleteMeasurement) void deleteMeasurement(target.dataset.deleteMeasurement);
  if (target.dataset.old) {
    const [id, mode, color] = target.dataset.old.split(':'); const row = RECIPES.find(r => r.id === id);
    fillMeasurement({ ...row, ...(mode !== row.mode ? { extruder1: null, extruder2: null, maxSpeed: null } : {}), ...state.overrides[target.dataset.old], baseId: id, mode, color, note: 'Уточнення, збережене на цьому пристрої' });
    $('record-dialog').close(); saveDraft();
  }
});
$('thread-final-diameter').addEventListener('input', () => {
  state.finalDiameter = $('thread-final-diameter').value; persist(); renderSetup();
});
for (const id of ['cable', 'section', 'color']) $(id).addEventListener('change', () => {
  if (id === 'cable' || id === 'section') { planDrum = null; setupPlanMarking = false; }
  if (id === 'cable') { state.cableId = $('cable').value; if (!CABLES.find(c => c.id === state.cableId).sections.includes(state.section)) state.section = CABLES.find(c => c.id === state.cableId).sections[0]; }
  if (id === 'section') state.section = Number($('section').value);
  if (id === 'color') state.color = $('color').value;
  persist(); renderSelectors(); renderSetup(); haptic();
});
const photoImport = initPhotoImport({ state, planner, persist });
$('open-plan').addEventListener('click', () => showView('plan'));
$('return-to-plan').addEventListener('click', () => showView('plan'));
$('plan-control').addEventListener('click', () => {
  if (planDrum) planner.controlFor(planDrum.id, renderSetup);
});
$('copy-plan').addEventListener('click', () => void copyPlan()); $('print-plan').addEventListener('click', () => window.print());
$('table-filter').innerHTML = '<option value="">Усі проводи</option>' + cableOptions(); $('table-filter').value = state.cableId;
$('table-filter').addEventListener('change', renderTable); $('refresh-table').addEventListener('click', () => void syncCatalog(true));
$('archive-history').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const [fresh, history] = await Promise.all([loadCatalog(), api('/admin/archive', { admin: true })]);
    download('zavod-history.json', { ...catalogArchive(fresh), ...history });
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
$('retry-admin').addEventListener('click', () => void enterAdmin());
const visitsPerPage = 10;
let visits = [], visitOffset = 0;
function renderVisits() {
  const rows = visits.slice(visitOffset, visitOffset + visitsPerPage);
  $('visits-list').innerHTML = rows.length ? rows.map(row =>
    `<p><b>${esc(row.first_name || 'Без імені')}</b> ${row.username ? '@' + esc(row.username) : ''} · ID ${esc(row.telegram_id)}<br><small>${esc(date(row.visited_at))}</small></p>`
  ).join('') : '<p>Відвідувань поки немає.</p>';
  $('visits-range').closest('nav').hidden = visits.length <= visitsPerPage;
  $('visits-range').textContent = `${visitOffset + 1}–${visitOffset + rows.length} із ${visits.length}`;
  $('visits-prev').disabled = visitOffset === 0;
  $('visits-next').disabled = visitOffset + rows.length >= visits.length;
}
$('visits-prev').onclick = () => { visitOffset -= visitsPerPage; renderVisits(); };
$('visits-next').onclick = () => { visitOffset += visitsPerPage; renderVisits(); };
$('visits-panel').addEventListener('toggle', async event => {
  if (!event.currentTarget.open || !authorized) return;
  $('visits-range').closest('nav').hidden = true;
  $('visits-list').textContent = 'Завантажую…';
  try {
    const result = await api('/admin/visits', { admin: true });
    visits = result.visits; visitOffset = 0; renderVisits();
  } catch (error) { $('visits-list').textContent = error.message; }
});
$('new-measurement').addEventListener('click', () => {
  if (busy) return;
  if (!$('journal').hidden && measurementDirty) {
    $('journal').hidden = true; $('measurement-form').hidden = false;
    $('new-measurement').textContent = '＋ Новий замір';
    $('new-measurement').setAttribute('aria-pressed', 'true');
    $('show-journal').setAttribute('aria-pressed', 'false');
    return;
  }
  if (!allowReplacement()) return;
  if (formReady) {
    loadSelectedMeasurement(formValues().mode);
  } else newMeasurement();
  saveDraft();
});
$('show-journal').addEventListener('click', () => { if (!busy) void showJournal(); }); $('more-journal').addEventListener('click', () => void showJournal(true));
$('undo-delete-measurement').addEventListener('click', () => void undoDeleteMeasurement());
$('refresh-measurement').addEventListener('click', async () => {
  if (busy) return;
  const refreshed = await syncCatalog();
  if (!refreshed) { $('save-message').textContent = 'Не вдалося оновити таблицю. Введені значення залишилися у формі.'; return; }
  const input = formValues(); expectedRevision = exactRevision(input.baseId, input.color, input.optionId, input.mode, input.finalDiameter);
  const renewed = refreshPendingMeasurements(pendingSave, { revisionFor: mode => exactRevision(input.baseId, input.color, input.optionId, mode, input.finalDiameter), createId: () => crypto.randomUUID() });
  saveDraft();
  $('refresh-measurement').hidden = true;
  $('save-message').textContent = renewed ? 'Таблицю оновлено. Перевір свої значення й натисни «Зберегти замір»: незавершений режим буде записано як новий замір. Уже збережений режим не дублюється.' : 'Таблицю оновлено. Введені значення залишилися у формі — перевір їх і натисни «Зберегти замір».';
});
$('import-old').addEventListener('click', importOld);
$('measure-cable').addEventListener('change', () => {
  $('measure-section').innerHTML = sectionOptions($('measure-cable').value);
  loadSelectedMeasurement(undefined, true);
});
$('measure-section').addEventListener('change', () => loadSelectedMeasurement(undefined, true));
$('measure-final-diameter').addEventListener('focus', saveDraft);
$('rpm-pair').addEventListener('change', event => {
  for (const key of ['extruder1','extruder2']) {
    $('measurement-form').elements.namedItem(key).inputMode = event.target.checked ? 'text' : 'decimal';
  }
});
$('measure-final-diameter').addEventListener('change', () => { loadSelectedMeasurement(undefined, true); });
$('measurement-form').addEventListener('input', event => {
  if (event.target.id === 'rpm-pair') return;
  if (event.target.tagName === 'SELECT') {
    if (event.target.id === 'measure-material' || event.target.name.startsWith('leadBasis')) { measurementDirty = true; saveDraft(); updateMeasurementHints(); }
    return;
  }
  if (event.target.id === 'measure-final-diameter') return;
  measurementDirty = true;
  if (['extruder1', 'extruder2'].includes(event.target.name)) updateMeasurementControls();
  saveDraft();
});
$('measurement-form').addEventListener('submit', event => void saveMeasurement(event));
$('working-speed-input').addEventListener('input', previewWorkingSpeed);
$('working-speed-form').addEventListener('submit', event => { event.preventDefault(); saveWorkingSpeed(); });
$('reset-working-speed').addEventListener('click', () => saveWorkingSpeed(true));
let visitRecorded = false, photoStartHandled = false;
function startTelegram() {
  initTelegram();
  if (!visitRecorded && window.Telegram?.WebApp?.initData) { visitRecorded = true; void api('/visit', { method: 'POST', admin: true }).catch(() => {}); }
  if (window.Telegram?.WebApp?.initDataUnsafe?.start_param === 'admin' && view === 'setup') showView('admin');
  const photoStart = window.Telegram?.WebApp?.initDataUnsafe?.start_param;
  if (!photoStartHandled && /^photo_[a-f0-9]{32}$/.test(photoStart ?? '')) {
    photoStartHandled = true;
    showView('plan');
    void photoImport.openBatch(photoStart.slice(6));
  }
}
showLocalCatalog(); renderSelectors(); renderSetup(); startTelegram();
window.addEventListener('load', startTelegram, { once: true });
if (new URLSearchParams(window.location.search).get('admin') === '1') showView('admin');
else if (new URLSearchParams(window.location.search).get('plan') === '1') showView('plan');
