import test from 'node:test';
import assert from 'node:assert/strict';
import { commandSetState, editableCommandSet, patchCommandSet } from '../webview/forms/editor-command-set.mjs';
test('command set switches include, exclude and default without changing other commands', () => {
  let value = patchCommandSet(undefined, 'MoveUp', 'ExcludedCommand');
  value = patchCommandSet(value, 'MoveDown', 'ExcludedCommand');
  assert.equal(editableCommandSet(value), true);
  value = patchCommandSet(value, 'MoveUp', 'IncludedCommand');
  assert.equal(commandSetState(value, 'MoveUp'), 'IncludedCommand');
  assert.equal(commandSetState(value, 'MoveDown'), 'ExcludedCommand');
  value = patchCommandSet(value, 'MoveUp', '');
  assert.equal(commandSetState(value, 'MoveUp'), '');
  assert.equal(value.Record.length, 1);
  assert.equal(editableCommandSet({ Record: [...value.Record, ...value.Record] }), false);
  assert.equal(editableCommandSet({ Text: '<raw/>' }), false);
});
