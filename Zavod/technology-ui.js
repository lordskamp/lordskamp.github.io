import { fmt, number, colorName } from './core.js?v=61';
import { PIGMENTS } from './technology.js?v=59';
import { findVariants } from './catalog-options.js?v=59';
import { csv, catalogArchive } from './store.js?v=68';
import { docentoAdvice, materialOptions } from './materials.js?v=68';
import { leadBasis, scaleColorLead } from './color-lead.js?v=68';

export const journalKey = 'zavod-control-v1';
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const show = v => v == null ? '—' : typeof v === 'number' ? fmt(v, 3) : esc(v);
const fields = { extruder1: 'Шнек №1, об/хв', extruder2: 'Шнек №2, об/хв', workingSpeed: 'Швидкість, м/хв', dorn: 'Дорн, мм', matrix: 'Матриця, мм',
  sikoraWire: 'SIKORA · жила, мм', sikoraOuter: 'SIKORA · ізоляція, мм', colorLead1: 'Барвник №1, м', colorLead2: 'Барвник №2, м' };
const table = (heads, rows) => `<div class="tech-table"><table><thead><tr>${heads.map(h => '<th>' + esc(h) + '</th>').join('')}</tr></thead><tbody>${rows.map(row => '<tr>' + row.map(v => '<td>' + show(v) + '</td>').join('') + '</tr>').join('')}</tbody></table></div>`;
const details = (title, body) => `<details><summary>${esc(title)}</summary>${body}</details>`;

