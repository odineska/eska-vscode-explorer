const assert = require('node:assert/strict');
const { until } = require('./webview-host.cjs');
const { runPeriodic, checkPriorPrimitives } = require('./metadata-periodic-attribute-harness.cjs');
const { inspectScalar, pickPrimitive, guard } = require('./metadata-periodic-scalar.cjs');

const date = fractions => ({ kind: 'date', fractions });
const control = process.env.ESKA_DATE_CONTROL === '1';
const name = 'ДатаПроверки';
exports.run = () => runPeriodic({ name, inspect, choose, guard,
  delay: (mode, owner) => mode === 'cancel' && ['F_Date06', 'LegacyDate'].includes(owner) });

async function inspect(context) {
  const { schema: { capabilities: caps }, result, mode } = context;
  const { ownerName, fractions } = result;
  if (control) {
    assert.deepEqual(caps.dateFractions.map(option => option.value), ['date', 'time', 'dateTime']);
    assert.deepEqual(caps.primitiveTypes.find(type => type.default.kind === 'date').default, date('dateTime'));
    return;
  }
  const previous = ownerName === 'F_Date04' ? [] : ['string'];
  const hasCatalog = ['F_Date02', 'F_Date06', 'F_Date07'].includes(ownerName);
  const expected = mode === 'baseline' ? previous : [...previous, 'date'];
  checkPriorPrimitives(result.primitives, expected, mode !== 'baseline' && previous.length > 0);
  await inspectScalar(context, { fractions: mode === 'baseline' ? [] : fractions, hasCatalog,
    probe: date(fractions[0]), resourceTime: ownerName === 'F_Date06' });
}

async function choose(context) {
  const { labels, prompt, shot, locale, ru, result, fieldCaptions, schema } = context;
  const { primitiveTypes, dateFractions } = schema.capabilities;
  const dateLabel = ru ? 'Дата' : 'Date';
  const titleLabel = ru ? 'Состав даты' : 'Date fractions';
  const captions = ru ? { date: 'Дата', dateTime: 'Дата и время', time: 'Время' }
    : { date: 'Date', dateTime: 'Date and time', time: 'Time' };
  const selected = { Date: 'date', DateTime: 'dateTime', Time: 'time' }[result.fraction];
  const picker = await pickPrimitive(context, dateLabel, control);
  if (!picker) return;
  const { focused, select } = picker;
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
