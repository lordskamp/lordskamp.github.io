import { firstColorPoint, fmt, positive } from './core.js?v=61';
import { colorLeadFor, estimateColorLead1, estimateColorLead2, BYPASS_TRIALS, COLOR_LEAD1_RUN, COLOR_LEAD2_RUN, PVS_DOCENTO_RUN, DECEMBER_NOTES } from './color-lead.js?v=68';
import { docentoAdvice, materialOf } from './materials.js?v=68';
import { MARKING_MAX_SPEED } from './marking.js?v=68';

const $ = id => document.getElementById(id);
const measured = lead => lead.source === 'practical' || lead.method === 'measured-value';
const guide = lead => ['operator-anchor', 'operator-interpolation'].includes(lead.method);

function leadSource(lead) {
  if (lead.value == null) return 'Перевір пару';
  if (measured(lead)) return 'Практичний замір';
  if (guide(lead)) return 'За класом';
  if (lead.method === 'default-lead') return 'Налаштування';
  return lead.confidence === 'medium' ? 'Прогноз за журналом · ' + lead.sampleCount + ' шт.' : 'Прогноз';
}

// The right-hand column always means a counter reading. The advance and its
// origin stay with the action, even for measurements taken from the cable end.
function eventRow({ title, at, approximate, hint, stop, warning }) {
  const reading = at == null ? '—' : fmt(at);
  return `<div class="event-row${stop ? ' stop' : ''}${warning ? ' invalid' : ''}"><strong class="counter${reading.length > 7 ? ' long' : ''}">${approximate && at != null ? '<span class="estimate-mark">≈</span>' : ''}${reading}<small> м</small></strong><b>${title}</b><small>${hint}</small></div>`;
}

export function changeButton(values, length, bath, action = 'setup', plan = null) {
  const leads = Array.isArray(values) ? values : [values];
  const { stopAt } = firstColorPoint(length, bath, 0);
  const badLength = Boolean(String(length ?? '').trim()) && stopAt === null;
  const rows = leads.map(lead => {
    const end = lead.basis === 'end';
    const event = plan?.events.find(item => item.extruder === lead.extruder);
    const point = firstColorPoint(length, bath, lead.value, lead.basis);
    const late = end && point.at !== null && point.at > stopAt;
    const at = plan ? event?.at ?? null : late ? null : point.at;
    const after = !end && lead.value === 0;
    const warning = lead.value == null || (stopAt != null && at == null);
    const advance = lead.value == null ? 'Бракує даних' : late ? 'Після зупинки · звірити'
      : stopAt !== null && at === null ? 'До початку барабана' : after ? 'Після зупинки'
      : `За ${fmt(lead.value)} м до ${end ? 'кінця' : 'стопу'}`;
    const origin = ' · ' + leadSource(lead);
    return { title: `Перемкнути №${lead.extruder}${event ? ' · ' + event.dye.toLowerCase().replaceAll(' ', '\u00a0') : ''}`,
      at, approximate: !measured(lead), warning, after, hint: advance + origin };
  });
  rows.push({ title: 'Зупинка', at: stopAt, stop: true, warning: badLength,
    hint: badLength ? 'Перевір довжину' : `У ванні ${fmt(bath)} м` });
  // No length yet? Retain screw order. A zero lead is an action after the stop.
  if (stopAt != null) rows.sort((a, b) => (a.at ?? -1) - (b.at ?? -1) || Number(!!a.after) - Number(!!b.after));
  const estimated = leads.filter(l => !measured(l) && l.value != null);
  const confidence = ['low','medium'].map(level => {
    const group = estimated.filter(l => (l.confidence ?? 'low') === level);
    if (!group.length) return '';
    const name = level === 'medium' ? 'Середня впевненість' : 'Низька впевненість';
    return (group.length === leads.length ? '≈ ' : '№' + group[0].extruder + ' · ') + name;
  }).filter(Boolean).join('<br>');
  const trial = leads.length ? `<button type="button" class="text-action color-change" data-${action}="first-change" aria-haspopup="dialog">Пробний розрахунок</button>` : '';
  return `<div class="event-list" aria-label="Покази лічильника${materialOf(leads[0]?.material) ? ' · ' + materialOf(leads[0].material) : ''}">${rows.map(eventRow).join('')}</div>
    <div class="trial-line">${confidence ? '<small>' + confidence + '</small>' : ''}${trial}</div>`;
}

