const assert = require('node:assert/strict');
const { join } = require('node:path');
const { until } = require('./webview-host.cjs');
const { runPeriodic } = require('./metadata-periodic-attribute-harness.cjs');
const { guard } = require('./metadata-periodic-scalar.cjs');

exports.run = () => runPeriodic({ inspect, choose, guard, useMenu: true });
const readable = label => label.replace(/[\u2068\u2069]/g, '');
const members = {
  'catalog:Контрагенты': join('Catalogs', 'Контрагенты.xml'),
  'catalog:Организации': join('Catalogs', 'Организации.xml'),
};

function inspect({ schema, result, mode }) {
  const month = result.ownerName === 'F_Month';
  assert.deepEqual(schema.kinds, ['attribute']);
  assert.deepEqual(result.primitives, month ? [] : ['string', 'number', 'boolean', 'date']);
  assert.ok(!schema.capabilities.sameFamilyReferenceCombinations?.length);
  result.writable = schema.writable;
  assert.equal(schema.writable, !result.readonly && !(mode === 'baseline' && month));
  if (!schema.writable) return assert.deepEqual(schema.references, []);

  const [ref] = schema.references;
  assert.deepEqual(schema.references.map(item => item.object),
    [month ? 'document:Заявка' : 'defined-type:УчастникЭДО']);
  result.target = month ? 'Заявка' : 'УчастникЭДО';
  assert.equal(ref.name, result.target);
  assert.equal(ref.kind, month ? 'Document' : 'DefinedType');
  assert.equal(ref.key.name, month ? 'DocumentRef.Заявка' : 'DefinedType.УчастникЭДО');
  assert.equal(readable(ref.caption['ru-RU']), month ? 'Документ · ссылка: Заявка' : 'Определяемый тип: УчастникЭДО');
  assert.equal(readable(ref.caption['en-US']), month ? 'Document · reference: Заявка' : 'Defined Type: УчастникЭДО');
}

async function choose({ client, title, labels, prompt, shot, locale, ru, mode, name, result, fieldCaptions, schema }) {
  await prompt(fieldCaptions.name[locale]);
  if (!schema.writable) {
    // The old Month schema falls back to ordinary creation. Do not submit a name there.
    result.baselinePrompt = await title();
    if (!result.readonly) return void await client.key('Escape', 'Escape', 27);
    await client.submitInput(name);
    await until(async () => {
      const messages = await client.evaluate("[...document.querySelectorAll('.notification-list-item-message')].map(x => x.innerText)");
      result.message = messages.find(text => text.includes(ru ? 'недоступно' : 'unavailable'));
      return !!result.message;
    }, 'write rejected for read-only owner');
    return;
  }
  await client.submitInput(name);
  await prompt(fieldCaptions.type[locale]);
  await until(async () => (await labels()).length > 0, 'register attribute type choices');
  result.options = (await labels()).map(readable);
  assert.deepEqual(result.options, [
    ...schema.capabilities.primitiveTypes.map(item => item.caption[locale]), ...result.references,
  ].map(readable));
  assert.equal(await client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-checkbox')].some(x => x.getClientRects().length)"), false);
  await shot('02-types');
  if (mode === 'baseline') return void await client.key('Escape', 'Escape', 27);

  const [ref] = schema.references;
  const caption = ref.caption[locale];
  await client.typeText(ref.name);
  await until(async () => {
    const filtered = await labels();
    return filtered.length === 1 && readable(filtered[0]) === readable(caption);
  }, 'only the selected reference');
  await client.key('Enter', 'Enter', 13);
  const named = ref.kind === 'DefinedType';
  const referenceFile = join(named ? 'DefinedTypes' : 'Documents', ref.name + '.xml');
  const staleTarget = process.env.ESKA_DOCUMENT_STALE_TARGET ?? ref.object;
  const staleFile = staleTarget === ref.object ? referenceFile : named && members[staleTarget];
  assert.equal(typeof staleFile, 'string', 'expected the type, one of its members, or the document');
  return {
    compare: true, reviewType: fieldCaptions.type[locale] + ': ' + caption,
    types: [{ kind: 'reference', object: ref.object }], referenceFile, staleFile, members: named ? members : undefined,
    type: named ? '<Type><v8:TypeSet>cfg:DefinedType.УчастникЭДО</v8:TypeSet></Type>'
      : '<Type><v8:Type>cfg:DocumentRef.Заявка</v8:Type></Type>',
  };
}
