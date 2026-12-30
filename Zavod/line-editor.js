import { fmt, firstColorPoint } from './core.js?v=61';
import { docentoAdvice } from './materials.js?v=68';
import { applyLineReading, lineReading, runKey } from './line-run.js?v=68';
import { historyRows, journalKey } from './technology-ui.js?v=68';
import { speedSetup, speedLimit } from './speed-override.js?v=68';
import { MARKING_MAX_SPEED } from './marking.js?v=68';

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
  function observations() {
    // Keep individual samples, never the merged display values of two runs.
    try {
      const rows = historyRows(), resets = new Map();
      rows.forEach((r,i) => { if (r?.kind === 'line-run' && r.inactive) resets.set(r.key,i); });
      return rows.filter((r,i) => r?.kind === 'line-run' ? i > (resets.get(r.key) ?? -1)
        : r?.scrap === 0 && r.action1 !== 'off' && r.action2 !== 'off');
    } catch { return []; }
  }
  function apply(info, marking) {
    const key = runKey(info, marking);
    const saved = applyLineReading(info, active.get(key), marking);
    return applyLineReading(saved, temporary.get(key), marking);
  }
  function open(screw, original, current, marking, drum, length, bath) {
    const key = runKey(original, marking), draft = temporary.get(key);
    const dual = original.mode === 'dual', thread = original.option.coreKind === 'thread';
    const base = applyLineReading(original, active.get(key), marking);
    const scalingBase = applyLineReading(base, draft, marking);
    const start = scalingBase.effective.workingSpeed;
    $('line-context').textContent = [productLabel(original.option.id,original.row.section,original.finalDiameter),
      original.material ?? 'Пластик не задано', marking && 'Маркування'].filter(Boolean).join(' · ');
    field('rpm2').closest('label').hidden = !dual;
    field('sikoraOuter').closest('label').hidden = thread;
    field('speed').value = current.effective.workingSpeed ?? '';
    for (const [name, prop] of [['rpm1','extruder1'],['rpm2','extruder2'],['sikoraOuter','sikoraOuter']]) {
      field(name).value = screw && draft?.speed === current.effective.workingSpeed ? draft[name] ?? '' : '';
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
    $('reset-working-speed').hidden = !current.manualSpeed || !!current.markingLimited && current.effective.workingSpeed === MARKING_MAX_SPEED;
    const read = () => lineReading(original, marking, Object.fromEntries(new window.FormData(form)));
    const speedOnly = () => !['rpm1','rpm2','sikoraOuter'].some(k => field(k).value.trim());
    function scaled() {
      const result = speedSetup(scalingBase,field('speed').value);
      if (result.error) throw Error(result.error);
      if (marking && result.info.effective.workingSpeed > MARKING_MAX_SPEED) throw Error('З маркуванням максимум 150 м/хв.');
      return result.info;
    }
    function preview() {
      error('');
      const output = $('line-preview');
      const onlySpeed = speedOnly();
      $('line-save').disabled = onlySpeed;
      $('apply-working-speed').disabled = false;
      try {
        const run = onlySpeed ? null : read();
        const info = run ? applyLineReading(base,run,marking) : scaled();
        const lines = (info.colorLeads ?? []).map(l => {
          if (l.value == null) return '№' + l.extruder + ' · немає даних';
          const at = firstColorPoint(length,bath,l.value,l.basis).at;
          return '№' + l.extruder + (l.source === 'practical' ? ' · замір ' : ' · ≈ ') + fmt(l.value) +
            (l.basis === 'end' ? ' м до кінця' : ' м до стопу') + (at == null ? '' : ' · на ' + fmt(at) + ' м');
        });
        for (const i of [1,2]) field('rpm'+i).placeholder = fmt(info.effective['extruder'+i]);
        if (onlySpeed) {
          const e = info.effective;

          lines.unshift('№1 · ' + fmt(e.extruder1) + (dual ? '   №2 · ' + fmt(e.extruder2) : '') + ' об/хв');
        }
        output.textContent = [...lines, docentoAdvice(info.material,info.effective.extruder1)].filter(Boolean).join('\n') || 'Оберти введено';
      } catch (e) {
        output.textContent = e.message;
        $('apply-working-speed').disabled = $('line-save').disabled = true;
      }
    }
    $('line-context').title = 'Початкова швидкість ' + fmt(start) + ' м/хв · найбільша в записах ' + fmt(speedLimit(base));
    function changeSpeed(reset) {
      const speed = reset ? start : scaled().effective.workingSpeed;
      dialog.close();
      onChange(key,speed === start ? 'reset-speed' : 'speed',speed);
      toast(reset ? 'Початкову швидкість повернуто' : 'Швидкість та оберти перераховано');
    }
    function commit(action) {
      try {
        if (action === 'apply' && speedOnly()) return changeSpeed(false);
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
    $('reset-working-speed').onclick = () => changeSpeed(true);
    preview();
    dialog.showModal();
    dialog.scrollTop = 0;
    const focus = field(screw === '1' || dual && screw === '2' ? 'rpm'+screw : 'speed');
    focus.focus();
    focus.select();
  }
  return { open, apply, observations };
}
