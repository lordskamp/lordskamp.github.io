import { baseFor, optionFor } from './catalog-base.js?v=67';
import { colorName, fmt, number } from './core.js?v=61';
import { api, FIELDS } from './store.js?v=67';
import { measurementRecords } from './measurement-input.js?v=67';
import { materialOptions } from './materials.js?v=67';

const $ = id => document.getElementById(id);
const storageKey = 'zavod-completed-reports-v1';

export function initReports({ toast, esc, productLabel, date, syncCatalog, showJournal, read, write }) {
  const dialog = $('run-report'), form = $('report-form'), review = $('run-review');
  const history = () => {
    const rows = read(storageKey);
    return Array.isArray(rows) ? rows : [];
  };
  let current, loading = 0, reviewing = false;
  const sending = new Set();
  const save = entry => {
    const rows = [entry, ...history().filter(r => r.key !== entry.key)];
    return write(storageKey, rows.filter((r,i) => i < 500 || r.body));
  };

  async function send(entry) {
    if (!entry.body || sending.has(entry.id)) return;
    sending.add(entry.id);
    try {
      const response = await api('/reports', { method:'POST', body:entry.body });
      if (response.id !== entry.id || !response.received) throw new Error('Сервер не підтвердив запис.');
      save({ key:entry.key, id:entry.id });
      if (current?.id === entry.id) dialog.close();
      toast('Замір у журналі. Очікує перевірки.');
    } catch (error) {
      const message = [400,409].includes(error.status) ? error.message : 'Замір збережено на пристрої. Повторимо надсилання після відновлення зв’язку.';
      if (error.status === 400) write(storageKey, history().filter(r => r.id !== entry.id));
      if (current?.id === entry.id && dialog.open) {
        $('report-message').textContent = message;
        form.querySelector('fieldset').disabled = false;
      } else toast(message);
    } finally { sending.delete(entry.id); }
  }
  const retry = async () => {
    for (const entry of history().filter(r => r.body).reverse()) await send(entry);
  };
  window.addEventListener('online', retry);
  void retry();

  function open(drum, info, journalNumber) {
    const optionId = drum.cableId, section = Number(drum.section);
    const thread = optionFor(optionId).coreKind === 'thread';
    const color = thread ? 'all' : drum.color;
    const key = JSON.stringify([drum.id,journalNumber,optionId,section,drum.length,color,drum.finalDiameter]);
    const previous = history().find(r => r.key === key);
    if (previous && sending.has(previous.id)) return toast('Надсилаю замір…');
    if (previous && !previous.body) return toast('Замір цього барабана вже передано.');
    const raw = { optionId, section, baseId:baseFor(optionId,section).id, color,
      journalNumber: journalNumber ?? null, length:number(drum.length), printerLimited:!!drum.marking };
    const saved = previous?.body ?? {};
    current = { key, id: previous?.id ?? crypto.randomUUID(), raw, thread };
    const field = (name, label, value = saved[name]) => `<label>${label}<input name="${name}" inputmode="decimal" maxlength="12" autocomplete="off" value="${esc(value ?? '')}"></label>`;
    const lead = i => `<div class="form-grid">${field('colorLead'+i,'Барвник №'+i+' · за, м')}
      <label>Відлік<select name="leadBasis${i}"><option value="stop">До зупинки</option><option value="end" ${saved['leadBasis'+i]==='end'?'selected':''}>До кінця</option></select></label></div>`;
    const dual = (saved.mode ?? info.mode) !== 'single' && !thread;
    const title = [journalNumber && '№'+journalNumber, productLabel(optionId, section, drum.finalDiameter),
      !thread && colorName(color), drum.marking && 'Принтер'].filter(Boolean).join(' · ');
    form.innerHTML = `<p><b>${esc(title)}</b></p>
      <p>Що було виставлено на екрані під час роботи?</p>
      <fieldset><div class="form-grid">
      ${field('maxSpeed','Швидкість, м/хв')}
      <label>Пластик<select name="material">${materialOptions(saved.material ?? drum.material)}</select></label>
      ${field('extruder1','Шнек №1, об/хв')}
      ${thread ? field('finalDiameter','Ø готовий, мм',saved.finalDiameter ?? drum.finalDiameter) : field('extruder2','Шнек №2, об/хв')}
      </div>
      ${thread ? '' : `<label class="tech-check"><input type="checkbox" name="single" ${dual?'':'checked'}> Екструдер №2 вимкнено</label>`}
      <details><summary>Метраж, розміри й барвники</summary>
        <div class="form-grid">
          ${field('screenMetres','На екрані, м')}
          ${thread ? '' : field('sikoraWire','SIKORA · жила, мм')+field('sikoraOuter','SIKORA · ізоляція, мм')}
          ${field('dorn','Дорн, мм')}${field('matrix','Матриця, мм')}
        </div>
        ${thread ? '' : lead(1)+lead(2)}
        <label>Примітка<textarea name="note" rows="2" maxlength="500">${esc(saved.note ?? '')}</textarea></label>
      </details>
      <p class="quiet">До прогнозу потрапить лише після перевірки в адмінці.</p>
      <div class="actions"><button type="button" class="secondary" data-close="run-report">Пропустити</button>
      <button type="submit" class="primary">У журнал</button></div></fieldset>
      <p id="report-message" role="status" class="form-message"></p>`;
    if (!thread) {
      const toggle = () => {
        const off = form.elements.single.checked;
        form.elements.extruder2.disabled = off;
        form.elements.extruder2.closest('label').hidden = off;
        form.elements.colorLead2.closest('.form-grid').hidden = off;
      };
      form.elements.single.onchange = toggle;
      toggle();
    }
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const { id, key, raw, thread } = current;
    const values = Object.fromEntries(new window.FormData(form));
    const msg = $('report-message');
    try {
      const single = thread || !!values.single;
      if (single) { delete values.extruder2; delete values.colorLead2; }
      delete values.single;
      if (!(number(values.maxSpeed)>0 && number(values.extruder1)>0 && (single || number(values.extruder2)>0))) {
        throw new Error('Вкажи швидкість та оберти кожного увімкненого шнека.');
      }
      if (values.screenMetres && !(Number.isSafeInteger(number(values.screenMetres)) && number(values.screenMetres)>0)) throw new Error('Метраж на екрані вкажи в цілих метрах.');
      if (!thread && single && ['black','yellow-green'].includes(raw.color)) throw new Error('Для цього кольору потрібні обидва екструдери.');
      const [body] = measurementRecords({...raw, ...values, id, screenMetres:number(values.screenMetres)});
      if (body.length != null && (!Number.isSafeInteger(body.length) || body.length <= 0)) body.length = null;
      const entry = {id,key,body};
      if (!save(entry)) throw new Error('Не вдалося зберегти на пристрої. Перевір вільне місце.');
      form.querySelector('fieldset').disabled = true;
      msg.textContent = 'Надсилаю…';
      await send(entry);
    } catch (error) { msg.textContent = error.message; }
  };

  function card({measurement:m, journalNumber, length, screenMetres, submittedAt}) {
    const title = [journalNumber && '№'+journalNumber, productLabel(m.optionId,m.section,m.finalDiameter),
      m.color !== 'all' && colorName(m.color),length && fmt(length)+' м'].filter(Boolean).join(' · ');
    const context = [date(submittedAt),m.mode==='dual'?'№1 + №2':'Тільки №1',m.material,m.printerLimited && 'Принтер'].filter(Boolean);
    const fields = [['screenMetres','На екрані, м'], ...FIELDS];
    const values = {...m,screenMetres};
    const list = fields.filter(([k])=>values[k]!=null).map(([k,label])=>{
      const origin = k.startsWith('colorLead') ? (m['leadBasis'+k.at(-1)]==='end'?' до кінця':' до зупинки') : '';
      return `<div><dt>${esc(label+origin)}</dt><dd>${fmt(values[k],3)}</dd></div>`;
    }).join('');
    return `<article class="journal-entry"><h3>${esc(title)}</h3><p class="quiet">${esc(context.join(' · '))}</p>
      <dl class="numbers-list">${list}</dl>${m.note?`<p>${esc(m.note)}</p>`:''}
      <div class="actions"><button class="primary" type="button" data-review="approve" data-id="${esc(m.id)}">Підтвердити замір</button>
      <button class="text-action" type="button" data-review="reject" data-id="${esc(m.id)}">Відхилити</button></div></article>`;
  }
  async function refresh() {
    const version = ++loading;
    review.textContent = 'Перевіряю нові заміри…';
    try {
      const {reports,count} = await api('/admin/reports',{admin:true});
      if (version !== loading) return;
      $('review-count').textContent = count ? ' · '+count : '';
      review.innerHTML = count ? `<h2>На перевірці · ${count}</h2>${reports.map(card).join('')}` : '<p class="quiet">Нових замірів на перевірці немає.</p>';
    } catch (error) {
      if (version === loading) review.textContent = 'Не вдалося отримати заміри з барабанів. '+error.message;
    }
  }
  review.addEventListener('click', async event => {
    const button = event.target.closest('[data-review]');
    if (!button || reviewing) return;
    const {id, review:decision} = button.dataset;
    if (decision==='reject' && !window.confirm('Відхилити цей замір без додавання до прогнозу?')) return;
    reviewing = true;
    review.querySelectorAll('button').forEach(b => b.disabled = true);
    const message = $('journal-message');
    message.textContent = 'Зберігаю…';
    try {
      await api('/admin/reports',{admin:true, method:'POST',body:{id,decision}});
      const synced = decision === 'approve' && await syncCatalog();
      await showJournal();
      message.textContent = decision==='reject' ? 'Замір відхилено.' : synced ? 'Замір підтверджено. Практичні значення оновлено.' : 'Замір підтверджено. Онови таблицю після відновлення зв’язку.';
      toast(message.textContent);
    } catch (error) {
      message.textContent = error.message;
      toast(error.message);
      if (error.status===409) await refresh();
    } finally {
      reviewing = false;
      review.querySelectorAll('button').forEach(b => b.disabled = false);
    }
  });
  return { open, refresh };
}
