import { property } from './editor-model.mjs';
import { FORM_NS } from './model.mjs';
const fields = value => value?.Record ?? [];
export function editableCommandSet(value) {
  if (value === undefined || value?.Text === '') return true;
  const seen = new Set();
  return Array.isArray(value?.Record) && value.Record.every(field =>
    field.key.namespace === FORM_NS && ['IncludedCommand','ExcludedCommand'].includes(field.key.name)
    && field.qualifiers.length === 0 && typeof field.value.Text === 'string'
    && !seen.has(field.value.Text) && !!seen.add(field.value.Text));
}
export function commandSetState(value, command) {
  return fields(value).find(field => field.value.Text === command)?.key.name ?? '';
}
export function patchCommandSet(value, command, state) {
  const entries = fields(value), current = entries.find(field => field.value.Text === command);
  if (!state) return { Record: entries.filter(field => field !== current) };
  const next = property(state, { Text: command }, [], FORM_NS);
  return { Record: current ? entries.map(field => field === current ? next : field) : [...entries, next] };
}
