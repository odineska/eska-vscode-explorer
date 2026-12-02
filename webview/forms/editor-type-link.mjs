import { editableStructured, patchStructured, structuredField } from './editor-structured.mjs';

/** Type links retain the readable XML fields and any unrecognized annotations. */
export function editableTypeLink(value) {
  return editableStructured(value, ['DataPath', 'LinkItem'])
    && (!structuredField(value, 'LinkItem') || /^\d+$/u.test(structuredField(value, 'LinkItem')));
}

export function patchTypeLink(value, name, text) {
  let next = patchStructured(value, name, text);
  if (name === 'DataPath' && !structuredField(next, 'LinkItem')) next = patchStructured(next, 'LinkItem', '0');
  return next;
}