export function colorSources(info, leads = setupLeads(info)) {
  const origins = leads.map(lead => `№${lead.extruder} · ${leadSource(lead)}`).join('<br>');
  const runs = [COLOR_LEAD1_RUN, COLOR_LEAD2_RUN].map(r => `№${r.extruder} · ${r.lead} м до зупинки при ${r.speed} м/хв і ${r.rpm} об/хв`);
  const observations = BYPASS_TRIALS.map(r => `№${r.extruder} · ${r.material ?? 'пластик невідомий'} · ${r.rpm} об/хв · ${r.seconds} с`);
  const ref = info.forecast?.colorLead2Model;
  const pvs = PVS_DOCENTO_RUN;
  const [a, b] = DECEMBER_NOTES;
  return `<details><summary>Заміри й розрахунок зміни кольору</summary>
    <p>${origins}</p>
    <p>Щоб уточнити прогноз, у плані відкрий «Контроль і журнал». Запиши пластик, обидва кольори, швидкість і фактичні оберти, SIKORA, дію шнека, метри до зупинки та брак. Вкажи 0 м, якщо браку не було.</p>
    <p>Середня впевненість потребує щонайменше двох різних барабанів без браку в подібному режимі. Розкид обертів до зупинки має бути до 10% від медіани. У плані звіряємо однаковий перехід кольорів, на головній без барабана потрібні різні переходи. Поза діапазоном замірів впевненість низька.</p>
    <p>ПВС 1,5 · Padana · 400 м/хв · №1/№2 81/118 об/хв · SIKORA 2,80 мм. Старі 2000 м відраховували до кінця.</p>
    <p>На лінії · пластик не уточнено.<br>${runs.join('<br>')}</p>
    <p>ПВС 1,5 · Docento · ${pvs.speed} м/хв · №1/№2 ${pvs.rpm1}/${pvs.rpm} об/хв. №2 перемкнули за ${pvs.lead} м до зупинки. SIKORA · ізоляція 2,87 мм. Для №1 рекомендовано до 60 об/хв.</p>
    <p>Байпас · до першої появи кольору.<br>${observations.join('<br>')}</p>
    <p>№1 · Для Docento та Padana використано середні оберти до появи кольору на байпасі. Обидва заміри Docento вище 60 об/хв. Для PPI й невказаного пластику орієнтиром є заїзд на 700 м.</p>
    <p>№2 · На байпасі до появи кольору в середньому 856,7 оберта. До зупинки на ПВС 1,5 з Docento вийшло 733,3 оберта. Для решти режимів орієнтиром є 473,5 оберта за заїздом 510/105. Що більше відрізняються метри за оберт від обраного заїзду, то менша його вага в прогнозі. Це припущення.</p>
    ${ref?.value != null ? `<p>Окремий орієнтир №2 за класом жили · ${fmt(ref.value)} м до зупинки.</p>` : ''}
    <p>Для прогнозу множимо швидкість на кількість обертів до переходу й ділимо на об/хв. Прогнозовані оберти до появи кольору та метри випередження округлюємо вниз, щоб перемкнути пізніше. Фактичні заміри залишаємо без змін. Відлік «до кінця» зберігає початкову прив’язку. Повне вимкнення екструдера враховується окремо від подачі 0%.</p>
    <p>11 грудня · Ø${fmt(a.wire)} → ${fmt(a.outer)} мм, ${a.speed} м/хв, №1/№2 ${a.rpm1}/${a.rpm2}. Жовто-зелений → синій. Подача 0% за ${a.lead1}/${a.lead2} м до кінця. Останні ≈${a.whiteGreenApprox} м біло-зелені, №2 вдало. Точка у ванні невідома.</p>
    <p>Ø${fmt(b.wire)} → ${fmt(b.outer)} мм, №1/№2 ${fmt(b.rpm1)}/${b.rpm2}. Для №2 ${b.lead2} м замало. Швидкість невідома. Обидва заїзди без точної прив’язки до зупинки збережено для звірки.</p></details>`;
}

