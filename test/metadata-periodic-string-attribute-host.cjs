const assert = require('node:assert/strict');
const { until } = require('./webview-host.cjs');
const { runPeriodic, checkPriorPrimitives } = require('./metadata-periodic-attribute-harness.cjs');

exports.run = () => runPeriodic({ choose });

async function choose({ client, title, labels, prompt, shot, locale, ru, mode, name, length, result, fieldCaptions, schema }) {
  const { primitives, references, period, main } = result;
  const { allowedLength } = schema.capabilities;
  const primitive = ru ? 'Строка' : 'String';
  const lengthTitle = ru ? 'Строка: Длина (Переменная)' : 'String: Length (Variable)';
  const reviewType = ru ? `Тип: Строка (Переменная, Длина ${length})` : `Type: String (Variable, Length ${length})`;
  // The date suite checks exactly where newer servers offer the additional primitive.
  const hasDate = primitives.includes('date') && (period === 'RecorderPosition'
    || result.writeMode === 'Independent' && !(period === 'Second' && main));
  checkPriorPrimitives(schema.capabilities, mode === 'baseline' ? [] : hasDate ? ['string', 'date'] : ['string'],
    mode !== 'baseline' && (hasDate || result.writeMode === 'RecorderSubordinate' && period === 'Day'));
  // Newer servers may also offer the catalog pair. Its exact profile matrix
  // is covered by the separate reference suite. Keep the old named-type check.
  const catalogs = schema.references.filter(ref => ref.kind === 'Catalog');
  if (catalogs.length) {
    assert.notEqual(mode, 'baseline');
    assert.deepEqual(catalogs.map(ref => ref.object).sort(), ['catalog:Клиенты', 'catalog:Товары']);
  }
  assert.deepEqual(schema.references.filter(ref => ref.kind !== 'Catalog').map(ref => ref.kind),
    period === 'Second' && !main ? ['DefinedType'] : []);
  if (mode === 'baseline') {
    if (references.length) {
      await until(async () => (await labels()).some(x => /Определяемым типом|defined type/i.test(x)), 'named-only route');
      await client.key('Enter', 'Enter', 13);
    }
    await prompt(fieldCaptions.name[locale]);
    if (references.length) {
      await client.submitInput(name);
      await prompt(fieldCaptions.type[locale]);
      await until(async () => (await labels()).length > 0, 'named types');
      assert.deepEqual(await labels(), references);
    }
    result.baselinePrompt = await title();
    await shot('02-baseline');
    await client.key('Escape', 'Escape', 27);
    return;
  }
  assert.deepEqual(allowedLength.map(item => item.value), [false]);
  await prompt(fieldCaptions.name[locale]);
  await client.submitInput(name);
  await prompt(fieldCaptions.type[locale]);
  await until(async () => (await labels()).includes(primitive), 'direct string in native picker');
  result.options = await labels();
  assert.deepEqual(result.options, [...schema.capabilities.primitiveTypes.map(item => item.caption[locale]), ...references]);
  await shot('02-types');
  assert.equal(result.options[0], primitive);
  await client.key('Enter', 'Enter', 13);
  await prompt(lengthTitle);
  result.lengthTitle = await title();
  await client.typeText(String(length));
  await until(() => client.evaluate('document.activeElement.value === ' + JSON.stringify(String(length))), 'entered length');
  await shot('03-length');
  await client.key('Enter', 'Enter', 13);
  const type = '<Type><v8:Type>xs:string</v8:Type><v8:StringQualifiers><v8:Length>' + length
    + '</v8:Length><v8:AllowedLength>Variable</v8:AllowedLength></v8:StringQualifiers></Type>';
  return { reviewType, type };
}
