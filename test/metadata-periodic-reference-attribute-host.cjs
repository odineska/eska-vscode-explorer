const assert = require('node:assert/strict');
const { join } = require('node:path');
const { until } = require('./webview-host.cjs');
const { runPeriodic, checkPriorPrimitives } = require('./metadata-periodic-attribute-harness.cjs');
const { guard } = require('./metadata-periodic-scalar.cjs');

exports.run = () => runPeriodic({ inspect, choose, guard, useMenu: !!process.env.ESKA_PERIODIC_CHARACTERISTIC_FIXTURE });

const catalogs = ['catalog:Клиенты', 'catalog:Товары'];
const named = 'defined-type:ПроверочныйТип';
const reference = object => ({ kind: 'reference', object });
const string = { kind: 'string', length: 17, fixed: false };
const readable = label => label.replace(/[\u2068\u2069]/g, '');

function checkChart(ref) {
  assert.equal(ref.kind, 'ChartOfCharacteristicTypes');
  assert.equal(ref.object, 'chart-of-characteristic-types:' + ref.name);
  assert.equal(ref.key.name, 'ChartOfCharacteristicTypesRef.' + ref.name);
}

async function inspect({ app, project, controls, schema, result, mode, checks, client }) {
  if (result.ownerName === 'F_Recorder') {
    const charts = ['F_Characteristics', 'F_Other'];
    result.target = process.env.ESKA_CHART_TARGET ?? result.target;
    assert.ok(charts.includes(result.target));
    assert.deepEqual(schema.kinds, ['attribute']);
    assert.ok(schema.writable && !schema.capabilities.sameFamilyReferenceCombinations?.length);
    const [catalog, ...refs] = schema.references;
    assert.equal(catalog.object, 'catalog:Клиенты');
    assert.deepEqual(refs.map(ref => ref.name), mode === 'baseline' ? [] : charts);
    refs.forEach(checkChart);
    return;
  }
  const request = (method, args) => app.tree.request(project, 'metadata/' + method, args);
  async function rejected(s, types) {
    let failure;
    try {
      await request('previewCreate', { request: { owner: s.owner, snapshot: s.snapshot, kind: 'attribute',
        name: 'Нельзя', types, synonyms: [], comment: '' } });
    } catch (error) { failure = error; }
    assert.equal(failure?.domain, s.writable ? 'creation_invalid' : 'property_read_only',
      JSON.stringify({ owner: s.owner, types, failure }));
    return failure.domain;
  }

  if (result.ownerName === 'Legacy') {
    assert.notEqual(mode, 'baseline');
    assert.deepEqual(schema.references.map(item => item.object), [...catalogs, 'document:Заявка', 'enum:Состояние', named]);
    result.target = 'Товары';
    result.synonym = 'Выбор & проверка';
    return;
  }
  if (!checks.length) {
    for (const profile of controls) {
      const owner = 'information-register:' + profile.ownerName;
      const s = await request('creationSchema', { owner, kind: 'attribute' });
      const primitives = s.capabilities.primitiveTypes.map(item => item.default.kind);
      const references = s.references.map(item => item.object);
      const previous = ['NoFilter', 'MonthFilter', 'Named', 'SecondFilter'].includes(profile.ownerName);
      const hasDate = primitives.includes('date') && ['NoFilter', 'MonthFilter', 'Named'].includes(profile.ownerName);
      checkPriorPrimitives(s.capabilities, previous ? (hasDate ? ['string', 'date'] : ['string']) : [], hasDate);
      assert.deepEqual(references, profile.ownerName === 'Named' ? [named] : []);
      let namedPreview;
      if (profile.ownerName === 'Named') {
        const plan = await request('previewCreate', { request: { owner, snapshot: s.snapshot,
          kind: 'attribute', name: 'ПоТипу', types: [reference(named)], synonyms: [], comment: '' } });
        assert.deepEqual(plan.prepared.request.types, [reference(named)]);
        assert.ok(plan.changes[0].replacement.includes('<v8:TypeSet>cfg:DefinedType.ПроверочныйТип</v8:TypeSet>'));
        namedPreview = plan;
      }
      const rejection = await rejected(s, [reference(catalogs[0])]);
      checks.push({ ...profile, primitives, references, rejection, namedPreview });
    }
    // Check valid sibling families independently of the new Attribute picker.
    for (const kind of ['dimension', 'resource']) {
      const s = await request('creationSchema', { owner: schema.owner, kind });
      const references = s.references.map(item => item.object);
      assert.deepEqual(references, [...catalogs, kind === 'dimension' ? named : 'enum:Состояние']);
      checks.push({ owner: schema.owner, kind, references });
    }
  }

  const hasString = ['F_Probe01', 'F_Probe02', 'F_Probe03', 'F_Probe04'].includes(result.ownerName);
  const hasDate = result.primitives.includes('date') && ['F_Probe01', 'F_Probe04'].includes(result.ownerName);
  checkPriorPrimitives(schema.capabilities, hasString ? (hasDate ? ['string', 'date'] : ['string']) : [],
    mode !== 'baseline' && ['F_Probe01', 'F_Probe02', 'F_Probe04'].includes(result.ownerName));
  if (hasString) assert.deepEqual(schema.capabilities.allowedLength.map(item => item.value), [false]);
  assert.equal(schema.writable, mode !== 'baseline' || hasString);
  // Only F_Probe04 shares the recorder-position profile with F_Recorder.
  const chart = 'chart-of-characteristic-types:Свойства';
  const objects = schema.references.map(item => item.object).sort();
  const hasChart = result.ownerName === 'F_Probe04' && objects.includes(chart);
  assert.deepEqual(objects, mode === 'baseline' ? [] : hasChart ? [...catalogs, chart] : catalogs);
  assert.ok(!schema.capabilities.sameFamilyReferenceCombinations?.length);
  for (const item of schema.references) {
    if (item.object === chart) { checkChart(item); continue; }
    assert.equal(item.kind, 'Catalog');
    assert.equal(item.object, 'catalog:' + item.name);
    assert.equal(item.key.name, 'CatalogRef.' + item.name);
    assert.equal(readable(item.caption['ru-RU']), 'Справочник · ссылка: ' + item.name);
    assert.equal(readable(item.caption['en-US']), 'Catalog · reference: ' + item.name);
  }
  assert.deepEqual(schema.languages.map(item => item.code), ['ru']);
  result.target = Number(result.ownerName.slice(-1)) % 2 ? 'Клиенты' : 'Товары';
  result.synonym = 'Выбор & проверка ' + result.ownerName.slice(-2);
  const ref = reference('catalog:' + result.target);
  const invalid = { orphan: [reference('catalog:ВнеКорня')], document: [reference('document:Заявка')],
    enum: [reference('enum:Состояние')], chart: [reference(hasChart ? 'chart-of-characteristic-types:ВнеКорня' : chart)],
    named: [reference(named)], pair: catalogs.map(reference), mixed: [ref, string] };
  if (!hasString) invalid.string = [string];
  if (mode === 'baseline') invalid.catalog = [ref];
  result.rejected = {};
  for (const [key, types] of Object.entries(invalid)) result.rejected[key] = await rejected(schema, types);

  // Look for the actual visible owner, not a recycled offscreen row or a previous selection.
  const ownerRow = `[...document.querySelectorAll('.part.sidebar .monaco-list-row')].find(row => {
    const box = row.getBoundingClientRect(), view = row.closest('.monaco-list').getBoundingClientRect();
    return row.innerText.trim() === ${JSON.stringify(result.ownerName)} && box.top >= view.top && box.bottom <= view.bottom;
  })`;
  await until(() => client.evaluate('!!' + ownerRow), 'visible owner ' + result.ownerName);
  result.visibleOwner = await client.evaluate(ownerRow + '.innerText.trim()');
}

