import test from 'node:test';
import assert from 'node:assert/strict';
import { focusOrder } from '../webview/forms/focus-order.mjs';

function node(key, kind, children = [], properties = {}, displayed = true) {
  return {
    key, kind, children, auxiliary: [], presentation: { displayed },
    properties: Object.entries(properties).map(([name, value]) => ({
      key: { namespace: 'http://v8.1c.ru/8.3/xcf/logform', name },
      value: { kind: 'text', text: value },
    })),
  };
}

test('Tab includes SkipOnInput fields, hyperlinks and body buttons in Designer order', () => {
  const root = node('form', 'Form', [
    node('some-label', 'LabelField'),
    node('g1', 'UsualGroup', [
      node('first', 'InputField'),
      node('enter-skips', 'InputField', [], { SkipOnInput: 'true' }),
      node('disabled', 'InputField', [], { Enabled: 'false' }),
      node('invisible', 'InputField', [], {}, false),
    ]),
    node('pages', 'Pages', [
      node('page1', 'Page', [node('on-page-1', 'CheckBoxField')]),
      node('page2', 'Page', [node('on-page-2', 'InputField')]),
    ]),
    node('collapsed', 'UsualGroup', [node('behind-collapsed', 'InputField')], { Behavior: 'Collapsible' }),
    node('last-input', 'RadioButtonField'),
    node('decoration', 'LabelDecoration'),
    node('link', 'LabelDecoration', [], { Hyperlink: 'true' }),
    node('table', 'Table', [node('column', 'InputField')]),
    node('form-button', 'Button'),
    node('command-bar', 'CommandBar', [node('toolbar-button', 'Button')]),
  ]);
  assert.deepEqual(focusOrder(root, { pages: { pages: 'page2' }, collapsed: { collapsed: true } }).map(item => item.key),
    ['first', 'enter-skips', 'on-page-2', 'last-input', 'link', 'table', 'form-button']);
  assert.deepEqual(focusOrder(root).map(item => item.key),
    ['first', 'enter-skips', 'on-page-1', 'behind-collapsed', 'last-input', 'link', 'table', 'form-button']);
});
