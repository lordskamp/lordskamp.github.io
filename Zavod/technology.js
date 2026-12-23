// Технологічні-карти.pdf, текстова копія 23.12.2026.
// Values are positional. A null zone is not a set point of zero.
const head = [130,140,150,165,170,172,175,175];
const vvg2 = [140,150,155,null,null,156,157,158,null,null];
const profiles = {
  'pvs-380': { page: 4, standard: 'КЭ 036-02 / 043-02', material: 'И40-13 / CI або ППИ30-30 для нгд',
    e1: [135,145,150,155,160,165,170,170], e2: [130,140,150,152,154,155], tolerance: [5,5], ceiling: true, dye: true,
    warning: 'На фото інші температури, допуски та оберти. До підтвердження редакції для роботи залишено джерело IMG_3848.' },
  vvg: { page: 6, standard: '226-ТП-027', material: 'И40-13А або ППИ30-30 для нгд',
    e1: [140,150,160,165,170,172,174,176,178,178], e2: vvg2, ceiling: true },
  pv: { page: 8, rule: 'Суцільний колір за замовленням, окремо жовто-зелений.' },
  vvg3: { page: 10, standard: '226-ТП-033', material: 'И40-13А, CI або ППИ30-30 для нгд',
    e1: [140,145,150,155,160,165,170,173,175,177], e2: vvg2, tolerance: [10,null], ceiling: true,
    warning: '№2, зона 8. На фото 153 °C, у PDF 158 °C.' },
  h07: { page: 13, pages: '11–14', standard: 'EN 50525-2-31', material: 'И40-13 · TI 1',
    e1: [140,150,150,160,165,170,175,175], e2: [135,145,155,null,156,157,158,null], dye: true, pigments: true,
    rule: 'Поверхневе фарбування, якщо замовлення не вимагає суцільного. Між повідомленнями до 275 мм. G лише для жовто-зеленої жили за зразком замовлення, інакше x.' },
  'ysly-shared': { page: 18, pages: '15–18', e1: head, e2: [135,145,155,null,null,156,158,160], dye: true, ceiling: true,
    rule: 'Вода в першій ванні 60 ±10 °C. Поверхневе фарбування додатковим екструдером. Середня товщина між мінімумом і номіналом.' },
  en: { page: 22, pages: '19–22', standard: 'EN 50525-2-11', material: 'I40-13 · TI 2',
    e1: head, e2: [135,145,155,null,156,158,160,null], tolerance: [10,null], dye: true, pigments: true,
    rule: 'Поверхневе фарбування додатковим екструдером. Для 7 і 10 жил — жовто-зелена та нумеровані чорні, якщо замовлення не вимагає іншого.' },
  cykyl: { page: 24, material: 'И40-13А', e1: [140,150,160,165,165,170,172,175,175,177],
    e2: [135,145,155,null,null,156,158,160,null,null], dye: true,
    warning: '№1, зона 5. На фото 166 °C, у PDF 165 °C.' },
};
export const PIGMENTS = { yellow: '25471-YE-PVC', green: '2001-GN-30', blue: '97-BU-30', brown: '2001-BN-30', gray: '2000-GY-30', black: '2023-BK-30' };
const families = {
  'vvg-066':'vvg', 'vvg-p-066':'vvg', pv1:'pv', pv3:'pv', pv5:'pv',
  'h07v-u':'h07','h07v-r':'h07','h07v-k':'h07','h03-en':'en','h05-en':'en',
  'cykyl-u':'cykyl','cykyl-f-geometry':'cykyl',
};