async function choose({ client, title, labels, prompt, shot, locale, ru, mode, name, result, fieldCaptions, schema, started }) {
  await prompt(fieldCaptions.name[locale]);
  result.nameMs = Math.round(performance.now() - started);
  if (!schema.writable) {
    // Old binary: regular creation has no typed choices. Never submit a fallback write.
    result.baselinePrompt = await title();
    await shot('02-baseline');
    await client.key('Escape', 'Escape', 27);
    return;
  }
  if (result.ownerName === 'F_Probe01') {
    const max = schema.capabilities.limits.nameUtf16Max;
    await client.submitInput('Я'.repeat(max + 1));
    await until(() => client.evaluate(`document.querySelector('.quick-input-message')?.innerText.includes('${max}')`),
      'overlong name refused');
    assert.equal(await title(), fieldCaptions.name[locale]);
    result.nameLimit = max;
    await shot('01-limit');
    await client.key('a', 'KeyA', 65, 2);
  }
  const start = performance.now();
  await client.submitInput(name);
  await prompt(fieldCaptions.type[locale]);
  await until(async () => (await labels()).length > 0, 'type choices');
  result.pickerMs = Math.round(performance.now() - start);
  result.options = await labels();
  if (result.ownerName === 'Legacy') {
    for (const ref of result.references) assert.ok(result.options.map(readable).includes(readable(ref)), ref);
  } else {
    const primitives = schema.capabilities.primitiveTypes.map(item => item.caption[locale]);
    assert.deepEqual(result.options.map(readable), [...primitives, ...result.references].map(readable));
  }
  assert.equal(await client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-checkbox')].some(x=>x.getClientRects().length)"), false);
  await shot('02-types');
  if (mode === 'baseline') {
    await client.key('Escape', 'Escape', 27);
    return;
  }
  const chart = result.ownerName === 'F_Recorder';
  const object = (chart ? 'chart-of-characteristic-types:' : 'catalog:') + result.target;
  const ref = schema.references.find(item => item.object === object);
  const caption = ref.caption[locale];
  await client.typeText(result.target);
  await until(async () => {
    const options = await labels();
    return options.length === 1 && readable(options[0]) === readable(caption);
  }, 'only selected reference');
  await shot(chart ? '03-chart' : '03-catalog');
  await client.key('Enter', 'Enter', 13);
  return { reviewType: fieldCaptions.type[locale] + ': ' + caption, synonym: result.synonym,
    compare: chart, types: [reference(ref.object)],
    referenceFile: join(chart ? 'ChartsOfCharacteristicTypes' : 'Catalogs', result.target + '.xml'),
    type: '<Type><v8:Type>cfg:' + (chart ? 'ChartOfCharacteristicTypesRef.' : 'CatalogRef.') + result.target + '</v8:Type></Type>' };
}
