// Технологічні-карти.pdf, текстова копія 23.12.2026.
// Values are positional. A null zone is not a set point of zero.
const head = [130,140,150,165,170,172,175,175];
const vvg2 = [140,150,155,null,null,156,157,158,null,null];
const profiles = {
  'pvs-380': { page: 4, standard: 'КЭ 036-02 / 043-02', material: 'И40-13 / CI або ППИ30-30 для нгд',
    e1: [135,145,150,155,160,165,170,170], e2: [130,140,150,152,154,155], tolerance: [5,5], ceiling: true, dye: true },
  vvg: { page: 6, standard: '226-ТП-027', material: 'И40-13А або ППИ30-30 для нгд',
    e1: [140,150,160,165,170,172,174,176,178,178], e2: vvg2, ceiling: true },
  pv: { page: 8, rule: 'Суцільний колір за замовленням, окремо жовто-зелений.' },
  vvg3: { page: 10, standard: '226-ТП-033', material: 'И40-13А, CI або ППИ30-30 для нгд',
    e1: [140,145,150,155,160,165,170,173,175,177], e2: vvg2, tolerance: [10,null], ceiling: true },
  h07: { page: 13, pages: '11–14', standard: 'EN 50525-2-31', material: 'И40-13 · TI 1',
    e1: [140,150,150,160,165,170,175,175], e2: [135,145,155,null,156,157,158,null], dye: true, pigments: true,
    rule: 'Поверхневе фарбування, якщо замовлення не вимагає суцільного. Між повідомленнями до 275 мм. G лише для жовто-зеленої жили за зразком замовлення, інакше x.' },
  'ysly-shared': { page: 18, pages: '15–18', e1: head, e2: [135,145,155,null,null,156,158,160], dye: true, ceiling: true,
    rule: 'Вода в першій ванні 60 ±10 °C. Поверхневе фарбування додатковим екструдером. Середня товщина між мінімумом і номіналом.' },
  en: { page: 22, pages: '19–22', standard: 'EN 50525-2-11', material: 'I40-13 · TI 2',
    e1: head, e2: [135,145,155,null,156,158,160,null], tolerance: [10,null], dye: true, pigments: true,
    rule: 'Поверхневе фарбування додатковим екструдером. Для 7 і 10 жил — жовто-зелена та нумеровані чорні, якщо замовлення не вимагає іншого.' },
  cykyl: { page: 24, material: 'И40-13А', e1: [140,150,160,165,165,170,172,175,175,177],
    e2: [135,145,155,null,null,156,158,160,null,null], dye: true },
};
export const PIGMENTS = { yellow: '25471-YE-PVC', green: '2001-GN-30', blue: '97-BU-30', brown: '2001-BN-30', gray: '2000-GY-30', black: '2023-BK-30' };
const families = {
  'vvg-066':'vvg', 'vvg-p-066':'vvg', pv1:'pv', pv3:'pv', pv5:'pv',
  'h07v-u':'h07','h07v-r':'h07','h07v-k':'h07','h03-en':'en','h05-en':'en',
  'cykyl-u':'cykyl','cykyl-f-geometry':'cykyl',
};

export function withTechnology(card) {
  const profile = profiles[families[card.id] ?? card.id];
  return profile ? { ...card, profile } : card;
}

export function cardWarnings(info) {
  const { card, row, effective, option, coreClass } = info;
  const warnings = [];
  if (info.stored?.printerLimited) warnings.push('Швидкість цього заміру обмежив принтер.');
  if (row.speedAlternative) warnings.push('Дві швидкості карти (' + row.speedAlternative + '). Уточни режим перед роботою.');
  if (['dorn','matrix'].some(k => typeof info.practical[k] === 'number' && typeof row[k] === 'number' && info.practical[k] !== row[k])) {
    warnings.push(card.profile ? 'Інструмент у замірі відрізняється. На екрані розміри з PDF, с. ' + card.profile.page + '. Звір перед запуском.' : 'Робочий інструмент відрізняється від карти. Показано практичне значення.');
  }
  if (row.wireNom != null && row.wireMax != null && row.wireNom > row.wireMax) warnings.push('Номінал жили в карті перевищує максимум.');
  if (coreClass && coreClass !== (row.conductorClass ?? card.conductorClass)) warnings.push('Клас завдання відрізняється від карти. Перевір відповідність режиму.');
  if (option.cardId === 'ysly-shared' && option.brand === 'H05VV-F') warnings.push(row.section === .5 ? 'На с. 22 немає H05VV-F 0,5 мм². Звір замовлення. Тут показано YSLY, с. 18.' : 'Це спільна карта YSLY, с. 18. Для H05VV-F без крапки вибери H05VV-F · EN, с. 22.');
  if (option.cardId === 'h05-partial') warnings.push('Окрема карта конструкції IMG_3860. Перевір позначення з крапкою.');
  if (info.rpmConflict) warnings.push(info.rpmConflict);
  if (info.stored?.uncertain?.length) warnings.push(...info.stored.uncertain);
  if (typeof effective.dorn === 'number' && effective.sikoraWire > effective.dorn) warnings.push('Ø жили за SIKORA перевищує записаний дорн.');
  const wire = effective.sikoraWire;
  if (typeof wire === 'number' && ((row.wireMin != null && wire < row.wireMin) || (row.wireMax != null && wire > row.wireMax))) {
    warnings.push('SIKORA жили поза межами карти. Звір фактичний Ø жили.');
  }
  if (typeof effective.matrix === 'number' && typeof effective.sikoraOuter === 'number' && effective.sikoraOuter <= effective.matrix) {
    warnings.push('Зовнішня SIKORA не перевищує розмір матриці. Звір замір і карту перед запуском.');
  }
  const outer = effective.sikoraOuter, max = row.outerMax ?? (card.profile?.ceiling ? row.outerNom : null);
  if (typeof outer === 'number' && ((max != null && outer > max) || (row.outerMin != null && outer < row.outerMin))) {
    warnings.push('SIKORA поза межами Ø готової жили. Звір діаметр після охолодження.');
  }
  return warnings;
}