// Only the differences are transcribed a second time. Keep disputed editions
// side by side. In particular SIKORA is not the first screw speed.
function pdfFields(id, section, i) {
  switch (id) {
    case 'pvs-380': return {
      dorn: [1.1,1.25,1.35,1.65,2.1,2.65,3.2][i], matrix: [1.9,2.1,2.2,2.7,3.4,3.9,4.5][i],
      sikoraPDF: [2,2.2,2.35,2.9,3.55,4.1,4.7][i], rpm1: null, rpm2: 120,
    };
    case 'vvg-066': return { pvcKgKm: [5.12,6.1,8.78,10.38][i], ...(i < 2 ? { wireNom: [1.37,1.75][i] } : {}) };
    case 'vvg-p-066': return { pvcKgKm: [5,6.1][i], wireNom: [1.36,1.74][i] };
    case 'h07v-k': return section === 4 ? { outerNom: 4.12 } : {};
    case 'ysly-shared': return section === 6 ? { matrix: 4.25 } : {};
    case 'h03-en': return { dorn: [1,1.25,1.35,1.65,2.15][i] };
    case 'h05-en': return { dorn: [1.25,1.35,1.65,2.15,2.65,3.2][i], ...(section === 6 ? { matrix: 4.6 } : {}) };
    default: return {};
  }
}
export function withTechnology(card) {
  const profile = profiles[families[card.id] ?? card.id];
  if (!profile) return card;
  const rows = card.rows.map((photo, i) => {
    const changes = pdfFields(card.id, photo.section, i);
    const pdf = { ...photo, ...changes };
    const differences = Object.keys(changes).filter(key => changes[key] !== photo[key]);
    // The VVG conductor corrections are annotations, not printed nominal values.
    const preferred = card.id === 'pvs-380' ? photo : { ...pdf, wireNom: photo.wireNom };
    return { ...preferred, photo, pdf, differences };
  });
  return { ...card, profile, rows };
}

export function cardWarnings(info) {
  const { card, row, effective, option, coreClass } = info;
  const warnings = [];
  if (card.profile?.warning) warnings.push(card.profile.warning);
  if (info.stored?.printerLimited) warnings.push('Швидкість цього заміру обмежив принтер.');
  if (row.speedAlternative) warnings.push('Дві швидкості карти (' + row.speedAlternative + '). Уточни режим перед роботою.');
  if (row.differences?.some(k => ['dorn','matrix'].includes(k))) warnings.push('Інструмент у PDF та на фото відрізняється або частково не читається.');
  if (['dorn','matrix'].some(k => typeof info.practical[k] === 'number' && typeof row[k] === 'number' && info.practical[k] !== row[k])) {
    warnings.push('Робочий інструмент відрізняється від карти. Показано практичне значення.');
  }
  if (row.wireNom != null && row.wireMax != null && row.wireNom > row.wireMax) warnings.push('Номінал жили в карті перевищує максимум.');
  if (coreClass && coreClass !== (row.conductorClass ?? card.conductorClass)) warnings.push('Клас завдання відрізняється від карти. Перевір відповідність режиму.');
  if (option.cardId === 'ysly-shared' && option.brand === 'H05VV-F') warnings.push('Рукопис DRAW_6 зберігається окремо від EN. Звір крапку й товщину ізоляції із завданням.');
  if (option.cardId === 'h05-partial') warnings.push('Окрема карта конструкції IMG_3860. Перевір позначення з крапкою.');
  if (info.rpmConflict) warnings.push(info.rpmConflict);
  if (info.stored?.uncertain?.length) warnings.push(...info.stored.uncertain);
  if (typeof effective.dorn === 'number' && effective.sikoraWire > effective.dorn) warnings.push('Ø жили за SIKORA перевищує записаний дорн.');
  const wire = effective.sikoraWire;
  if (typeof wire === 'number' && ((row.wireMin != null && wire < row.wireMin) || (row.wireMax != null && wire > row.wireMax))) {
    warnings.push('SIKORA жили поза межами карти. Звір фактичний Ø жили.');
  }
  const outer = effective.sikoraOuter, max = row.outerMax ?? (card.profile?.ceiling ? row.outerNom : null);
  if (typeof outer === 'number' && ((max != null && outer > max) || (row.outerMin != null && outer < row.outerMin))) {
    warnings.push('SIKORA поза межами Ø готової жили. Звір діаметр після охолодження.');
  }
  return warnings;
}
