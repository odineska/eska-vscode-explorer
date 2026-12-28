const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const vscode = require('vscode');
const { until, frame } = require('./webview-host.cjs');

const date = fractions => ({ kind: 'date', fractions });
const variable = { kind: 'string', length: 17, fixed: false };
const catalog = { kind: 'reference', object: 'catalog:Клиенты' };
const readable = label => label.replace(/[\u2068\u2069]/g, '');
const boolean = { kind: 'boolean' };

exports.inspectScalar = async ({ app, project, schema, result, client }, { fractions, hasCatalog, probe, resourceTime }) => {
  const { owner, snapshot, capabilities: caps } = schema;
  const { ownerName } = result;
  const hasString = result.primitives.includes('string');
  assert.equal(schema.writable, result.primitives.length !== 0);
  assert.deepEqual(schema.references.map(ref => ref.object), hasCatalog ? [catalog.object] : []);
  assert.ok(!caps.sameFamilyReferenceCombinations?.length);
  if (hasString) assert.deepEqual(caps.allowedLength.map(option => option.value), [false]);
  if (fractions.length) {
    assert.deepEqual(caps.dateFractions.map(option => option.value), fractions);
    assert.deepEqual(caps.primitiveTypes.find(type => type.default.kind === 'date').default, date(fractions.at(-1)));
  }
  const preview = (types, kind = 'attribute') => app.tree.request(project, 'metadata/previewCreate',
    { request: { owner, snapshot, kind, name: 'Проба', types, synonyms: [], comment: '' } });
  const number = { kind: 'number', digits: 10, fractionDigits: 0, nonNegative: false };
  const supported = caps.numberQualifiers?.some(q => q.digits === number.digits
    && q.fractionDigits === number.fractionDigits && q.nonNegative === number.nonNegative);
  const invalid = { fixed: [{ ...variable, fixed: true }], mixed: [probe, variable],
    named: [{ kind: 'reference', object: 'defined-type:ПроверочныйТип' }] };
  if (!supported) invalid.number = [number];
  if (!result.primitives.includes('boolean')) invalid.boolean = [boolean];
  if (!hasCatalog) invalid.catalog = [catalog];
  if (!hasString) invalid.string = [variable];
  for (const value of ['date', 'dateTime', 'time'])
    if (!fractions.includes(value)) invalid[value] = [date(value)];
  result.rejected = {};
  for (const [key, types] of Object.entries(invalid)) {
    await assert.rejects(preview(types), error => {
      result.rejected[key] = error.domain;
      return error.domain === (schema.writable ? 'creation_invalid' : 'property_read_only');
    }, key);
  }
  // Probe existing types before observing the wizard, without writing any changes.
  result.retained = [];
  async function retain(type, xml, kind = 'attribute') {
    const plan = await preview([type], kind);
    assert.deepEqual(plan.prepared.request.types, [type]);
    assert.ok(plan.changes[0].replacement.includes(xml), xml);
    result.retained.push({ kind, type, xml });
  }
  if (supported) await retain(number, '<v8:Type>xs:decimal</v8:Type>');
  if (hasString) await retain(variable, '<v8:AllowedLength>Variable</v8:AllowedLength>');
  if (hasCatalog) await retain(catalog, '<v8:Type>cfg:CatalogRef.Клиенты</v8:Type>');
  for (const part of fractions) await retain(date(part), '<v8:DateFractions>' + (part === 'date' ? 'Date' : 'DateTime') + '</v8:DateFractions>');
  if (resourceTime) {
    const resource = await app.tree.request(project, 'metadata/creationSchema', { owner });
    assert.deepEqual(resource.kinds, ['resource']);
    result.resourceFractions = resource.capabilities.dateFractions.map(option => option.value);
    assert.deepEqual(result.resourceFractions, ['date', 'time', 'dateTime']);
    await retain(date('time'), '<v8:DateFractions>Time</v8:DateFractions>', 'resource');
  }
  const visible = `[...document.querySelectorAll('.part.sidebar .monaco-list-row')].some(row => {
    const box = row.getBoundingClientRect(), view = row.closest('.monaco-list').getBoundingClientRect();
    return row.innerText.trim() === ${JSON.stringify(ownerName)} && box.top >= view.top && box.bottom <= view.bottom;
  })`;
  await until(() => client.evaluate(visible), 'visible owner ' + ownerName);
  result.visibleOwner = ownerName;
};

