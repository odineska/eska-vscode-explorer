import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldAdditions, tableColumnPlan } from '../webview/forms/data-authoring.mjs';
const parent = { kind: 'element', id: 1 };
const schema = { nodes: [{ target: parent, kind: 'Table', name: 'Items_Name' }], elementKinds: [{ kind: 'Table', childKinds: ['InputField', 'CheckBoxField'] }] };
const row = path => ({ path, section: 'attributes' });
test('field batch allocates unique names and preserves data paths', () => {
  const result = fieldAdditions(schema, [row('Items.Name'), row('Items.Name')], parent);
  assert.deepEqual(result.map(item => item.element.name), ['Items_Name2', 'Items_Name3']);
  assert.equal(result[0].element.properties[0].value.Text, 'Items.Name');
});
test('column plan adds fields between retained columns and removes unchecked ones', () => {
  const existing = ['A', 'B', 'C'].map((name, id) => ({ binding: name, node: { identity: { key: { value: String(id + 2) } } } }));
  const operations = tableColumnPlan(schema, parent, ['A', 'New', 'C'].map(row), ['C', 'New', 'A'], existing);
  assert.equal(operations[0].kind, 'remove');
  assert.deepEqual(operations[0].target, { kind: 'element', id: 3 });
  assert.equal(operations.at(-1).kind, 'addElement');
  assert.equal(operations.at(-1).before, 2);
});
test('field batch rejects kinds unsupported by the destination', () => {
  assert.deepEqual(fieldAdditions(schema, [{ ...row('Items'), valueType: { kind: 'table' } }], parent), []);
});

import { comparisonController } from '../webview/forms/comparison-controller.mjs';
test('comparison profiles share current model and selection and disable structural drag', () => {
  const state = { model: {}, selected: 'first', profile: 'taxi-8.3.27', authoring: true, ui: { zoom: 100, previewTheme: 'dark' } };
  const controller = { state, writable: () => true };
  const comparison = comparisonController(controller, 'version-8.5');
  assert.equal(comparison.state.profile, 'version-8.5');
  assert.equal(comparison.state.model, state.model);
  assert.equal(comparison.state.ui.previewTheme, 'light');
  assert.equal(comparison.writable(), false);
  assert.equal(comparison.drag.movable('first'), false);
  state.selected = 'second'; state.ui.zoom = 125;
  assert.equal(comparison.state.selected, 'second');
  assert.equal(comparison.state.ui.zoom, 125);
  assert.equal(state.ui.previewTheme, 'dark');
});

import { relationshipValidation } from '../webview/forms/relationship-validation.mjs';
test('relationship validation rejects replies for another revision or session', () => {
  const value = { type: 'relationshipValidation', revision: '2', formSessionId: 'one', handlers: [{ index: 0, resolved: false }] };
  assert.equal(relationshipValidation(value, '3', 'one'), undefined);
  assert.equal(relationshipValidation(value, '2', 'two'), undefined);
  assert.equal(relationshipValidation(value, '2', 'one').get(0), false);
  assert.equal(relationshipValidation(undefined, '2', 'one'), undefined);
});
