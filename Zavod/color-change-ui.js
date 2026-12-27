import { firstColorPoint, fmt, positive } from './core.js?v=60';
import { estimateColorLead1, COLOR_LEAD1_RUN } from './color-lead.js?v=60';
import { MARKING_MAX_SPEED } from './marking.js?v=60';

const $ = id => document.getElementById(id);

export function validColorRun(run, marking = false) {
  const speed = positive(run?.speed), rpm = positive(run?.rpm);
  if (marking && speed > MARKING_MAX_SPEED) return null;
  return estimateColorLead1({ speed, rpm }).value === null ? null : { speed, rpm };
}

function guidance(lead, length, point) {
  if (String(length ?? '').trim() && point.stopAt === null) return 'Перевір довжину й метраж ванни';
  if (lead.value === null) return 'Вкажи швидкість і оберти №1';
  if (point.stopAt !== null && point.at === null) return 'Перемикання до початку барабана';
  if (lead.value === 0) return 'Після зупинки';
  if (lead.method === 'measured-value') return `Замір · за ${fmt(lead.value)} м до зупинки`;
  if (lead.method === 'default-lead') return `Налаштування · за ${fmt(lead.value)} м`;
  return `За ≈${fmt(lead.value)} м · ${fmt(lead.speed)} м/хв · ${fmt(lead.rpm)} об/хв`;
}

// The home card, queue and active drum use the same local counter readings.
export function changeButton(lead, length, bath, action = 'setup') {
  const point = firstColorPoint(length, bath, lead.value);
  const approx = point.at !== null && lead.method !== 'measured-value' ? '≈' : '';
  const when = lead.value === 0 && point.at !== null ? 'Після стопу' : approx + fmt(point.at);
  return `<button type="button" class="color-change" data-${action}="first-change" aria-haspopup="dialog">
    <span>Колір №1, м<strong>${when}</strong></span>
    <span>Зупинка, м<strong>${fmt(point.stopAt)}</strong></span>
    <small>${lead.manual ? 'Вручну · ' : ''}${guidance(lead, length, point)} <b aria-hidden="true">✎</b></small>
    <span class="sr-only">Змінити швидкість і оберти для розрахунку</span>
  </button>`;
}

export function editColorRun(lead, length, bath, marking, apply) {
  const dialog = $('color-run-dialog'), form = $('color-run-form');
  const speed = $('color-run-speed'), rpm = $('color-run-rpm'), preview = $('color-run-preview');
  speed.value = lead.speed ?? '';
  rpm.value = lead.rpm ?? '';
  const base = COLOR_LEAD1_RUN;
  $('color-run-note').textContent = `Орієнтир для зміни кольору й подачі 0% — ${base.lead} м до зупинки при ${base.speed} м/хв і ${base.rpm} об/хв. `
    + (lead.method === 'measured-value' ? 'Ручний розрахунок діятиме замість заміру лише тут. ' : '')
    + 'Налаштування проводу й заміри залишаться без змін.';
  function update() {
    const run = validColorRun({ speed: speed.value, rpm: rpm.value }, marking);
    $('color-run-apply').disabled = !run;
    if (!run) {
      preview.textContent = marking && positive(speed.value) > MARKING_MAX_SPEED
        ? `З маркуванням максимум ${MARKING_MAX_SPEED} м/хв.` : 'Вкажи додатні швидкість і оберти.';
      return null;
    }
    const estimate = estimateColorLead1(run);
    const point = firstColorPoint(length, bath, estimate.value);
    preview.textContent = point.at === null ? guidance({ ...estimate, ...run }, length, point)
      : `№1 ≈ ${fmt(point.at)} м · стоп ${fmt(point.stopAt)} м · за ${fmt(estimate.value)} м`;
    return run;
  }
  form.oninput = update;
  form.onsubmit = event => {
    event.preventDefault();
    const run = update();
    if (run) { dialog.close(); apply(run); }
  };
  $('color-run-reset').hidden = !lead.manual;
  $('color-run-reset').onclick = () => { dialog.close(); apply(null); };
  update();
  dialog.showModal();
  speed.focus(); speed.select();
}
