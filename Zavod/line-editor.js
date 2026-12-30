import { fmt, firstColorPoint } from './core.js?v=61';
import { docentoAdvice } from './materials.js?v=67';
import { applyLineReading, lineReading, runKey } from './line-run.js?v=67';
import { historyRows, journalKey } from './technology-ui.js?v=67';

const $ = id => document.getElementById(id);

export function createLineEditor({ write, date, productLabel, toast, onChange }) {
  const dialog = $('line-dialog'), form = $('line-form'), history = $('line-history');
  const active = new Map(), temporary = new Map();
  const field = key => form.elements.namedItem(key);
  function reload() {
    active.clear();
    for (const row of historyRows()) {
      if (row?.kind !== 'line-run') continue;
      if (row.inactive) active.delete(row.key);
      else {
        const previous = active.get(row.key);
        const current = { ...row };
        // Keep the other screw at the same speed, without copying it into the journal.
        if (previous?.speed === row.speed) {
          for (const k of ['rpm1','rpm2','sikoraOuter']) current[k] ??= previous[k];
        }
        active.set(row.key, current);
      }
    }
  }
  try { reload(); } catch { toast('Локальний журнал недоступний.'); }
  function apply(info, marking) {
    const key = runKey(info, marking);
    const saved = applyLineReading(info, active.get(key), marking);
    return applyLineReading(saved, temporary.get(key), marking);
  }
  function open(screw, original, current, marking, drum, length, bath) {
    const key = runKey(original, marking), draft = temporary.get(key);
    const dual = original.mode === 'dual', thread = original.option.coreKind === 'thread';
    $('line-context').textContent = [productLabel(original.option.id,original.row.section,original.finalDiameter),
      original.material ?? 'Пластик не задано', marking && 'Маркування'].filter(Boolean).join(' · ');
    field('rpm2').closest('label').hidden = !dual;
    field('sikoraOuter').closest('label').hidden = thread;
    field('speed').value = current.effective.workingSpeed ?? '';
    for (const [name, prop] of [['rpm1','extruder1'],['rpm2','extruder2'],['sikoraOuter','sikoraOuter']]) {
      field(name).value = draft?.speed === current.effective.workingSpeed ? draft[name] ?? '' : '';
      field(name).placeholder = fmt(current.effective[prop]);
    }
    const error = message => {
      $('line-error').hidden = !message;
      $('line-error').textContent = message ?? '';
    };
    error('');
    history.open = false;
    history.hidden = true;
    try {
      const rows = historyRows().filter(row => row?.kind === 'line-run' && row.key === key);
      history.hidden = !rows.length;
      history.querySelector('div').replaceChildren(...rows.reverse().map(row => {
        const p = document.createElement('p');
        p.textContent = [date(row.time), fmt(row.speed) + ' м/хв', row.rpm1 && '№1 · ' + fmt(row.rpm1),
          row.rpm2 && '№2 · ' + fmt(row.rpm2), row.sikoraOuter && 'Ø' + fmt(row.sikoraOuter,3)].filter(Boolean).join(' · ');
        return p;
      }));
    } catch { error('Не вдалося прочитати журнал.'); }
    $('line-reset').hidden = !current.lineRun;
    const read = () => lineReading(original, marking, Object.fromEntries(new window.FormData(form)));
    function preview() {
      error('');
      const output = $('line-preview');
      try {
        const run = read(), info = applyLineReading(applyLineReading(original, active.get(key), marking), run, marking);
        const lines = (info.colorLeads ?? []).filter(l => run['rpm'+l.extruder]).map(l => {
          if (l.value == null) return '№' + l.extruder + ' · немає даних';
          const at = firstColorPoint(length,bath,l.value,l.basis).at;
          return '№' + l.extruder + (l.source === 'practical' ? ' · замір ' : ' · ≈ ') + fmt(l.value) +
            (l.basis === 'end' ? ' м до кінця' : ' м до стопу') + (at == null ? '' : ' · на ' + fmt(at) + ' м');
        });
        output.textContent = [...lines, docentoAdvice(info.material,info.effective.extruder1)].filter(Boolean).join('\n') || 'Оберти введено';
      } catch (e) { output.textContent = e.message; }
    }
    function commit(action) {
      try {
        const run = action === 'reset' ? null : read();
        if (action === 'apply') temporary.set(key,run);
        else {
          if (run || active.has(key)) {
            const rows = historyRows();
            if (run) rows.push({ ...run, time:new Date().toISOString(), drumId:drum?.id ?? null,
              checked:[], warnings:[], note:'Практичний замір з екрана лінії' });
            else {
              const last = rows.findLast(r => r?.kind === 'line-run' && r.key === key);
              if (last) last.inactive = true;
            }
            if (!write(journalKey, rows)) throw Error('Замір не збережено. Перевір пам’ять пристрою.');
            reload();
          }
          temporary.delete(key);
        }
      } catch (e) { error(e.message); return; }
      dialog.close();
      onChange(key,action);
      toast(action === 'save' ? 'Практичний замір збережено на пристрої' : action === 'reset' ? 'Повернуто початкові значення' : 'Застосовано до перезавантаження');
    }
    form.oninput = preview;
    form.onsubmit = event => { event.preventDefault(); commit('apply'); };
    $('line-save').onclick = () => commit('save');
    $('line-reset').onclick = () => commit('reset');
    preview();
    dialog.showModal();
    dialog.scrollTop = 0;
    field('rpm'+screw).focus();
    field('rpm'+screw).select();
  }
  return { open, apply };
}
