import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { transformAsync } from '@babel/core';
import solid from '@solidjs/babel-plugin';
import { editableFont, fontAttribute, patchFont } from '../webview/forms/editor-font.mjs';

const qualifiers = entries => Object.entries(entries).map(([name, value]) => [{ namespace: null, name }, value]);
const font = (attributes, value = { Text: '' }) => ({ value, qualifiers: qualifiers(attributes) });
const repository = fileURLToPath(new URL('../', import.meta.url));
const editor = build({
  stdin: { contents: `export { canEditFormProperty, mixedFormProperty } from './webview/forms/FormEditorFields.jsx';
    import { InlineFormProperty, ColorField } from './webview/forms/FormEditorFields.jsx';
    import { FormFontEditor } from './webview/forms/FormFontEditor.jsx';
    import { StyleItemChoice } from './webview/forms/StyleItemChoice.jsx';
    import { renderToString } from '@solidjs/web';
    export const renderInline = props => renderToString(() => InlineFormProperty(props));
    export const renderChoice = props => renderToString(() => StyleItemChoice(props));
    export const renderColor = props => renderToString(() => ColorField(props));
    export const renderFont = props => renderToString(() => FormFontEditor(props));`, resolveDir: repository },
  bundle: true, write: false, platform: 'node', format: 'cjs', conditions: ['node'],
  plugins: [{ name: 'solid-ssr', setup(builder) {
    builder.onLoad({ filter: /\.jsx$/ }, async args => ({ contents: (await transformAsync(await readFile(args.path, 'utf8'), {
      filename: args.path, plugins: [[solid, { generate: 'ssr', hydratable: false }]], babelrc: false, configFile: false,
    })).code, loader: 'js' }));
  } }],
}).then(bundle => {
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, process, require: createRequire(import.meta.url) });
  return module.exports;
});

test('ordinary font properties enter the existing inline editor without flattening unknown XML', async () => {
  const { canEditFormProperty } = await editor;
  const node = { kind: 'InputField' };
  for (const name of ['Font', 'TitleFont', 'FooterFont', 'MultipleValuesFont']) {
    const field = { source: 'property', editor: 'font', name };
    assert.equal(canEditFormProperty(node, field), true);
    assert.equal(canEditFormProperty(node, field, { writable: true, property: font({ ref: 'style:NormalTextFont', kind: 'StyleItem' }) }), true);
    assert.equal(canEditFormProperty(node, field, { writable: false, property: font({}) }), false);
    assert.equal(canEditFormProperty(node, field, { property: font({}, { Record: [] }) }), false);
  }
});

test('native references, custom families, explicit false and inherited effects retain their annotations', () => {
  const original = qualifiers({ ref: 'sys:DefaultGUIFont', faceName: 'Liberation Mono', height: '14', bold: 'true', italic: 'false', underline: 'true', strikeout: 'false', kind: 'WindowsFont' });
  const before = structuredClone(original);
  let next = patchFont(original, 'height', '16');
  assert.deepEqual(original, before);
  assert.deepEqual(next.filter(([key]) => key.name !== 'height'), original.filter(([key]) => key.name !== 'height'));
  next = patchFont(next, 'italic', '');
  assert.equal(fontAttribute(next, 'italic'), '');
  assert.equal(fontAttribute(next, 'strikeout'), 'false');
  assert.equal(editableFont({ value: { Text: '' }, qualifiers: next }), true);
  const custom = patchFont(qualifiers({ ref: 'style:NormalTextFont', kind: 'StyleItem', height: '11' }), 'faceName', 'Liberation Sans');
  assert.equal(fontAttribute(custom, 'ref'), 'sys:DefaultGUIFont');
  assert.equal(fontAttribute(custom, 'kind'), 'WindowsFont');
  assert.equal(fontAttribute(custom, 'height'), '11');
  const style = patchFont(custom, 'ref', 'style:TextFont');
  assert.equal(fontAttribute(style, 'kind'), 'StyleItem');
  assert.equal(fontAttribute(style, 'faceName'), 'Liberation Sans');
});

test('unsupported annotations and values remain read-only, and invalid partial numbers are never planned', () => {
  for (const property of [font({ future: 'keep' }), font({ kind: 'FutureFont' }), font({ height: '-1' }), font({}, { Text: 'keep' }), font({}, { Record: [] })]) {
    assert.equal(editableFont(property), false);
  }
  const annotated = font({ ref: '0' });
  annotated.qualifiers.push([{ namespace: 'urn:keep', name: 'height' }, '18']);
  assert.equal(editableFont(annotated), false);
  annotated.qualifiers = [...qualifiers({ ref: '0' }), ...qualifiers({ ref: 'sys:DefaultGUIFont' })];
  assert.equal(editableFont(annotated), false);
  for (const text of ['-', '1e', 'NaN', 'Infinity', '-1', '0', '0.05']) assert.equal(patchFont([], 'height', text), undefined);
  assert.equal(patchFont([], 'ref', 'style:'), undefined);
  for (const text of ['125.5', '0', '65536']) assert.equal(patchFont([], 'scale', text), undefined);
  for (const text of ['0.1', '0.5', '12.5']) assert.equal(fontAttribute(patchFont([], 'height', text), 'height'), text);
  assert.equal(fontAttribute(patchFont([], 'scale', '125'), 'ref'), '0');
});