// A trial never changes the active setup or the queue. In particular, an
// old persisted 320/67 example must not replace the current cable's pair.
export function editColorRun(leads, length, bath, marking) {
  const dialog = $('color-run-dialog'), form = $('color-run-form'), speed = $('color-run-speed');
  const preview = $('color-run-preview'), material = materialOf(leads[0].material);
  speed.value = leads[0].speed ?? '';
  for (const i of [1,2]) {
    const input = $('color-rpm-' + i), lead = leads.find(row => row.extruder === i);
    input.closest('label').hidden = !lead;
    input.value = lead?.rpm ?? '';
  }
  $('color-run-note').textContent = leads.map(l => {
    const basis = l.basis === 'end' ? 'кінця' : 'зупинки';
    const source = measured(l) ? 'Практичний замір' : guide(l) ? 'Орієнтир за класом' : l.value == null ? 'Немає даних' : 'Прогноз';
    const origin = l.method === 'journal-turns' ? ' · журнал, барабанів ' + l.sampleCount + ' · середня впевненість'
      : l.method === 'material-bypass' ? ' · байпас' : l.method === 'first-line-trial' ? ' · заїзд 320/67'
      : l.method === 'second-pvs-docento' ? ' · ПВС 1,5 · заїзд 300/100'
      : l.method === 'second-local-trial' ? measured(l) ? ' · заїзд 510/105' : ' · байпас і заїзд 510/105' : '';
    const point = firstColorPoint(length, bath, l.value, l.basis);
    const remaining = l.basis === 'end' && point.at != null && point.stopAt >= point.at ? ' · до зупинки ' + fmt(point.stopAt - point.at) + ' м' : '';
    const details = l.turns ? ` · ${measured(l) ? '≈' : ''}${fmt(l.turns,1)} обертів · ${fmt(l.minutes,2)} хв` : '';
    const sample = PVS_DOCENTO_RUN;
    const at = firstColorPoint(length, bath, sample.lead, sample.basis).at;
    const observation = l.method === 'second-pvs-docento' && !measured(l)
      ? `\n№2 · Замір при ${sample.speed} м/хв і ${sample.rpm} об/хв · ${fmt(sample.lead)} м до зупинки${at == null ? '' : ' · на ' + fmt(at) + ' м'}` : '';
    return `№${l.extruder} · ${source} · ${fmt(l.value)} м до ${basis}${remaining}${origin}${details}${observation}`;
  }).join('\n');
  $('color-run-material').textContent = material ?? 'Пластик не вказано';
  function update() {
    const v = positive(speed.value);
    if (marking && v > MARKING_MAX_SPEED) { preview.textContent = 'З маркуванням максимум 150 м/хв.'; return; }
    preview.textContent = leads.map(l => {
      const i = l.extruder, rpm = positive($('color-rpm-' + i).value);
      if (!v || !rpm) return `№${i} · введи швидкість і оберти`;
      const trial = v === l.speed && rpm === l.rpm ? l
        : i === 1 ? estimateColorLead1({ speed: v, rpm, material })
          : estimateColorLead2({ optionId: l.optionId, section: l.section, conductorClass:l.conductorClass, sikoraOuter: l.sikoraOuter, speed: v, rpm, material });
      if (trial.value === null) return `№${i} · перевір швидкість і оберти`;
      const point = firstColorPoint(length, bath, trial.value, trial.basis);
      if (point.at != null && point.at > point.stopAt) return `№${i} · замір від кінця дає точку після зупинки`;
      return `№${i} · ${measured(trial) ? 'замір · за ' : 'за ≈'}${fmt(trial.value)} м до ${trial.basis === 'end' ? 'кінця' : 'стопу'}${point.at !== null ? ' · на ' + fmt(point.at) + '\u00a0м' : point.stopAt === null ? '' : ' · до початку барабана'}`
        + (i === 1 && docentoAdvice(material, rpm) ? ' · рекомендовано до 60 об/хв' : '');
    }).join('\n');
  }
  form.oninput = update;
  form.onsubmit = event => { event.preventDefault(); dialog.close(); };
  update(); dialog.showModal();
}

export function setupLeads(info) {
  return (info.mode === 'dual' ? [1,2] : [1]).map(i => info.colorLeads?.[i - 1] ?? colorLeadFor(info, i));
}
