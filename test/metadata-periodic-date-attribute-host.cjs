const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const vscode = require('vscode');
const { until } = require('./webview-host.cjs');
const { runPeriodic } = require('./metadata-periodic-attribute-harness.cjs');

const date = fractions => ({ kind: 'date', fractions });
const variable = { kind: 'string', length: 17, fixed: false };
const catalog = { kind: 'reference', object: 'catalog:Клиенты' };
const readable = label => label.replace(/[\u2068\u2069]/g, '');
const name = 'ДатаПроверки';
exports.run = () => runPeriodic({ name, inspect, choose, guard,
  delay: (mode, owner) => mode === 'cancel' && ['F_Date06', 'LegacyDate'].includes(owner) });

async function inspect({ app, project, schema, result, mode, client }) {
  const { owner, snapshot, capabilities: caps } = schema;
  const { ownerName, fractions } = result;
  if (process.env.ESKA_DATE_CONTROL === '1') {
    assert.deepEqual(caps.dateFractions.map(option => option.value), ['date', 'time', 'dateTime']);
    assert.deepEqual(caps.primitiveTypes.find(type => type.default.kind === 'date').default, date('dateTime'));
    return;
  }
  const previous = ownerName === 'F_Date04' ? [] : ['string'];
  const hasCatalog = ['F_Date02', 'F_Date06', 'F_Date07'].includes(ownerName);
  assert.deepEqual(result.primitives, mode === 'baseline' ? previous : [...previous, 'date']);
  assert.equal(schema.writable, mode !== 'baseline' || previous.length !== 0);
  assert.deepEqual(schema.references.map(ref => ref.object), hasCatalog ? [catalog.object] : []);
  assert.ok(!caps.sameFamilyReferenceCombinations?.length);
  if (previous.length) assert.deepEqual(caps.allowedLength.map(option => option.value), [false]);
  if (mode !== 'baseline') {
    assert.deepEqual(caps.dateFractions.map(option => option.value), fractions);
    assert.deepEqual(caps.primitiveTypes.find(type => type.default.kind === 'date').default, date(fractions.at(-1)));
  }
  const preview = (types, kind = 'attribute') => app.tree.request(project, 'metadata/previewCreate',
    { request: { owner, snapshot, kind, name: 'Проба', types, synonyms: [], comment: '' } });
  const invalid = { number: [{ kind: 'number', digits: 10, fractionDigits: 0, nonNegative: false }],
    boolean: [{ kind: 'boolean' }], fixed: [{ ...variable, fixed: true }], mixed: [date(fractions[0]), variable],
    named: [{ kind: 'reference', object: 'defined-type:ПроверочныйТип' }] };
  if (!hasCatalog) invalid.catalog = [catalog];
  if (!previous.length) invalid.string = [variable];
  for (const value of ['date', 'dateTime', 'time'])
    if (mode === 'baseline' || !fractions.includes(value)) invalid[value] = [date(value)];
  result.rejected = {};
  for (const [key, types] of Object.entries(invalid)) {
    await assert.rejects(preview(types), error => {
      result.rejected[key] = error.domain;
      return error.domain === (schema.writable ? 'creation_invalid' : 'property_read_only');
    }, key);
  }
  if (previous.length) assert.deepEqual((await preview([variable])).prepared.request.types, [variable]);
  if (hasCatalog) assert.deepEqual((await preview([catalog])).prepared.request.types, [catalog]);
  if (ownerName === 'F_Date06') {
    const resource = await app.tree.request(project, 'metadata/creationSchema', { owner });
    assert.deepEqual(resource.kinds, ['resource']);
    result.resourceFractions = resource.capabilities.dateFractions.map(option => option.value);
    assert.deepEqual(result.resourceFractions, ['date', 'time', 'dateTime']);
    const plan = await preview([date('time')], 'resource');
    assert.deepEqual(plan.prepared.request.types, [date('time')]);
    assert.match(plan.changes[0].replacement, /<v8:DateFractions>Time<\/v8:DateFractions>/);
  }
  const visible = `[...document.querySelectorAll('.part.sidebar .monaco-list-row')].some(row => {
    const box = row.getBoundingClientRect(), view = row.closest('.monaco-list').getBoundingClientRect();
    return row.innerText.trim() === ${JSON.stringify(ownerName)} && box.top >= view.top && box.bottom <= view.bottom;
  })`;
  await until(() => client.evaluate(visible), 'visible owner ' + ownerName);
  result.visibleOwner = ownerName;
}