test('group reset remains visible when only another selected element overrides the property', async () => {
  const { renderInline } = await editor;
  const props = {
    controller: { state: { strings: { editReset: 'Reset' } }, nextFieldId: () => 'field', flushField: () => {} },
    node: { kind: 'InputField', target: { kind: 'element', id: 1 }, properties: [], qualifiers: [] },
    field: { id: 'Visible', source: 'property', editor: 'boolean', name: 'Visible', default: { kind: 'boolean', value: true }, values: [] },
    strings: {}, locale: 'en-US', schema: { nodes: [], propertyCaptions: {}, choiceCaptions: {} },
  };
  assert.doesNotMatch(renderInline(props), /form-inline-reset/);
  assert.match(renderInline({ ...props, hasOverrides: true }), /form-inline-reset/);
  assert.doesNotMatch(renderInline({ ...props, hasOverrides: false }), /form-inline-reset/);
});


test('mixed font values include qualifiers and inherited state', async () => {
  const { mixedFormProperty } = await editor;
  const field = { name: 'Font', source: 'property' };
  const node = attributes => ({ properties: attributes === undefined ? [] : [{
    property: { key: { namespace: 'http://v8.1c.ru/8.3/xcf/logform', name: 'Font' }, ...font(attributes) },
  }] });
  const inherited = node();
  const regular = node({ bold: 'false' }), bold = node({ bold: 'true' });
  assert.equal(mixedFormProperty([inherited, inherited], field), false);
  assert.equal(mixedFormProperty([regular, node({ bold: 'false' })], field), false);
  assert.equal(mixedFormProperty([regular, bold], field), true);
  assert.equal(mixedFormProperty([inherited, regular], field), true);
});


test('configuration style choices are type-specific, retain current references and support older schemas', async () => {
  const { renderChoice, renderColor, renderFont } = await editor;
  const items = [{ name: 'ProbeColor', kind: 'color', color: { kind: 'rgb', value: '#A35B24' } }, { name: 'ProbeFont', kind: 'font' }];
  for (const strings of [
    { editStyleColor: 'Configuration color', editStyleFont: 'Configuration font', editChoose: 'Select…' },
    { editStyleColor: 'Цвет конфигурации', editStyleFont: 'Шрифт конфигурации', editChoose: 'Выберите…' },
  ]) {
    for (const kind of ['color', 'font']) {
      const name = kind === 'color' ? 'ProbeColor' : 'ProbeFont';
      const html = renderChoice({ items, kind, strings, value: 'style:' + name });
      assert.ok(html.includes(strings[kind === 'color' ? 'editStyleColor' : 'editStyleFont']));
      assert.match(html, new RegExp('value="style:' + name + '" selected'));
      assert.ok(!html.includes(kind === 'color' ? 'ProbeFont' : 'ProbeColor'));
      assert.equal(renderChoice({ kind, strings }), '');
      assert.equal(renderChoice({ kind, strings, items: [] }), '');
    }
    const color = renderColor({ strings, label: 'TextColor', styleItems: items, value: '#123456' });
    assert.match(color, /form-style-item-choice/);
    assert.match(color, /type="color"/);
    assert.match(color, /value="#123456"/);
    const configured = renderColor({ strings, label: 'TextColor', styleItems: items, value: 'style:ProbeColor' });
    assert.match(configured, /type="color"[^>]*value="#A35B24"/);
    assert.match(configured, /value="style:ProbeColor" selected/);
    assert.ok(configured.indexOf('type="color"') < configured.indexOf('form-style-item-choice'));
    assert.match(renderColor({ strings, label: 'TextColor', value: 'style:Unknown' }), /type="color"[^>]*value="#000000"/);
    const font = renderFont({ strings, styleItems: items, qualifiers: qualifiers({ ref: 'style:ProbeFont', kind: 'StyleItem', height: '12', bold: 'false' }) });
    assert.match(font, /form-style-item-choice/);
    assert.match(font, /value="style:ProbeFont" selected/);
    assert.match(font, /value="12"/);
  }
});

test('choosing a configuration font uses the native style reference and preserves custom qualifiers', () => {
  const original = qualifiers({ ref: 'sys:DefaultGUIFont', kind: 'WindowsFont', height: '12', bold: 'false', italic: '1', scale: '125' });
  const selected = patchFont(original, 'ref', 'style:ProbeFont');
  assert.equal(fontAttribute(selected, 'ref'), 'style:ProbeFont');
  assert.equal(fontAttribute(selected, 'kind'), 'StyleItem');
  assert.deepEqual(selected.filter(([key]) => !['ref', 'kind'].includes(key.name)), original.filter(([key]) => !['ref', 'kind'].includes(key.name)));
  assert.equal(fontAttribute(original, 'ref'), 'sys:DefaultGUIFont');
});
