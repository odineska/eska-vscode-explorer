export function relationshipValidation(value, revision, formSessionId) {
  if (value?.type !== 'relationshipValidation' || value.revision !== revision || value.formSessionId !== formSessionId
    || !Array.isArray(value.handlers)) return;
  return new Map(value.handlers.filter(item => Number.isSafeInteger(item.index) && item.index >= 0 && typeof item.resolved === 'boolean')
    .map(item => [item.index, item.resolved]));
}
