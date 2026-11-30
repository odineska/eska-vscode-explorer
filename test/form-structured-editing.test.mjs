import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { transformAsync } from '@babel/core';
import solid from '@solidjs/babel-plugin';
import { editableStructured, formatEditValue, patchLocalizedEntry, patchStructured, READABLE_NS, structuredField } from '../webview/forms/editor-structured.mjs';
import { FORM_NS } from '../webview/forms/model.mjs';
import { fontAttribute, patchFont } from '../webview/forms/editor-font.mjs';

const field = (name, value, qualifiers = [], namespace = READABLE_NS) => ({ key: { namespace, name }, qualifiers, value });
const text = (name, text) => field(name, { Text: text });
const annotations = [[{ namespace: 'urn:vendor', name: 'version' }, 'keep']];

const editor = build({
  stdin: { contents: `export { canEditFormProperty, fieldDrafts } from './webview/forms/FormEditorFields.jsx';
    import { UserVisibilityField, PictureField } from './webview/forms/FormStructuredFields.jsx';
    import { renderToString } from '@solidjs/web';
    export const renderVisibility = props => renderToString(() => UserVisibilityField(props));
    export const renderPicture = props => renderToString(() => PictureField(props));`,
  resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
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

test('initial visibility can be authored without changing role-specific settings or annotations', () => {
  const role = field('Role', { Record: [text('Name', 'Finance'), text('Visible', 'false')] }, annotations);
  const original = { Record: [text('Common', 'true'), role, field('Common', { Text: 'opaque' }, [], 'urn:vendor')] };
  const before = structuredClone(original);
  assert.equal(editableStructured(original, ['Common']), true);
  const next = patchStructured(original, 'Common', 'false');
  assert.equal(structuredField(next, 'Common'), 'false');
  assert.deepEqual(next.Record.slice(1), original.Record.slice(1));
  assert.deepEqual(original, before);
  const reset = patchStructured(next, 'Common', '');
  assert.deepEqual(reset.Record, original.Record.slice(1));
  const created = patchStructured(undefined, 'Common', 'false');
  assert.deepEqual(created, { Record: [text('Common', 'false')] });
});

test('picture reference and transparency retain other rendering data and scalar type annotations', () => {
  const ref = field('Ref', { TypedText: { text: 'StdPicture.Change', key: { namespace: 'http://www.w3.org/2001/XMLSchema', name: 'string' } } }, annotations);
  const original = { Record: [ref, text('LoadTransparent', 'true'), text('FutureSetting', 'keep')] };
  const next = patchStructured(patchStructured(original, 'Ref', 'CommonPicture.Icon'), 'LoadTransparent', 'false');
  assert.equal(structuredField(next, 'Ref'), 'CommonPicture.Icon');
  assert.deepEqual(next.Record[0].qualifiers, annotations);
  assert.deepEqual(next.Record[0].value.TypedText.key, ref.value.TypedText.key);
  assert.deepEqual(next.Record[2], original.Record[2]);
  assert.equal(structuredField(original, 'LoadTransparent'), 'true');
  assert.equal(structuredField(patchStructured(undefined, 'Ref', 'StdPicture.Change'), 'Ref'), 'StdPicture.Change');
});

test('ambiguous and unsupported known fields remain read-only instead of being flattened', async () => {
  const { canEditFormProperty } = await editor;
  const node = { kind: 'Button' };
  for (const [name, editor, names] of [['UserVisible', 'dialog', ['Common']], ['Picture', 'picture', ['Ref', 'LoadTransparent']]]) {
    const definition = { name, editor, source: 'property' };
    assert.equal(canEditFormProperty(node, definition), true);
    const known = names[0];
    const content = known === 'Common' ? 'false' : 'StdPicture.Change';
    const property = { value: { Record: [text(known, content)] }, qualifiers: annotations };
    assert.equal(canEditFormProperty(node, definition, { writable: true, property }), true);
    assert.equal(canEditFormProperty(node, definition, { writable: false, property }), false);
    assert.equal(canEditFormProperty(node, definition, { property: { ...property, value: { Record: [text(known, content), text(known, content)] } } }), false);
    assert.equal(canEditFormProperty(node, definition, { property: { ...property, value: { Record: [field(known, { Unsupported: 'MixedContent' })] } } }), false);
  }
  assert.equal(editableStructured({ Record: [text('Common', 'maybe')] }, ['Common']), false);
});

test('structured editors show initial visibility, picture reference and transparency controls', async () => {
  const { renderVisibility, renderPicture } = await editor;
  const strings = { editUserVisibilityCommon: 'Visible for all', editPictureReference: 'Picture reference', editPictureTransparent: 'Load transparent', editAutomatic: 'Auto', editTrue: 'Yes', editFalse: 'No', editAdditionalSettings: 'Additional settings' };
  assert.match(renderVisibility({ strings, value: { Record: [text('Common', 'false'), text('Role', 'Finance')] } }), /data-structured-field="Common"/);
  assert.match(renderVisibility({ strings, value: { Record: [text('Common', 'false'), text('Role', 'Finance')] } }), /Additional settings/);
  const markup = renderPicture({ strings, value: { Record: [text('Ref', 'StdPicture.Change'), text('LoadTransparent', 'true')] } });
  assert.match(markup, /value="StdPicture.Change"/);
  assert.match(markup, /data-structured-field="LoadTransparent"/);
});


test('legacy scalar formats keep their encoding while empty and localized formats stay localized', () => {
  const values = [{ language: 'ru', content: 'ЧН=0' }];
  assert.deepEqual(formatEditValue({ Text: 'ЧДЦ=2' }, values), { Text: 'ЧН=0' });
  const typed = { TypedText: { text: 'old', key: { namespace: 'http://www.w3.org/2001/XMLSchema', name: 'string' } } };
  assert.deepEqual(formatEditValue(typed, values), { TypedText: { ...typed.TypedText, text: 'ЧН=0' } });
  assert.deepEqual(formatEditValue({ Record: [] }, values), { Localized: values });
  assert.deepEqual(formatEditValue(undefined, values), { Localized: values });
  assert.equal(editableStructured({ Record: [] }, ['Common']), true);
});

test('mapping pictures with a distinct XML structure do not enter the reference picture editor', async () => {
  const { canEditFormProperty } = await editor;
  assert.equal(canEditFormProperty({ kind: 'PictureField' }, { source: 'property', editor: 'picture', name: 'ValuesPicture' }), false);
});

function element(id, name, value, qualifiers = []) {
  return { target: { kind: 'element', id }, properties: [{ property: field(name, value, qualifiers, FORM_NS) }] };
}

test('group edits retain each picture and role, including two edits before the next render', async () => {
  const { fieldDrafts } = await editor;
  for (const [name, setting, detail] of [['Picture', 'LoadTransparent', 'Ref'], ['UserVisible', 'Common', 'Role']]) {
    const definition = { source: 'property', name };
    const nodes = ['First', 'Second'].map((value, index) => element(index + 1, name,
      { Record: [text(detail, value), text('FutureSetting', value)] }, index ? annotations : []));
    const changed = fieldDrafts(nodes, definition, null, value => patchStructured(value, setting, 'true'));
    for (const [index, draft] of [...changed.values()].entries()) {
      assert.equal(structuredField(draft.value, detail), index ? 'Second' : 'First');
      assert.equal(structuredField(draft.value, setting), 'true');
      assert.deepEqual(draft.qualifiers, nodes[index].properties[0].property.qualifiers);
    }
    const next = fieldDrafts(nodes.toReversed(), definition, changed, value => patchStructured(value, detail, 'Updated'));
    for (const draft of next.values()) {
      assert.equal(structuredField(draft.value, detail), 'Updated');
      assert.equal(structuredField(draft.value, setting), 'true');
      assert.equal(structuredField(draft.value, 'FutureSetting'), draft.target.id === 1 ? 'First' : 'Second');
    }
  }
});

test('group edits change only the chosen font attribute or caption language', async () => {
  const { fieldDrafts } = await editor;
  const fonts = [10, 12].map(height => element(height, 'Font', { Text: '' }, patchFont([], 'height', String(height))));
  const bold = fieldDrafts(fonts, { name: 'Font' }, null, { Text: '' }, qualifiers => patchFont(qualifiers, 'bold', 'true'));
  for (const { target, qualifiers } of bold.values()) {
    assert.equal(fontAttribute(qualifiers, 'height'), String(target.id));
    assert.equal(fontAttribute(qualifiers, 'bold'), 'true');
  }
  const ru = { language: 'ru', content: 'Новый' };
  const titles = ['One', 'Two'].map((content, i) => element(i + 1, 'Title', { Localized: [{ language: 'en', content }] }));
  const edited = fieldDrafts(titles, { name: 'Title' }, null, value => patchLocalizedEntry(value, 'ru', ru, false));
  assert.deepEqual([...edited.values()].map(draft => draft.value.Localized), [
    [{ language: 'en', content: 'One' }, ru], [{ language: 'en', content: 'Two' }, ru],
  ]);
  assert.deepEqual(patchLocalizedEntry({ Text: 'old' }, 'ru', ru, true), { Text: 'Новый' });
});
