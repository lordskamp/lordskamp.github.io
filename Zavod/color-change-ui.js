import { firstColorPoint, fmt, positive } from './core.js?v=61';
import { colorLeadFor, estimateColorLead1, estimateColorLead2, BYPASS_TRIALS, COLOR_LEAD1_RUN, COLOR_LEAD2_RUN, DECEMBER_NOTES } from './color-lead.js?v=62';
import { materialOf } from './materials.js?v=61';
import { MARKING_MAX_SPEED } from './marking.js?v=62';

const $ = id => document.getElementById(id);
const measured = lead => lead.source === 'practical' || lead.method === 'measured-value';
const guide = lead => ['operator-anchor', 'operator-interpolation'].includes(lead.method);

export function changeButton(values, length, bath, action = 'setup') {
  const leads = Array.isArray(values) ? values : [values];
  const first = leads[0];
  const { stopAt } = firstColorPoint(length, bath, 0);
  const badLength = String(length ?? '').trim() && stopAt === null;
  const readings = leads.map(lead => {
    const end = lead.basis === 'end';
    const { at } = firstColorPoint(length, bath, lead.value, lead.basis);
    const late = end && at !== null && at > stopAt;
    const exact = measured(lead);
    const source = exact ? 'Практичний замір' : guide(lead) ? 'За класом · низька впевненість'
      : lead.method === 'default-lead' ? 'Налаштування' : 'Прогноз · низька впевненість';
    const hint = lead.value == null ? 'Бракує даних' : stopAt !== null && at === null ? 'До початку барабана'
      : late ? 'Після зупинки · звірити' : lead.value === 0 && !end ? 'Після зупинки'
      : `За ${fmt(lead.value)} м до ${end ? 'кінця' : 'стопу'}`;
    const remaining = end && at != null && !late ? `<small>До стопу ${fmt(stopAt - at)} м</small>` : '';
    const counter = at === null || late ? '—' : (exact ? '' : '≈') + fmt(at);
    return `<span>Колір №${lead.extruder}, м<strong>${counter}</strong><small>${hint}</small>${remaining}<small>${lead.value == null ? 'Перевір пару' : source}</small></span>`;
  }).join('');
  return `<button type="button" class="color-change" data-${action}="first-change" aria-haspopup="dialog">
    ${readings}<span>Зупинка, м<strong>${fmt(stopAt)}</strong><small>${badLength ? 'Перевір довжину' : materialOf(first.material) ?? 'Пластик —'}</small>
    <small>${fmt(first.speed)} м/хв · Деталі</small></span>
    <span class="sr-only">Джерела та пробний розрахунок зміни кольору</span></button>`;
}

export function colorSources(info) {
  const runs = [COLOR_LEAD1_RUN, COLOR_LEAD2_RUN].map(r => `№${r.extruder} · ${r.lead} м до зупинки при ${r.speed} м/хв і ${r.rpm} об/хв`);
  const observations = BYPASS_TRIALS.map(r => `№${r.extruder} · ${r.material ?? 'пластик невідомий'} · ${r.rpm} об/хв · ${r.seconds} с`);
  const ref = info.forecast?.colorLead2Model;
  const [a, b] = DECEMBER_NOTES;
  return `<details><summary>Заміри й розрахунок зміни кольору</summary>
    <p>На лінії · пластик не уточнено.<br>${runs.join('<br>')}</p>
    <p>Байпас · до першої появи кольору.<br>${observations.join('<br>')}</p>
    <p>№1 · Для Docento та Padana використано середні оберти до появи кольору на байпасі. Обидва заміри Docento вище 60 об/хв. Для PPI й невказаного пластику орієнтиром є заїзд на 700 м.</p>
    <p>№2 · На байпасі до появи кольору в середньому 856,7 оберта. На лінії до зупинки вийшло 473,5 оберта. Чим далі метри за оберт від 510/105, тим слабше враховуємо поправку лінії. Це припущення.</p>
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
    const origin = l.method === 'material-bypass' ? ' · байпас' : l.method === 'first-line-trial' ? ' · заїзд 320/67'
      : l.method === 'second-local-trial' ? measured(l) ? ' · заїзд 510/105' : ' · байпас і заїзд 510/105' : '';
    const details = l.turns ? ` · ${measured(l) ? '≈' : ''}${fmt(l.turns,1)} обертів · ${fmt(l.minutes,2)} хв` : '';
    return `№${l.extruder} · ${source} · ${fmt(l.value)} м до ${basis}${origin}${details}`;
  }).join('\n');
  $('color-run-material').textContent = material ?? 'Пластик не вказано';
  function update() {
    const v = positive(speed.value);
    if (marking && v > MARKING_MAX_SPEED) { preview.textContent = 'З маркуванням максимум 150 м/хв.'; return; }
    preview.textContent = leads.map(l => {
      const i = l.extruder, rpm = positive($('color-rpm-' + i).value);
      if (!v || !rpm) return `№${i} · введи швидкість і оберти`;
      const trial = measured(l) && v === l.speed && rpm === l.rpm ? l
        : i === 1 ? estimateColorLead1({ speed: v, rpm, material }) : estimateColorLead2({ speed: v, rpm, material });
      if (trial.value === null) return `№${i} · перевір швидкість і оберти`;
      const point = firstColorPoint(length, bath, trial.value, trial.basis);
      if (point.at != null && point.at > point.stopAt) return `№${i} · замір від кінця дає точку після зупинки`;
      return `№${i} · ${measured(trial) ? 'замір · за ' : 'за ≈'}${fmt(trial.value)} м до ${trial.basis === 'end' ? 'кінця' : 'стопу'}${point.at !== null ? ' · на ' + fmt(point.at) + ' м' : point.stopAt === null ? '' : ' · до початку барабана'}`
        + (material === 'Docento' && i === 1 && rpm > 60 ? ' · вище межі Docento' : '');
    }).join('\n');
  }
  form.oninput = update;
  form.onsubmit = event => { event.preventDefault(); dialog.close(); };
  update(); dialog.showModal();
}

export function setupLeads(info) {
  return (info.mode === 'dual' ? [1,2] : [1]).map(i => info.colorLeads?.[i - 1] ?? colorLeadFor(info, i));
}