function panel(title, body) {
  const dialog = document.getElementById('tech-dialog');
  dialog.innerHTML = `<div class="dialog-head"><h2>${esc(title)}</h2><button type="button" class="close" data-close="tech-dialog" aria-label="Закрити">×</button></div>${body}`;
  dialog.showModal();
  dialog.scrollTop = 0;
  return dialog;
}
export function download(name, value) {
  const link = document.createElement('a');
  const json = name.endsWith('.json');
  link.href = URL.createObjectURL(new Blob([json ? JSON.stringify(value, null, 2) : value], { type: json ? 'application/json' : 'text/csv;charset=utf-8' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
export function historyRows() {
  const records = JSON.parse(localStorage.getItem(journalKey) ?? '[]');
  if (!Array.isArray(records)) throw new Error('Невідомий формат журналу');
  return records;
}
export function localTransitions() {
  try { return historyRows().filter(r => r?.scrap === 0 && (r.lead1 != null || r.lead2 != null)); }
  catch { return []; }
}
function limits(info) {
  const { row: r, card: c } = info;
  return `<p>Ø жили · мін. ${show(r.wireMin)} / ном. ${show(r.wireNom)} / макс. ${show(r.wireMax)} мм<br>
    Ø готової · мін. ${show(r.outerMin)} / ном. ${show(r.outerNomText ?? r.outerNom)} / макс. ${show(r.outerMax ?? (c.profile?.ceiling ? r.outerNom : null))} мм<br>
    Ізоляція · мін. ${show(r.thicknessMin)} / ном. ${show(r.thicknessNom)} мм<br>
    Spark Tester · ${show(r.testKV)} кВ · ПВХ ${show(r.pvcKgKm)} кг/км</p>`;
}
function rules({ card, option }) {
  const p = card.profile;
  const notes = [p?.rule, p?.dye && 'Барвник 0,5–1%.',
    option.cardId === 'vvg-p-066' && 'ВВГнгд-П є на обкладинці без окремого числового рядка.',
    option.cardId === 'ysly-shared' && 'JZ — захисна й нумеровані чорні, OZ — нумеровані чорні. Для YSLY-JZ/OZ інтервал до 25 мм, Faber до 20 мм. Для JB/OB звір кольори із замовленням.',
    p?.pigments && Object.entries(PIGMENTS).map(([color, code]) => colorName(color) + ' · ' + code).join(' / ')];
  return notes.filter(Boolean).map(n => '<p>' + esc(n) + '</p>').join('');
}
function comparisonTable(rows) {
  const headings = ['Параметр', 'Практика', 'Прогноз', 'Карта'];
  const active = headings.map((_, i) => i).filter(i => rows.some(row => row[i] != null));
  const header = active.map(i => '<th scope="col">' + headings[i] + '</th>').join('');
  const body = rows.map(row => {
    const values = active.slice(1).map(i => {
      if (row[i] == null) return '<td class="missing">—</td>';
      return `<td><small>${headings[i]}</small>${i === 2 ? '≈ ' : ''}${show(row[i])}</td>`;
    }).join('');
    const empty = row.slice(1).every(v => v == null);
    return `<tr><th scope="row">${esc(row[0])}${empty ? '<small>Немає даних</small>' : ''}</th>${values}</tr>`;
  }).join('');
  return `<table class="comparison"><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>`;
}

export function comparison(info) {
  const { card, row, option, stored } = info, p = card.profile;
  const keys = Object.keys(fields).filter(key => !info.noDye || ['extruder1','workingSpeed','dorn','matrix'].includes(key));
  const operating = info.manualSpeed || info.lineRun || info.speedWarning ? '<p>Робочий режим · ' + show(info.effective.workingSpeed)
    + ' м/хв · №1 ' + show(info.effective.extruder1) + ' / №2 ' + show(info.effective.extruder2) + '</p>' : '';
  const comparisonRows = keys.map(k => {
    if (k.startsWith('colorLead')) {
      const lead = info.colorLeads?.[Number(k.at(-1)) - 1];
      const observed = info.practical[k];
      const basis = leadBasis(Number(k.at(-1)), stored.fieldSources?.[k]?.basis ?? stored['leadBasis' + k.at(-1)]);
      const measured = lead?.source === 'practical';
      const actual = measured ? lead.value : observed;
      const origin = measured ? lead.basis : basis;
      return [fields[k], actual == null ? null : fmt(actual) + (origin === 'end' ? ' до кінця' : ' до зупинки'),
        lead?.source === 'forecast' && lead.value != null ? fmt(lead.value) + (lead.basis === 'end' ? ' до кінця' : ' до зупинки') : null, null];
    }
    const adjusted = info.manualSpeed && ['extruder1','extruder2','workingSpeed'].includes(k);
    return [fields[k], info.practical[k], p && ['dorn','matrix'].includes(k) ? null : adjusted ? info.effective[k] : info.forecast[k], info.reference[k]];
  });
  const provenance = keys.filter(k => info.practical[k] != null).map(k => {
    const meta = stored.fieldSources?.[k === 'workingSpeed' ? 'maxSpeed' : k];
    const annotation = info.annotations?.find(a => a[4] === info.practical[k] || k.startsWith('extruder') && a[3].startsWith('Шнек'));
    const origin = meta?.measurementId ? 'Замір ' + meta.measurementId : meta?.source ?? annotation?.[0] ?? stored.source;
    return '<p>' + esc(fields[k]) + ' · ' + show(origin) + (k.startsWith('extruder') ? ' · V ' + show(meta ? meta.speed : info.rpmSpeedBasis?.[k]) : '') + '</p>';
  }).join('');
  const extras = [
    row.dornAlternative != null && 'Інший дорн · ' + show(row.dornAlternative) + ' мм',
    row.construction && 'Конструкція · ' + esc(row.construction),
    row.note && esc(row.note),
    row.speedAlternative && 'Режим · ' + esc(row.speedAlternative) + ' м/хв',
    info.forecast.borrowedFrom?.length && 'Аналоги прогнозу · ' + esc(info.forecast.borrowedFrom.join(', ')),
  ].filter(Boolean).join('<br>');
  const zones = p?.e1 ? details('Температури PDF · °C', table(['Зона', '№1', '№2'], p.e1.map((v,i) => [i + 1, v, p.e2[i]]))
    + '<p>Допуск ± °C · №1 ' + show(p.tolerance?.[0]) + ' / №2 ' + show(p.tolerance?.[1]) + '</p>') : '';
  return `<p>${esc(option.label)} · ${info.noDye ? 'Нитка' : show(row.section) + ' мм² · клас ' + show(info.coreClass)} · ${show(info.material ?? 'Пластик не вказано')}
    · ${info.mode === 'dual' ? '№1 + №2' : info.mode === 'single' ? '№1' : 'Режим не уточнено'}</p>
    ${(info.warnings ?? []).map(w => '<p class="tech-alert">' + esc(w) + '</p>').join('')}
    ${comparisonTable(comparisonRows)}
    ${operating}
    ${details('Деталі порівняння', (extras ? '<p>' + extras + '</p>' : '') +
      '<p>— Немає даних або інший режим. Прогноз обертів при швидкості №1 / №2 · ' +
      show((info.manualSpeed ? info.rpmSpeedBasis : info.forecast.rpmSpeedBasis)?.extruder1) + ' / ' +
      show((info.manualSpeed ? info.rpmSpeedBasis : info.forecast.rpmSpeedBasis)?.extruder2) + ' м/хв.</p>')}
    ${provenance ? details('Джерела практичних значень', provenance) : ''}
    ${info.noDye ? '' : details('Допуски та випробування', limits(info))}
    ${zones}${details('Умови й примітки карти', '<p>' + [p && 'PDF с. ' + (p.pages ?? p.page), option.standard, option.voltage, p?.material, card.source].filter(Boolean).map(esc).join(' · ') + '</p>' + rules(info) + (card.notes ?? []).map(n => '<p>' + esc(n) + '</p>').join(''))}`;
}
export function openTechnology(info, catalog, select) {
  const dialog = panel('Технологічна карта', comparison(info) + `
    <label>Знайти іншу карту<input type="search" placeholder="Марка або стара назва" value="${esc(info.option.brand)}"></label>
    <div class="tech-options"></div>
    ${details('Експорт із цього пристрою', '<p>Поточні рецепти й доступні калібрування. Архів також містить карти, рукописи й відповідності ID. Локальний журнал зберігається окремо.</p><button data-save="archive" class="secondary">Архів JSON</button> <button data-save="csv" class="secondary">Таблиця CSV</button> <button data-save="journal" class="secondary">Журнал JSON</button>')}`);
  const input = dialog.querySelector('input');
  const list = dialog.querySelector('.tech-options');
  function render() {
    list.innerHTML = findVariants(input.value).map(o =>
      `<button class="secondary" data-option="${esc(o.id)}" ${o.id === info.option.id ? 'disabled' : ''}>${esc(o.label)} · ${o.sections.includes(info.row.section) ? show(info.row.section) + ' мм²' : 'інший переріз'}</button>`).join('') || 'Нічого не знайдено';
  }
  input.oninput = render;
  render();
  list.onclick = e => {
    const id = e.target.dataset.option;
    if (id) { dialog.close(); select(id); }
  };
  dialog.querySelector('[data-save="archive"]').onclick = () => download('zavod-catalog.json', catalogArchive(catalog));
  dialog.querySelector('[data-save="csv"]').onclick = () => download('zavod.csv', csv(catalog));
  dialog.querySelector('[data-save="journal"]').onclick = e => {
    try { download('zavod-journal.json', historyRows()); } catch { e.target.textContent = 'Журнал недоступний'; }
  };
}

// Measurements here are local observations. They do not train the shared catalogue.
export function inspectControl(info, values) {
  const { card, row } = info;
  const errors = [];
  const advice = docentoAdvice(values.material, number(values.rpm1));
  if (advice) errors.push(advice);
  const check = (key, title, low, high) => {
    const value = number(values[key]);
    if (value == null) return;
    if ((low != null && value < low) || (high != null && value > high)) errors.push(title + ' поза межами карти');
  };
  check('wire', 'Ø жили', row.wireMin, row.wireMax);
  check('cooled', 'Ø після охолодження', row.outerMin, row.outerMax ?? (card.profile?.ceiling ? row.outerNom : null));
  check('minimum', 'Мінімальна товщина', row.thicknessMin, null);
  if (card.profile?.ceiling) check('mean', 'Середня товщина', row.thicknessMin, row.thicknessNom);
  else if ([8,13,22].includes(card.profile?.page)) check('mean', 'Середня товщина', row.thicknessNom, null);
  if (values.minimum != null && values.mean != null && values.minimum > values.mean) errors.push('Мінімальна товщина більша за середню');
  if (values.marking && values.speed > 150) errors.push('Принтер · понад 150 м/хв');
  return errors;
}

const checks = ['Заготовка', 'Ø жили', 'Матеріал', 'Товщина', 'Ø після охолодження', 'Колір', 'Маркування', 'Поверхня', 'Намотування', 'Spark Tester'];
export function compareLead(records, current, screw) {
  const lead = 'lead' + screw, rpm = 'rpm' + screw, action = 'action' + screw;
  if (current[lead] == null || !current.material || !current.from || !current.to || !current[action] || !current.basis || current[action] === 'off') return null;
  const prev = [...records].reverse().find(r => r.material === current.material && r.mode === current.mode
    && r.from === current.from && r.to === current.to && r.basis === current.basis
    && (r[action] === current[action] || screw === 1 && ['zero', 'switch'].includes(r[action]) && ['zero', 'switch'].includes(current[action]))
    && r[lead] != null && r.speed > 0 && r[rpm] > 0 && r.scrap === 0);
  if (!prev) return null;
  return scaleColorLead({ lead: prev[lead], baseSpeed: prev.speed, baseRpm: prev[rpm],
    speed: current.speed, rpm: current[rpm], sameMaterial: true, sameExtruder: true }).value;
}

export function openControl(drum, info, journal, next, onSave) {
  const dual = info.mode === 'dual', metal = !info.noDye;
  const numeric = { speed: 'V, м/хв', rpm1: '№1, об/хв', ...(dual ? { rpm2: '№2, об/хв' } : {}),
    cooled: 'Ø охол., мм', ...(metal ? { wire: 'Ø жили, мм', minimum: 'Мін. товщ., мм', mean: 'Сер. товщ., мм',
      sikoraWire: 'SIKORA 1, мм', sikoraOuter: 'SIKORA 2, мм', lead1: 'За, м · №1', ...(dual ? { lead2: 'За, м · №2' } : {}) } : {}), scrap: 'Брак, м' };
  const action = i => `<label>Дія №${i}<select name="action${i}"><option value="">—</option><option value="zero">Подача 0%</option><option value="switch">Зміна барвника</option><option value="off">Повністю вимкнено</option></select></label>`;
  const dialog = panel('Контроль · №' + ((journal ?? drum.name) || '—'), `<p>${esc(info.option.label)} · ${show(drum.length)} м</p>
    ${metal ? limits(info) : ''}${details('Звірити карту', comparison(info))}
    <form class="control-form"><h3>Перевірка перед пуском</h3><p class="quiet">Відміть перевірене також після зміни позиції.</p>
    <div class="tech-grid">${checks.filter((_,i) => metal || [0,2,4,7,8].includes(i)).map(c => '<label><input type="checkbox" name="check" value="' + c + '">' + c + '</label>').join('')}</div>
    <h3>Фактичні значення</h3><p class="quiet">Для прогнозу запиши пластик, швидкість, фактичні оберти, SIKORA, обидва кольори, дію та метри до зупинки. Якщо браку не було, введи 0 м. Невідоме залиш порожнім.</p>
    <div class="tech-grid"><label>Пластик<select name="material">${materialOptions(drum.material ?? info.material)}</select></label><label>Виробник / партія<input name="lot"></label>
    ${metal ? `<label>З кольору<input name="from" value="${esc(colorName(drum.color))}"></label><label>На колір<input name="to" value="${next && next.cableId !== 'thread-bundle' ? esc(colorName(next.color)) : ''}"></label>
    ${action(1)}${dual ? action(2) : ''}<label>Відлік<select name="basis"><option value="">—</option><option value="stop">До зупинки</option><option value="end">До кінця</option></select></label>` : ''}
    ${Object.entries(numeric).map(([key,label]) => `<label>${label}<input inputmode="decimal" name="${key}"></label>`).join('')}</div>
    <label>Примітка<input name="note"></label>
    <p role="status" class="tech-alert"></p><p>Лише на пристрої. Експорт у карті.</p><button class="primary">Зберегти запис</button></form>
    <h3>Журнал барабана</h3><div class="tech-history"></div>`);
  const form = dialog.querySelector('form'), history = dialog.querySelector('.tech-history');
  const status = form.querySelector('[role="status"]');
  function renderHistory() {
    try {
      const entries = historyRows().filter(r => r.drumId === drum.id && r.optionId === info.option.id && r.section === drum.section);
      history.innerHTML = entries.reverse().map(r => details(new Date(r.time).toLocaleString('uk-UA') + ' · №' + (r.journal ?? '—'),
        '<p>' + esc(r.checked.join(', ')) + '</p>' + table(['Вимір', 'Факт'], Object.entries(numeric).map(([key,label]) => [label, r[key]]))
        + '<p>' + esc([r.material,r.lot,r.from,r.to,
          ...[1,2].map(i => {
            const action = { zero: 'подача 0%', off: 'повністю вимкнено', switch: 'зміна барвника' }[r['action' + i]];
            return action && '№' + i + ' ' + action;
          }), { stop: 'до зупинки', end: 'до кінця' }[r.basis], r.note,...r.warnings].filter(Boolean).join(' · ')) + '</p>')).join('') || '<p class="quiet">Записів для цього барабана ще немає.</p>';
    } catch { status.textContent = 'Не вдалося прочитати локальний журнал.'; }
  }
  renderHistory();
  form.onsubmit = e => {
    e.preventDefault();
    const data = new FormData(form);
    const record = { ...Object.fromEntries(data), checked: data.getAll('check'), time: new Date().toISOString(), journal,
      drumId: drum.id, drumName: drum.name, optionId: info.option.id, section: drum.section, coreClass: info.coreClass,
      coreNumber: drum.coreNumber, length: drum.length, mode: info.mode, marking: drum.marking === true };
    delete record.check;
    for (const key of Object.keys(numeric)) {
      const raw = data.get(key).trim();
      record[key] = number(raw);
      if (raw && (record[key] == null || record[key] < 0 || (record[key] === 0 && !['lead1','lead2','scrap'].includes(key)))) {
        status.textContent = 'Перевір поле «' + numeric[key] + '»';
        return;
      }
    }
    record.warnings = inspectControl(info, record);
    try {
      const rows = historyRows();
      record.leadEstimate = [1,2].map(i => compareLead(rows, record, i));
      localStorage.setItem(journalKey, JSON.stringify([...rows, record]));
      status.textContent = ['Запис збережено', ...record.warnings, ...record.leadEstimate.flatMap((v,i) =>
        v == null ? [] : ['За попереднім переходом без браку №' + (i + 1) + ' ≈ ' + fmt(v) + ' м'])].join(' · ');
      renderHistory();
    } catch { status.textContent = 'Запис не збережено. Перевір доступ до пам’яті пристрою.'; return; }
    onSave?.();
  };
}
