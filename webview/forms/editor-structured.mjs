import { localized, property } from './editor-model.mjs';

export const READABLE_NS = 'http://v8.1c.ru/8.3/xcf/readable';

const fieldsOf = value => value?.Record ?? [];
const textOf = value => value?.Text ?? value?.TypedText?.text;
const sameField = (field, name) => field.key.namespace === READABLE_NS && field.key.name === name;

/** Targeted record updates retain role restrictions, picture details and vendor extensions. */
export function structuredField(value, name) {
  return textOf(fieldsOf(value).find(field => sameField(field, name))?.value) ?? '';
}

export function editableStructured(value, names) {
  if (value === undefined || value?.Text === '') return true;
  if (!Array.isArray(value?.Record)) return false;
  return names.every(name => {
    const fields = fieldsOf(value).filter(field => sameField(field, name));
    if (fields.length > 1) return false;
    if (!fields.length) return true;
    const text = textOf(fields[0].value);
    return typeof text === 'string' && (!['Common', 'LoadTransparent'].includes(name) || ['true', 'false', '1', '0'].includes(text));
  });
}

export function patchStructured(value, name, next) {
  const fields = fieldsOf(value);
  const original = fields.find(field => sameField(field, name));
  const remaining = fields.filter(field => !sameField(field, name));
  if (next === '') return { Record: remaining };
  const entry = original
    ? { ...original, value: original.value.TypedText
      ? { TypedText: { ...original.value.TypedText, text: next } } : { Text: next } }
    : property(name, { Text: next }, [], READABLE_NS);
  return { Record: original ? fields.map(field => field === original ? entry : field) : [...fields, entry] };
}

export function preservedStructuredFields(value, edited) {
  return fieldsOf(value).filter(field => !edited.some(name => sameField(field, name)));
}

/** Preserve legacy scalar format strings when editing an existing form. */
export function formatEditValue(current, values) {
  const text = values[0]?.content ?? '';
  if (current?.Text !== undefined) return { Text: text };
  if (current?.TypedText) return { TypedText: { ...current.TypedText, text } };
  return { Localized: values };
}

export function patchLocalizedEntry(current, language, entry, format) {
  const values = localized(current, language);
  const entries = values.some(value => value.language === entry.language)
    ? values.map(value => value.language === entry.language ? entry : value)
    : [...values, entry];
  return format && entries.length === 1 ? formatEditValue(current, entries) : { Localized: entries };
}
