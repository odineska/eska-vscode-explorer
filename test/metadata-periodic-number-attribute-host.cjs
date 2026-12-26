const assert = require('node:assert/strict');
const { until } = require('./webview-host.cjs');
const { runPeriodic } = require('./metadata-periodic-attribute-harness.cjs');
const { pickPrimitive, guard } = require('./metadata-periodic-scalar.cjs');

exports.run = () => runPeriodic({ inspect, choose, guard, useMenu: true });

const wanted = row => ({ digits: row.digits, fractionDigits: row.scale, nonNegative: row.sign === 'Nonnegative' });

async function inspect({ app, project, schema, result, checks, mode }) {
  const { capabilities: caps } = schema;
  const resource = result.kind === 'resource';
  assert.deepEqual(schema.kinds, [resource ? 'resource' : 'attribute']);
  assert.ok(schema.writable);
  if (resource || mode === 'baseline') {
    assert.equal(caps.numberQualifiers, undefined);
    assert.equal(result.primitives.includes('number'), resource);
    return;
  }
  const numbers = caps.primitiveTypes.filter(item => item.default.kind === 'number');
  assert.equal(numbers.length, 1);
  assert.deepEqual(numbers[0].default, { kind: 'number', ...caps.numberQualifiers[0] });
  assert.ok(caps.numberQualifiers.some(q => q.digits === result.digits && q.fractionDigits === result.scale
    && q.nonNegative === (result.sign === 'Nonnegative')));
  assert.deepEqual(caps.allowedSign.map(option => option.value).sort(),
    [...new Set(caps.numberQualifiers.map(q => q.nonNegative))].sort());
  // Negative controls are independent read-only probes, outside the wizard's observed RPCs.
  if (mode !== 'guard' || checks.length) return;
  for (const [name, digits, fractionDigits, nonNegative] of [['F_Num04', 11, 0, false], ['F_Num07', 15, 2, true]]) {
    const owner = 'information-register:' + name;
    const { capabilities, snapshot } = await app.tree.request(project, 'metadata/creationSchema', { owner, kind: 'attribute' });
    const type = { kind: 'number', digits, fractionDigits, nonNegative };
    assert.ok(!capabilities.numberQualifiers.some(q => q.digits === digits && q.fractionDigits === fractionDigits
      && q.nonNegative === nonNegative));
    const request = { owner, snapshot, kind: 'attribute', name: 'НовоеПоле', types: [type], synonyms: [], comment: '' };
    await assert.rejects(app.tree.request(project, 'metadata/previewCreate', { request }), error => {
      checks.push({ owner, type, domain: error.domain, details: error.details });
      return error.domain === 'creation_invalid' && error.details?.reason === 'number_qualifiers';
    });
  }
}

async function choose(context) {
  const { result, schema, locale, fieldCaptions, prompt, client, labels, ru, shot } = context;
  const label = ru ? 'Число' : 'Number';
  const picker = await pickPrimitive(context, label);
  if (!picker) return;
  const { digits, scale, sign } = result;
  const { numberQualifiers, allowedSign } = schema.capabilities;
  const signLabel = q => allowedSign.find(entry => entry.value === q.nonNegative).caption[locale];
  const caption = q => ru
    ? `Длина ${q.digits}, Точность ${q.fractionDigits}, Допустимый знак: ${signLabel(q)}`
    : `Precision ${q.digits}, Scale ${q.fractionDigits}, Allowed sign: ${signLabel(q)}`;
  const profile = wanted(result);
  if (result.kind === 'resource') {
    await prompt(label + ': ' + fieldCaptions.digits[locale]);
    await client.submitInput(String(digits));
    await prompt(label + ': ' + fieldCaptions.fractionDigits[locale]);
    await client.submitInput(String(scale));
    await prompt(label + ': ' + fieldCaptions.nonNegative[locale]);
    await picker.select(await labels(), signLabel(profile));
  } else if (numberQualifiers.length > 1) {
    await prompt(label);
    await until(async () => (await labels()).length === numberQualifiers.length, 'complete qualifier list');
    result.choices = await labels();
    assert.deepEqual(result.choices, numberQualifiers.map(caption));
    assert.equal(await picker.focused(), result.choices[0]);
    await shot('03-qualifiers');
    await picker.select(result.choices, caption(profile));
  }
  return { reviewType: fieldCaptions.type[locale] + ': ' + label + ' (' + caption(profile) + ')',
    typeLabel: label, compare: true, types: [{ kind: 'number', ...profile }],
    type: '<Type><v8:Type>xs:decimal</v8:Type><v8:NumberQualifiers><v8:Digits>' + digits + '</v8:Digits>'
      + '<v8:FractionDigits>' + scale + '</v8:FractionDigits><v8:AllowedSign>' + sign
      + '</v8:AllowedSign></v8:NumberQualifiers></Type>' };
}