exports.pickPrimitive = async ({ client, labels, title, prompt, shot, locale, mode, name, result, fieldCaptions, schema }, label, control = false) => {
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
  if (!control)
    assert.deepEqual(result.options, [...schema.capabilities.primitiveTypes.map(t => t.caption[locale]), ...result.references].map(readable));
  assert.equal(await client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-checkbox')].some(x=>x.getClientRects().length)"), false);
  await shot('02-types');
  if (mode === 'baseline') return void await escape();

  const focused = () => client.evaluate("document.querySelector('.quick-input-widget .monaco-list-row.focused')?.innerText.trim()");
  async function select(options, label) {
    const index = options.indexOf(label);
    assert.ok(index >= 0, label);
    for (let i = 0; i < index; i++) await client.key('ArrowDown', 'ArrowDown', 40);
    await until(async () => await focused() === label, 'focus ' + label);
    await enter();
  }
  await select(result.options, label);
  return { focused, select };
};

// Introduce the conflict only after the user has inspected both diff documents.
exports.guard = async ({ file, result, original, ru, dirty, reviewTitle, reviewDetail }) => {
  result.guard = dirty ? 'unsaved' : 'stale';
  const marker = dirty ? '<!-- ESKA buffer -->' : '<!-- ESKA external -->';
  const uri = vscode.Uri.file(file);
  const doc = await vscode.workspace.openTextDocument(uri);
  const initial = doc.getText();
  if (dirty) {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, doc.positionAt(initial.length), marker);
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.ok(doc.isDirty);
    assert.equal(doc.getText(), initial + marker);
    result.bufferBefore = doc.getText();
  } else await fs.appendFile(file, marker);
  return async () => {
    const expected = dirty ? (ru ? 'В редакторе XML есть несохранённые изменения' : 'The XML editor has unsaved changes')
      : (ru ? 'Исходник изменился' : 'The source changed');
    const draft = await frame({ selector: '#source[hidden]', state: {} });
    try {
      const text = id => draft.evaluate('document.getElementById(' + JSON.stringify(id) + ').textContent');
      await until(async () => (await text('changes')).startsWith(expected), 'visible ' + result.guard + ' draft');
      assert.equal(await text('title'), reviewTitle);
      result.message = await text('changes');
      const [owner, effect, ...fields] = reviewDetail.split('\n');
      assert.equal(effect, ru ? 'Новый элемент добавится в исходник владельца. База не обновится.'
        : 'Adds a declaration to the owner’s source. The infobase is not updated.');
      const [notice, ...details] = result.message.split('\n');
      assert.ok(notice.includes(ru ? 'Элемент не создан.' : 'The item was not created.'));
      assert.deepEqual(details, ['', owner, ...fields]);
      assert.equal(await draft.evaluate('document.getElementById("source").hidden'), true);
      assert.equal(await text('accept'), ru ? 'Проверить черновик' : 'Recheck draft');
      assert.equal(await draft.evaluate('document.getElementById("accept").disabled'), false);
      assert.equal(await text('cancel'), ru ? 'Отмена' : 'Cancel');
      await draft.evaluate('document.getElementById("cancel").focus()');
      await draft.key(' ', 'Space', 32);
    } finally { draft.close(); }
    if (dirty) {
      assert.ok(doc.isDirty);
      result.bufferAfter = doc.getText();
      assert.equal(result.bufferAfter, result.bufferBefore);
      result.bufferPreserved = true;
      return original;
    }
    return Buffer.concat([original, Buffer.from(marker)]);
  };
};
