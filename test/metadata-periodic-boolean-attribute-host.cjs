const assert = require('node:assert/strict');
const { runPeriodic, checkPriorPrimitives } = require('./metadata-periodic-attribute-harness.cjs');
const { inspectScalar, pickPrimitive, guard } = require('./metadata-periodic-scalar.cjs');

const boolean = { kind: 'boolean' };
exports.run = () => runPeriodic({ name: 'Подтверждено', inspect, choose, guard });

async function inspect(context) {
  const { result, mode, schema } = context;
  const { ownerName } = result;
  const fractions = {
    F_Bool01: ['date'], F_Bool02: ['dateTime'], F_Bool03: ['date'], F_Bool04: ['dateTime'],
    F_Bool05: [], F_Bool06: ['date', 'dateTime'],
  }[ownerName];
  const expected = ['string'];
  if (mode !== 'baseline') expected.push('boolean');
  if (fractions.length) expected.push('date');
  checkPriorPrimitives(schema.capabilities, expected, false);
  assert.deepEqual(schema.kinds, ['attribute']);
  await inspectScalar(context, { fractions, hasCatalog: ['F_Bool02', 'F_Bool05', 'F_Bool06'].includes(ownerName),
    probe: boolean, resourceTime: ownerName === 'F_Bool06' });
}

async function choose(context) {
  const label = context.ru ? 'Булево' : 'Boolean';
  if (!await pickPrimitive(context, label)) return;
  return { reviewType: context.fieldCaptions.type[context.locale] + ': ' + label,
    typeLabel: label, compare: true, types: [boolean], type: '<Type><v8:Type>xs:boolean</v8:Type></Type>' };
}
