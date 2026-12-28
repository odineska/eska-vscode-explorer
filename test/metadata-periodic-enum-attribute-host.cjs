const assert = require('node:assert/strict');
const { join } = require('node:path');
const { until } = require('./webview-host.cjs');
const { runPeriodic } = require('./metadata-periodic-attribute-harness.cjs');

exports.run = () => runPeriodic({ inspect, choose, useMenu: true });
const readable = label => label.replace(/[\u2068\u2069]/g, '');
const targets = ['F_Other', 'F_Status'];
const reference = object => ({ kind: 'reference', object });

function inspect({ schema, result, mode }) {
  result.target = process.env.ESKA_ENUM_TARGET ?? 'F_Status';
  assert.ok(targets.includes(result.target), 'ESKA_ENUM_TARGET must be F_Status or F_Other');
  assert.deepEqual(schema.kinds, ['attribute']);
  assert.equal(schema.writable, true);
  assert.ok(!schema.capabilities.sameFamilyReferenceCombinations?.length);
  const catalog = result.ownerName === 'F_DayMain' ? ['catalog:Клиенты'] : [];
  assert.deepEqual(schema.references.map(ref => ref.object),
    [...catalog, ...(mode === 'baseline' ? [] : targets.map(name => 'enum:' + name))]);
  for (const ref of schema.references) {
    const enumeration = ref.object.startsWith('enum:');
    assert.equal(ref.kind, enumeration ? 'Enum' : 'Catalog');
    assert.equal(ref.object, (enumeration ? 'enum:' : 'catalog:') + ref.name);
    assert.equal(ref.key.name, (enumeration ? 'EnumRef.' : 'CatalogRef.') + ref.name);
    assert.equal(readable(ref.caption['ru-RU']), (enumeration ? 'Перечисление · ссылка: ' : 'Справочник · ссылка: ') + ref.name);
    assert.equal(readable(ref.caption['en-US']), (enumeration ? 'Enum · reference: ' : 'Catalog · reference: ') + ref.name);
  }
}

async function choose({ client, labels, prompt, shot, locale, mode, name, result, fieldCaptions, schema }) {
  await prompt(fieldCaptions.name[locale]);
  await client.submitInput(name);
  await prompt(fieldCaptions.type[locale]);
  await until(async () => (await labels()).length > 0, 'EnumRef attribute type choices');
  result.options = await labels();
  assert.deepEqual(result.options.map(readable), [
    ...schema.capabilities.primitiveTypes.map(item => item.caption[locale]), ...result.references,
  ].map(readable));
  assert.equal(await client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-checkbox')].some(x => x.getClientRects().length)"), false);
  await shot('02-types');
  if (mode === 'baseline') {
    await client.key('Escape', 'Escape', 27);
    return;
  }
  const ref = schema.references.find(item => item.object === 'enum:' + result.target);
  const caption = ref.caption[locale];
  await client.typeText(result.target);
  await until(async () => {
    const options = await labels();
    return options.length === 1 && readable(options[0]) === readable(caption);
  }, 'only selected EnumRef');
  await shot('03-enum');
  await client.key('Enter', 'Enter', 13);
  return { reviewType: fieldCaptions.type[locale] + ': ' + caption,
    compare: true, types: [reference(ref.object)], referenceFile: join('Enums', result.target + '.xml'),
    type: '<Type><v8:Type>cfg:EnumRef.' + result.target + '</v8:Type></Type>' };
}
