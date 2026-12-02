import test from 'node:test';
import assert from 'node:assert/strict';
import { formStrings } from '../out/form-preview/strings.js';
import { inspectorNodeName } from '../webview/forms/inspector-model.mjs';

// These are the field types exercised by the managed-form renderer gallery.
const fields = ['InputField', 'CheckBoxField', 'CalendarField', 'ChartField', 'FormattedDocumentField',
  'HTMLDocumentField', 'LabelField', 'ProgressBarField', 'TrackBarField', 'RadioButtonField', 'PictureField',
  'SpreadSheetDocumentField', 'PlannerField', 'TextDocumentField', 'PDFDocumentField', 'DendrogramField',
  'GanttChartField', 'GeographicalSchemaField', 'GraphicalSchemaField', 'PeriodField'];

test('all supported gallery fields have RU/EN captions for palette and creation choices', () => {
  const ru = formStrings('ru-RU'), en = formStrings('en-US');
  assert.deepEqual(Object.keys(ru).sort(), Object.keys(en).sort());
  for (const kind of fields) {
    assert.match(ru[`elementKind.${kind}`], /[А-Яа-я]/u, kind);
    assert.match(en[`elementKind.${kind}`], /[A-Za-z]/u, kind);
    assert.notEqual(en[`elementKind.${kind}`], kind);
    assert.notEqual(ru[`elementKind.${kind}`], en[`elementKind.${kind}`]);
  }
});

test('unnamed tree elements use localized kinds while XML identifiers stay unchanged', () => {
  for (const locale of ['ru-RU', 'en-US']) {
    const strings = formStrings(locale);
    for (const kind of fields) {
      assert.equal(inspectorNodeName({ kind }, strings), strings[`elementKind.${kind}`]);
      for (const name of ['CalendarField', 'МойКалендарь']) {
        assert.equal(inspectorNodeName({ kind, name }, strings), name);
      }
    }
    assert.equal(inspectorNodeName({ kind: 'FutureField' }, strings), 'FutureField');
    assert.equal(inspectorNodeName({ kind: 'AutoCommandBar' }, strings), strings.commandBar);
  }
});

test('table Pickup captions use the standard localization and preserve authored titles', async () => {
  const { caption } = await import('../webview/forms/model.mjs');
  const button = { name: 'СписокПодбор', presentation: { caption: { kind: 'standard', key: 'command.Pickup' } } };
  for (const [locale, expected] of [['ru-RU', 'Подбор'], ['en-US', 'Select items']]) {
    const state = { locale, strings: formStrings(locale) };
    assert.equal(caption(button, state), expected);
    assert.equal(caption({ ...button, presentation: { caption: { kind: 'literal', items: [{ language: 'ru', content: 'Мой подбор' }] } } }, state), 'Мой подбор');
    assert.equal(button.name, 'СписокПодбор');
  }
});