async function choose({ client, labels, title, prompt, shot, locale, ru, mode, result, fieldCaptions, schema }) {
  const { primitiveTypes, dateFractions } = schema.capabilities;
  const enter = () => client.key('Enter', 'Enter', 13);
  const escape = () => client.key('Escape', 'Escape', 27);
  await prompt(fieldCaptions.name[locale]);
  if (!schema.writable) {
    assert.equal(mode, 'baseline');
    result.baselinePrompt = await title();
    await shot('02-baseline');
    return void await escape();
  }
  await client.submitInput(name);
  await prompt(fieldCaptions.type[locale]);
  await until(async () => (await labels()).length > 0, 'type choices');
  result.options = (await labels()).map(readable);
  if (process.env.ESKA_DATE_CONTROL !== '1')
    assert.deepEqual(result.options, [...primitiveTypes.map(t => t.caption[locale]), ...result.references].map(readable));
  assert.equal(await client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-checkbox')].some(x=>x.getClientRects().length)"), false);
  await shot('02-types');
  if (mode === 'baseline') return void await escape();

  const dateLabel = ru ? 'Дата' : 'Date';
  const titleLabel = ru ? 'Состав даты' : 'Date fractions';
  const captions = ru ? { date: 'Дата', dateTime: 'Дата и время', time: 'Время' }
    : { date: 'Date', dateTime: 'Date and time', time: 'Time' };
  const selected = { Date: 'date', DateTime: 'dateTime', Time: 'time' }[result.fraction];
  const focused = () => client.evaluate("document.querySelector('.quick-input-widget .monaco-list-row.focused')?.innerText.trim()");
  async function select(options, label) {
    const index = options.indexOf(label);
    assert.ok(index >= 0, label);
    for (let i = 0; i < index; i++) await client.key('ArrowDown', 'ArrowDown', 40);
    await until(async () => await focused() === label, 'focus ' + label);
    await enter();
  }
  await select(result.options, dateLabel);
  await prompt(dateLabel + ': ' + titleLabel);
  const initial = primitiveTypes.find(type => type.default.kind === 'date').default.fractions;
  const options = [initial, ...dateFractions.map(option => option.value).filter(part => part !== initial)].map(part => captions[part]);
  await until(async () => (await labels()).length === options.length, 'fractions');
  result.fractionOptions = await labels();
  assert.deepEqual(result.fractionOptions, options);
  result.initial = await focused();
  assert.equal(result.initial, options[0]);
  await shot('03-fractions');
  await select(options, captions[selected]);
  return { reviewType: fieldCaptions.type[locale] + ': ' + dateLabel + ' (' + titleLabel + ': ' + captions[selected] + ')',
    card: true, compare: true, types: [date(selected)],
    type: '<Type><v8:Type>xs:dateTime</v8:Type><v8:DateQualifiers><v8:DateFractions>' + result.fraction
      + '</v8:DateFractions></v8:DateQualifiers></Type>' };
}

// Introduce the conflict only after the user has inspected both diff documents.
async function guard({ file, result, original, client, ru }) {
  const dirty = result.fraction === 'DateTime';
  result.guard = dirty ? 'unsaved' : 'stale';
  const marker = '<!-- ' + result.guard + ' -->';
  const uri = vscode.Uri.file(file);
  const doc = await vscode.workspace.openTextDocument(uri);
  const initial = doc.getText();
  if (dirty) {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, doc.positionAt(initial.length), marker);
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.ok(doc.isDirty);
    assert.equal(doc.getText(), initial + marker);
  } else await fs.appendFile(file, marker);
  return async () => {
    const expected = dirty ? (ru ? 'несохранённые изменения' : 'unsaved changes') : (ru ? 'Исходник изменился' : 'The source changed');
    await until(async () => {
      result.message = await client.evaluate(`[...document.querySelectorAll('.notification-list-item-message')].map(x=>x.innerText).find(x=>x.includes(${JSON.stringify(expected)}))`);
      return !!result.message;
    }, 'visible ' + result.guard + ' notification');
    if (dirty) {
      assert.ok(doc.isDirty);
      assert.equal(doc.getText(), initial + marker);
      result.bufferPreserved = true;
      return original;
    }
    return Buffer.concat([original, Buffer.from(marker)]);
  };
}
