export const MATERIALS = Object.freeze(['Docento', 'Padana', 'PPI']);
export const DOCENTO_TARGET = 60;
export const docentoAdvice = (material, rpm) => material === 'Docento' && rpm > DOCENTO_TARGET
  ? 'Docento · для №1 рекомендовано до 60 об/хв.' : '';
export const materialOf = value => MATERIALS.includes(value) ? value : null;
export const materialOptions = value => '<option value="">Не вказано</option>' + MATERIALS.map(name =>
  `<option value="${name}" ${name === value ? 'selected' : ''}>${name}</option>`).join('');

// Untagged operating data can supply a baseline, never a material label.
// A different known compound cannot provide a compatible operating record.
export const compatibleMaterial = (row, material) => !row.material || row.material === materialOf(material);
