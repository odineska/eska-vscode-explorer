import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { creationCapability, creationSchema, creationPlan, creationPreview } from '../out/metadata-creation-protocol.js';
import { MetadataCreation, typedCreationKind, creationRoute } from '../out/metadata-creation.js';
import { MetadataTree, parseNode } from '../out/tree.js';
import { Connection } from '../out/connection.js';
import { ExplorerError } from '../out/protocol.js';
import { revealHit } from '../out/search.js';
import { createTreeProject } from './fixture.mjs';
import { deferCleanup } from './cleanup.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const caption = (ru, en = ru) => ({ 'ru-RU': ru, 'en-US': en });
const option = value => ({ value, caption: caption(String(value)) });
const dateCaptions = { date: caption('Дата', 'Date'), time: caption('Время', 'Time'), dateTime: caption('Дата и время', 'Date and time') };
const datePart = value => ({ value, caption: dateCaptions[value] ?? caption(String(value)) });
const lengthMode = value => ({ value, caption: value ? caption('Фиксированная', 'Fixed') : caption('Переменная', 'Variable') });
const signMode = value => ({ value, caption: value ? caption('Неотрицательный', 'Nonnegative') : caption('Любой', 'Any') });
const primitiveCaptions = { string: caption('Строка', 'String'), number: caption('Число', 'Number'), date: caption('Дата', 'Date') };
const original = Buffer.from('\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<Properties><Name>😀 Тест</Name></Properties>\r\n');
const owner = 'opaque-owner';
function schema(bytes = original) {
  return { schemaVersion: 1, owner, snapshot: hash(bytes), writable: true, kinds: ['attribute', 'table-part'],
    kindOptions: ['attribute', 'table-part'].map(option),
    capabilities: { limits: { nameUtf16Max: 80, stringLengthMin: 0, stringLengthMax: 1024, stringFixedLengthMin: 1, stringFixedLengthMax: 100, numberDigitsMin: 0, numberDigitsMax: 38 },
      primitiveTypes: [{ key: { namespace: 'xs', name: 'boolean' }, default: { kind: 'boolean' }, caption: caption('Булево', 'Boolean') }],
      fieldCaptions: { type: caption('Тип', 'Type'), length: caption('Длина', 'Length'),
        fractions: caption('Состав даты', 'Date fractions'),
        digits: caption('Длина', 'Precision'), fractionDigits: caption('Точность', 'Scale'), nonNegative: caption('Допустимый знак', 'Allowed sign'),
        ...Object.fromEntries(['name', 'synonym', 'comment', 'fixed'].map(key => [key, caption(key)])) },
      dateFractions: ['date', 'time', 'dateTime'].map(datePart), allowedLength: [false, true].map(lengthMode), allowedSign: [false, true].map(signMode) },
    references: [{ object: 'opaque-reference', kind: 'Catalog', name: 'Товары', caption: caption('СправочникСсылка.Товары', 'CatalogRef.Товары') }],
    languages: [{ object: 'language-id', name: 'Русский', code: 'ru' }] };
}
function planFor(request, bytes = original) {
  const insertion = '<!-- ' + request.name + ' -->';
  const offset = bytes.length;
  return { schemaVersion: 1, valid: true, changed: true, objectId: 'opaque-new-object', source: { value: 'owner.xml', encoding: 'utf-8' }, snapshot: hash(bytes),
    prepared: { request, identity: { uuid: '55555555-5555-4555-8555-555555555555' }, expectedOutputSnapshot: hash(Buffer.concat([bytes, Buffer.from(insertion)])) },
    changes: [{ range: { start: offset, end: offset }, replacement: insertion }] };
}
const request = { owner, snapshot: hash(original), name: 'НовыйРеквизит', kind: 'attribute', types: [{ kind: 'boolean' }], synonyms: [], comment: '' };

for (const locale of ['ru-RU', 'en-US']) test(`creation schema negotiates optional capability and platform captions: ${locale}`, () => {
  assert.equal(creationCapability({ capabilities: {} }), false);
  assert.equal(creationCapability({ apiVersion: { major: 1, minor: 48 }, capabilities: { metadataCreation: { schemaVersion: 1, enabled: true, preparedPlans: true } } }), true);
  assert.equal(creationCapability({ apiVersion: { major: 1, minor: 48 }, capabilities: { metadataCreation: { schemaVersion: 1, enabled: false, preparedPlans: true } } }), false);
  assert.throws(() => creationCapability({ apiVersion: { major: 1, minor: 47 }, capabilities: { metadataCreation: { schemaVersion: 1, enabled: true, preparedPlans: true } } }), { code: 'protocolInvalid' });
  const parsed = creationSchema(schema(), owner);
  assert.equal(parsed.capabilities.primitiveTypes[0].caption[locale], locale === 'ru-RU' ? 'Булево' : 'Boolean');
  assert.equal(parsed.references[0].object, 'opaque-reference');
  assert.equal(parsed.capabilities.limits.numberDigitsMin, 0);
  for (const mutate of [value => { value.owner = 'other'; }, value => { value.capabilities.allowedLength = []; }, value => { value.capabilities.primitiveTypes[0].default.kind = 'xml'; }, value => { value.capabilities.fieldCaptions.name[locale] = null; }]) {
    const value = schema(); mutate(value); assert.throws(() => creationSchema(value, owner), { code: 'protocolInvalid' });
  }
});

test('preview renders backend byte replacements without disturbing BOM, CRLF or non-BMP characters', () => {
  const plan = creationPlan(planFor(request));
  const preview = creationPreview(original, plan);
  assert.equal(preview.before, original.toString().slice(1));
  assert.equal(preview.after, original.toString().slice(1) + '<!-- НовыйРеквизит -->');
  assert.throws(() => creationPreview(Buffer.from('edited'), plan), { code: 'sourceChanged' });
  assert.throws(() => creationPlan(planFor({ ...request, types: [{ kind: 'unknown' }] })), { code: 'protocolInvalid' });
  const badOutput = structuredClone(plan); badOutput.prepared.expectedOutputSnapshot = '0'.repeat(64);
  assert.throws(() => creationPreview(original, badOutput), { code: 'protocolInvalid' });
  for (const mutate of [value => { value.changes[0].range.end = -1; }, value => { value.changes.push({ range: { start: 0, end: 1 }, replacement: '' }); }, value => { value.prepared.request.snapshot = 'a'.repeat(64); }, value => { value.prepared.request.types = [{ kind: 'number', digits: Infinity }]; }]) {
    const value = planFor(request); value.prepared.request = structuredClone(request); mutate(value);
    assert.throws(() => creationPlan(value), { code: 'protocolInvalid' });
  }
  const beyond = planFor(request); beyond.changes[0].range.end++;
  assert.throws(() => creationPreview(original, creationPlan(beyond)), { code: 'protocolInvalid' });
});

test('node creation hints accept only backend-declared creation kinds on objects', () => {
  const node = { id: { kind: 'object', objectId: owner }, parent: null, label: { kind: 'name', text: 'Тест' }, state: 'unloaded', expandedByDefault: false, rootSection: false, creationKinds: ['attribute', 'table-part'] };
  assert.deepEqual(parseNode(node).creationKinds, ['attribute', 'table-part']);
  assert.throws(() => parseNode({ ...node, creationKinds: ['form'] }), { code: 'protocolInvalid' });
  assert.throws(() => parseNode({ ...node, id: { kind: 'module', owner, role: 'object' } }), { code: 'protocolInvalid' });
});

test('metadata/create never retries a stale generation, lost acknowledgement or superseded result', async () => {
  for (const failure of ['stale_generation', 'connectionLost', 'older-result']) {
    let calls = 0;
    const project = { info: { projectId: 'project', generation: '1', eventSequence: '1' } };
    const tree = Object.assign(Object.create(MetadataTree.prototype), { session: { sessionId: 'session' }, scopes: new Map(), async drainInputs() {},
      connection: { async request() {
        calls++; project.info.generation = '2'; project.info.eventSequence = '2';
        if (failure === 'stale_generation') throw new ExplorerError('requestFailed', failure);
        if (failure === 'connectionLost') throw new ExplorerError(failure);
        return { sessionId: 'session', projectId: 'project', generation: '1', eventSequence: '1', changed: true };
      } } });
    if (failure === 'older-result') assert.equal((await tree.request(project, 'metadata/create')).changed, true);
    else await assert.rejects(tree.request(project, 'metadata/create'));
    assert.equal(calls, 1, failure);
  }
});

async function fixture(t) {
  const root = await mkdtemp(join(process.env.ESKA_TEST_ROOT ?? resolve('../eska-playground'), 'explorer-creation-'));
  deferCleanup(t, () => rm(root, { recursive: true, force: true }));
  return root;
}
function harness(root, options = {}) {
  const calls = [], requests = [], messages = [], tabs = [], inputs = options.inputs ?? ['НовыйРеквизит', '', ''];
  const reviews = [], picks = [], pickPrompts = [], inputPrompts = [], writes = [];
  const itemOwner = options.registerSchema?.owner ?? (options.register ? "information-register:Codes" : owner);
  let groupPicks = 0;
  let specialPicks = 0;
  let current, provider, dirty = options.dirty === 'before', text = original.toString().slice(1);
  class Uri {
    constructor(scheme, path) { this.scheme = scheme; this.path = path; this.fsPath = path; }
    static from({ scheme, path }) { return new Uri(scheme, path); }
    static file(path) { return new Uri('file', path); }
    toString() { return this.scheme + ':' + this.path; }
  }
  class TabInputTextDiff { constructor(original, modified) { this.original = original; this.modified = modified; } }
  class CancellationTokenSource { token = { isCancellationRequested: false }; cancel() { this.token.isCancellationRequested = true; } dispose() {} }
  let working = false;
  const api = { Uri, TabInputTextDiff, CancellationTokenSource, ViewColumn: { Active: 1 },
    workspace: { isTrusted: true, registerTextDocumentContentProvider(_scheme, value) { provider = value; return { dispose() {} }; },
      async openTextDocument() { return { get isDirty() { return dirty; }, getText: () => text }; } },
    commands: { async executeCommand(command, before, after) {
      assert.equal(command, 'vscode.diff'); calls.push('diff');
      assert.equal(provider.provideTextDocumentContent(before), text);
      assert.ok(provider.provideTextDocumentContent(after).includes('НовыйРеквизит'));
      tabs.push({ input: new TabInputTextDiff(before, after) });
    } },
    window: { tabGroups: { all: [{ tabs }], async close(values) { for (const tab of values) tabs.splice(tabs.indexOf(tab), 1); return true; } },
      async withProgress({ location }, work) {
        assert.deepEqual(location, { viewId: 'eska.explorer.projects' });
        assert.equal(working, false);
        working = true;
        try { return await work(); } finally { working = false; }
      },
      async showQuickPick(items, settings) {
        assert.equal(working, false);
        calls.push('pick'); picks.push(items); pickPrompts.push(settings);
        if (options.register && options.compositeGroup) {
          if (!settings.canPickMany) return items.find(item => item.group);
          assert.equal(items.length,3);
          assert.ok(items.every(item => item.value.kind === 'reference'));
          if (options.cancel === 'group') return undefined;
          if (groupPicks++ === 0) return [items[0]];
          assert.equal(items[0].picked,true);
          return items.slice(0,2);
        }
        if (options.referenceDescriptions && settings.canPickMany) {
          const direct = items.find(item => item.value?.object === 'opaque-reference');
          const fallback = items.find(item => item.value?.object === 'fallback-reference');
          assert.equal(direct.description, undefined);
          assert.equal(fallback.description, 'ДругиеТовары');
        }
        if (options.cancel === 'input' || (settings.canPickMany && options.cancel === 'type')) return;
        if (settings.canPickMany && options.singleOnly) {
          const item = items.find(choice => choice.singleOnly);
          assert.ok(item);
          if (specialPicks++ === 0) return [item, items.find(choice => choice.value.kind === 'reference')];
          return [item];
        }
        if (options.referenceObject)
          return items.find(item => item.value?.object === options.referenceObject);
        if (settings.canPickMany) return options.composite ? items : [items[0]];
        if (items.every(item => item.value && typeof item.value === 'object' && 'digits' in item.value && !('kind' in item.value)))
          return options.cancel === 'number' ? undefined : items[options.numberProfileIndex ?? 0];
        if (typeof options.nonNegative === 'boolean' && items.some(item => item.value === options.nonNegative))
          return items.find(item => item.value === options.nonNegative);
        if (options.fractions && items.some(item => item.value === options.fractions))
          return items.find(item => item.value === options.fractions);
        return options.kind === 'table-part' ? items.find(item => item.value === 'table-part') : items[0];
      },
      async showInputBox(settings) { calls.push('input'); inputPrompts.push(settings); return inputs.shift(); },
      createWebviewPanel() {
        let dispose, receive;
        return { onDidDispose(listener) { dispose = listener; return { dispose() {} }; }, dispose() { dispose?.(); },
          webview: {
            onDidReceiveMessage(listener) {
              receive = listener;
              queueMicrotask(() => receive({ type: 'ready' }));
              return { dispose() {} };
            },
            async postMessage(value) {
              assert.equal(working, false);
              reviews.push(value.detail);
              assert.match(value.detail, /Товары/);
              assert.equal(calls.includes('diff'), false, 'XML is not shown on entry');
              if (options.xml) receive({ type: 'source' });
              if (options.dirty === 'review') dirty = true;
              if (options.changed) await writeFile(join(root, 'owner.xml'), 'changed');
              if (options.stale) { current = undefined; creation.stale(); }
              if (options.closed) dispose();
              else receive({ type: options.cancel === 'review' ? 'cancel' : 'accept' });
            },
          } };
      },
      async showWarningMessage(value) { messages.push(value); },
      async showInformationMessage(value) { assert.equal(working, false); messages.push(value); },
      async showErrorMessage(value) { messages.push(value); calls.push('error'); } } };
  const project = { info: { sourcePath: { value: root, encoding: 'utf-8' } } };
  const entry = { project, node: { id: { kind: 'object', objectId: itemOwner }, label: { kind: 'name', text: 'Товары' } } };
  const tree = { async request(_project, method, params) {
    assert.equal(working, true);
    calls.push(method);
    if (method === 'metadata/creationSchema') {
      if (options.registerSchema) return { ...options.registerSchema, snapshot: hash(await readFile(join(root, 'owner.xml'))) };
      const value = schema();
      if (options.dateFractions) value.capabilities.dateFractions = options.dateFractions.map(datePart);
      if (options.allowedLength) value.capabilities.allowedLength = options.allowedLength.map(lengthMode);
      if (options.allowedSign) value.capabilities.allowedSign = options.allowedSign.map(signMode);
      if (options.numberQualifiers) {
        value.capabilities.numberQualifiers = structuredClone(options.numberQualifiers);
        value.capabilities.limits.numberDigitsMin = Math.min(...options.numberQualifiers.map(profile => profile.digits));
        value.capabilities.limits.numberDigitsMax = Math.max(...options.numberQualifiers.map(profile => profile.digits));
      }
      if (options.register) {
        value.owner = itemOwner; value.kinds = [options.kind ?? 'dimension']; value.kindOptions = value.kinds.map(option);
        value.capabilities.sameFamilyReferenceCombinations=[{kind:'Catalog',minMembers:2,maxMembers:4,caption:caption('Справочник')}];
        value.references=[...value.references,{object:'catalog:A',kind:'Catalog',name:'A',caption:caption('Справочник A')},{object:'catalog:B',kind:'Catalog',name:'B',caption:caption('Справочник B')},{object:'document:C',kind:'Document',name:'C',caption:caption('Документ C')}];
      }
      if (options.duplicateCaptions) value.references.push({ ...value.references[0], object: 'other-reference' });
      if (options.referenceDescriptions) value.references.push({ ...value.references[0], object: 'fallback-reference', name: 'ДругиеТовары', caption: caption('Другой синоним') });
      if (options.primitiveTypes) value.capabilities.primitiveTypes = options.primitiveTypes.map(type => ({
        default: type, caption: primitiveCaptions[type.kind] ?? caption(type.kind), key: {},
      }));
      if (options.singleOnly) value.capabilities.primitiveTypes.push({ ...options.singleOnly, singleOnly: true });
      return value;
    }
    if (method === 'metadata/previewCreate') {
      requests.push(params.request);
      return planFor(params.request, options.registerSchema ? await readFile(join(root, 'owner.xml')) : original);
    }
    assert.equal(method, 'metadata/create');
    writes.push(params);
    if (options.uncertain) throw new ExplorerError('connectionLost');
    if (options.registerSchema) {
      const file = join(root, 'owner.xml');
      const bytes = await readFile(file);
      const [edit] = planFor(params.prepared.request, bytes).changes;
      await writeFile(file, Buffer.concat([bytes, Buffer.from(edit.replacement)]));
    }
    return { changed: true, objectId: 'opaque-new-object', uuid: params.prepared.identity.uuid, snapshot: params.prepared.expectedOutputSnapshot };
  } };
  current = tree;
  const creation = new MetadataCreation(api, () => options.readOnly === true);
  return { creation, calls, requests, reviews, messages, tabs, picks, pickPrompts, inputPrompts, writes, run: () => creation.run(tree, entry, () => current, options.locale ?? 'ru-RU') };
}

function reviewType(value) {
  assert.equal(value.reviews.length, 1);
  return value.reviews[0].split('\n').find(line => /^(Тип|Type):/.test(line));
}

const numberType = ({ digits, fractionDigits, nonNegative }) => ({ kind: 'number', digits, fractionDigits, nonNegative });
const monthNumbers = [{ digits: 5, fractionDigits: 2, nonNegative: true }];
const positionNumbers = [{ digits: 15, fractionDigits: 2, nonNegative: false }, { digits: 10, fractionDigits: 4, nonNegative: true }];
const syntheticNumbers = [
  { digits: 23, fractionDigits: 8, nonNegative: true, backendNote: 'opaque future field' },
  { digits: 7, fractionDigits: 0, nonNegative: false },
];
const numberProfileCaptions = new Map([
  [monthNumbers, [caption('Длина 5, Точность 2, Допустимый знак: Неотрицательный', 'Precision 5, Scale 2, Allowed sign: Nonnegative')]],
  [positionNumbers, [
    caption('Длина 15, Точность 2, Допустимый знак: Любой', 'Precision 15, Scale 2, Allowed sign: Any'),
    caption('Длина 10, Точность 4, Допустимый знак: Неотрицательный', 'Precision 10, Scale 4, Allowed sign: Nonnegative'),
  ]],
  [syntheticNumbers, [
    caption('Длина 23, Точность 8, Допустимый знак: Неотрицательный', 'Precision 23, Scale 8, Allowed sign: Nonnegative'),
    caption('Длина 7, Точность 0, Допустимый знак: Любой', 'Precision 7, Scale 0, Allowed sign: Any'),
  ]],
]);
function numberSchema(profiles) {
  const value = schema();
  value.capabilities.primitiveTypes = [{ key: {}, default: numberType(profiles[0]), caption: primitiveCaptions.number }];
  value.capabilities.numberQualifiers = structuredClone(profiles);
  value.capabilities.allowedSign = [false, true].filter(sign => profiles.some(profile => profile.nonNegative === sign)).map(signMode);
  value.capabilities.limits.numberDigitsMin = Math.min(...profiles.map(profile => profile.digits));
  value.capabilities.limits.numberDigitsMax = Math.max(...profiles.map(profile => profile.digits));
  return value;
}

test('exact number profiles are optional and preserve backend order and additional wire fields', () => {
  assert.equal(creationSchema(schema(), owner).capabilities.numberQualifiers, undefined);
  const legacy = schema();
  legacy.capabilities.primitiveTypes = [{ key: {}, default: numberType(monthNumbers[0]), caption: primitiveCaptions.number }];
  assert.equal(creationSchema(legacy, owner).capabilities.numberQualifiers, undefined);
  for (const profiles of [monthNumbers, positionNumbers, syntheticNumbers]) {
    const parsed = creationSchema(numberSchema(profiles), owner);
    assert.deepEqual(parsed.capabilities.numberQualifiers, profiles);
    assert.deepEqual(parsed.capabilities.primitiveTypes[0].default, numberType(profiles[0]));
  }
});

for (const [name, mutate] of [
  ['empty list', value => { value.capabilities.numberQualifiers = []; }],
  ['null list', value => { value.capabilities.numberQualifiers = null; }],
  ['non-array list', value => { value.capabilities.numberQualifiers = {}; }],
  ['null profile', value => { value.capabilities.numberQualifiers[1] = null; }],
  ['missing precision', value => { delete value.capabilities.numberQualifiers[1].digits; }],
  ['missing scale', value => { delete value.capabilities.numberQualifiers[1].fractionDigits; }],
  ['missing sign', value => { delete value.capabilities.numberQualifiers[1].nonNegative; }],
  ['negative precision', value => { value.capabilities.numberQualifiers[1].digits = -1; }],
  ['non-integer scale', value => { value.capabilities.numberQualifiers[1].fractionDigits = 0.5; }],
  ['non-finite precision', value => { value.capabilities.numberQualifiers[1].digits = Infinity; }],
  ['NaN scale', value => { value.capabilities.numberQualifiers[1].fractionDigits = NaN; }],
  ['unsafe precision', value => { value.capabilities.numberQualifiers[1].digits = Number.MAX_SAFE_INTEGER + 1; }],
  ['string sign', value => { value.capabilities.numberQualifiers[1].nonNegative = 'false'; }],
  ['duplicate triple', value => { value.capabilities.numberQualifiers.push({ ...value.capabilities.numberQualifiers[0], backendNote: 'same triple' }); }],
  ['no numeric primitive', value => { value.capabilities.primitiveTypes = schema().capabilities.primitiveTypes; }],
  ['default is the second profile', value => { value.capabilities.primitiveTypes[0].default = numberType(positionNumbers[1]); }],
  ['default is outside the profiles', value => { value.capabilities.primitiveTypes[0].default = { kind: 'number', digits: 15, fractionDigits: 2, nonNegative: true }; }],
  ['missing advertised sign option', value => { value.capabilities.allowedSign = [signMode(false)]; }],
  ['missing advertised sign caption', value => { value.capabilities.allowedSign[1].caption['en-US'] = ''; }],
]) test(`exact number schema rejects ${name}`, () => {
  const value = numberSchema(positionNumbers);
  mutate(value);
  assert.throws(() => creationSchema(value, owner), { code: 'protocolInvalid' });
});

for (const locale of ['ru-RU', 'en-US']) for (const [name, profiles, selected] of [
  ['single profile', monthNumbers, 0], ['default profile', positionNumbers, 0], ['second profile', positionNumbers, 1],
  ['synthetic default', syntheticNumbers, 0], ['synthetic second', syntheticNumbers, 1],
]) test(`exact number wizard chooses only a complete backend profile: ${locale}/${name}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { register: true, kind: 'attribute', locale, numberQualifiers: profiles, numberProfileIndex: selected,
    allowedSign: [false, true].filter(sign => profiles.some(profile => profile.nonNegative === sign)), primitiveTypes: [numberType(profiles[0])] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.requests[0].types, [numberType(profiles[selected])]);
  assert.deepEqual(Object.keys(value.requests[0].types[0]).sort(), ['digits', 'fractionDigits', 'kind', 'nonNegative']);
  assert.deepEqual(value.writes[0].prepared.request, value.requests[0]);
  const profilePicks = value.picks.filter(items => items.some(item => item.value && typeof item.value === 'object' && !('kind' in item.value)));
  const labels = numberProfileCaptions.get(profiles).map(value => value[locale]);
  if (profiles.length === 1) assert.deepEqual(profilePicks, []);
  else assert.deepEqual(profilePicks, [profiles.map((profile, index) => ({ label: labels[index], value: profile }))]);
  assert.equal(value.calls.filter(call => call === 'pick').length, profiles.length === 1 ? 1 : 2);
  assert.equal(value.inputPrompts.length, 3, 'exact profiles do not ask for precision, scale or sign separately');
  assert.equal(reviewType(value), locale === 'ru-RU' ? `Тип: Число (${labels[selected]})` : `Type: Number (${labels[selected]})`);
  assert.equal(value.calls.filter(call => call === 'metadata/create').length, 1);
});

for (const locale of ['ru-RU', 'en-US']) for (const cancel of ['number', 'review'])
  test(`cancelled exact number ${cancel} never creates metadata: ${locale}`, async t => {
    const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
    const value = harness(root, { register: true, kind: 'attribute', locale, cancel, numberQualifiers: positionNumbers, numberProfileIndex: 1,
      primitiveTypes: [numberType(positionNumbers[0])] });
    deferCleanup(t, () => value.creation.dispose());
    assert.equal(await value.run(), undefined);
    assert.equal(value.requests.length, cancel === 'review' ? 1 : 0);
    assert.equal(value.reviews.length, cancel === 'review' ? 1 : 0);
    assert.equal(value.calls.includes('metadata/create'), false);
    assert.deepEqual(await readFile(join(root, 'owner.xml')), original);
  });

for (const locale of ['ru-RU', 'en-US']) test(`legacy number wizard still collects precision, scale and sign separately: ${locale}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { register: true, kind: 'attribute', locale, nonNegative: false,
    primitiveTypes: [{ kind: 'number', digits: 15, fractionDigits: 2, nonNegative: true }], inputs: ['НовыйРеквизит', '17', '0', '', ''] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.requests[0].types, [{ kind: 'number', digits: 17, fractionDigits: 0, nonNegative: false }]);
  assert.deepEqual(value.inputPrompts.slice(1, 3).map(prompt => ({ title: prompt.title, value: prompt.value })), locale === 'ru-RU'
    ? [{ title: 'Число: Длина', value: '15' }, { title: 'Число: Точность', value: '2' }]
    : [{ title: 'Number: Precision', value: '15' }, { title: 'Number: Scale', value: '2' }]);
  assert.equal(value.inputPrompts.length, 5);
  assert.deepEqual(value.picks[1], locale === 'ru-RU'
    ? [{ label: 'Неотрицательный', value: true, picked: true }, { label: 'Любой', value: false, picked: false }]
    : [{ label: 'Nonnegative', value: true, picked: true }, { label: 'Any', value: false, picked: false }]);
  assert.equal(value.pickPrompts[1].title, locale === 'ru-RU' ? 'Число: Допустимый знак' : 'Number: Allowed sign');
  assert.equal(value.calls.filter(call => call === 'pick').length, 2);
  assert.equal(reviewType(value), locale === 'ru-RU'
    ? 'Тип: Число (Длина 17, Точность 0, Допустимый знак: Любой)'
    : 'Type: Number (Precision 17, Scale 0, Allowed sign: Any)');
});

for (const scenario of [
  { name: 'cancel initial input', cancel: 'input' }, { name: 'cancel review', cancel: 'review' },
  { name: 'Escape at type selection', cancel: 'type' },
  { name: 'unsaved owner before preview', dirty: 'before' }, { name: 'unsaved owner during review', dirty: 'review' },
  { name: 'changed owner on disk', changed: true }, { name: 'read-only owner', readOnly: true },
  { name: 'replaced backend', stale: true }, { name: 'closed review tab', closed: true },
]) test(`creation preserves source and never writes after ${scenario.name}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, scenario); deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), undefined);
  assert.equal(value.calls.filter(call => call === 'metadata/create').length, 0);
  if (scenario.cancel === 'type') assert.deepEqual(value.calls, ['metadata/creationSchema','pick','input','pick']);
  assert.equal(value.tabs.length, 0);
  if (!scenario.changed) assert.deepEqual(await readFile(join(root, 'owner.xml')), original);
  if (scenario.dirty) assert.ok(value.messages.some(text => /несохран|unsaved/i.test(text)));
});

for (const locale of ['ru-RU', 'en-US']) test(`native wizard applies exactly the reviewed prepared input: ${locale}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { locale, xml: locale === 'ru-RU' }); deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.equal(reviewType(value), locale === 'ru-RU' ? 'Тип: Булево' : 'Type: Boolean');
  assert.equal(value.calls.filter(call => call === 'metadata/create').length, 1);
  assert.equal(value.calls.includes('diff'), locale === 'ru-RU');
  if (locale === 'ru-RU') assert.ok(value.calls.indexOf('diff') < value.calls.indexOf('metadata/create'));
  assert.equal(value.tabs.length, 0);
  assert.ok(value.messages.some(text => locale === 'ru-RU' ? text.includes('Создан объект') : text.includes('Created')));
});

test('a lost creation acknowledgement explains uncertainty and never resends', async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { uncertain: true }); deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), undefined);
  assert.equal(value.calls.filter(call => call === 'metadata/create').length, 1);
  assert.ok(value.messages.some(text => text.includes('Результат создания не подтверждён')));
});


for (const locale of ['ru-RU', 'en-US']) test(`wizard reviews each composite string and number with its own qualifiers: ${locale}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const types = [{ kind: 'string', length: 10, fixed: true }, { kind: 'number', digits: 15, fractionDigits: 2, nonNegative: true },
    { kind: 'string', length: 12, fixed: false }, { kind: 'number', digits: 8, fractionDigits: 0, nonNegative: false }, { kind: 'date', fractions: 'dateTime' }];
  const value = harness(root, { locale, primitiveTypes: types, composite: true, inputs: ['НовыйРеквизит', '25', '20', '4', '0', '12', '0', 'Представление', 'Комментарий'] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.equal(reviewType(value), locale === 'ru-RU'
    ? 'Тип: Строка (Фиксированная, Длина 25), Число (Длина 20, Точность 4, Допустимый знак: Неотрицательный), Строка (Переменная, Длина 0), Число (Длина 12, Точность 0, Допустимый знак: Любой), Дата (Состав даты: Дата и время), СправочникСсылка.Товары'
    : 'Type: String (Fixed, Length 25), Number (Precision 20, Scale 4, Allowed sign: Nonnegative), String (Variable, Length 0), Number (Precision 12, Scale 0, Allowed sign: Any), Date (Date fractions: Date and time), CatalogRef.Товары');
  assert.deepEqual(value.requests[0].types, [{ kind: 'string', length: 25, fixed: true }, { kind: 'number', digits: 20, fractionDigits: 4, nonNegative: true },
    { kind: 'string', length: 0, fixed: false }, { kind: 'number', digits: 12, fractionDigits: 0, nonNegative: false },
    { kind: 'date', fractions: 'dateTime' }, { kind: 'reference', object: 'opaque-reference' }]);
  assert.deepEqual(value.requests[0].synonyms, [{ language: 'ru', content: 'Представление' }]);
  assert.equal(value.requests[0].comment, 'Комментарий');
});

test('tabular section wizard does not collect an attribute type', async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { kind: 'table-part' }); deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.equal(value.calls.filter(call => call === 'pick').length, 1);
  assert.deepEqual(value.requests[0].types, []);
  assert.equal(reviewType(value), undefined);
  assert.equal(value.requests[0].kind, 'table-part');
});

const executable = process.env.ESKA_TEST_BINARY;
for (const locale of ['ru-RU', 'en-US']) test(`real Rust backend: preview, create, reveal and stale replay rejection: ${locale}`, { skip: !executable }, async t => {
  const root = await fixture(t), source = await createTreeProject(root);
  await mkdir(join(source.source, 'Ext'), { recursive: true });
  await writeFile(join(source.source, 'Ext', 'ParentConfigurations.bin'), '{6,0,0,0,0,0}');
  const connection = new Connection('test', () => {}, () => {});
  deferCleanup(t, () => connection.dispose());
  await connection.connect({ executable, path: root, locale, name: 'creation' });
  const state = connection.state;
  assert.equal(state.kind, 'ready', JSON.stringify(state)); assert.equal(state.metadataCreation, true);
  const tree = new MetadataTree(connection, state.session, () => {}, () => {});
  deferCleanup(t, () => tree.dispose());
  const project = tree.projects[0], rootNode = await tree.root(project);
  const catalogGroup = (await tree.children(rootNode)).find(value => value.node.id.collection?.metadataKind === 'catalog');
  assert.ok(catalogGroup);
  const catalog = (await tree.children(catalogGroup)).find(value => value.node.label.text === 'Товары');
  assert.deepEqual(catalog.node.creationKinds, ['attribute', 'table-part']);
  const catalogId = catalog.node.id.objectId;
  const wire = creationSchema(await tree.request(project, 'metadata/creationSchema', { owner: catalogId }), catalogId);
  assert.equal(wire.writable, true);
  assert.ok(wire.capabilities.fieldCaptions.name[locale]);
  const input = { owner: catalogId, snapshot: wire.snapshot, kind: 'attribute', name: 'СозданЧерезExplorer', synonyms: [], comment: '', types: [{ kind: 'string', length: 64, fixed: false }] };
  const plan = creationPlan(await tree.request(project, 'metadata/previewCreate', { request: input }));
  const before = await readFile(source.descriptor);
  const preview = creationPreview(before, plan);
  assert.deepEqual(await readFile(source.descriptor), before);
  assert.ok(preview.after.includes('СозданЧерезExplorer'));
  const result = await tree.request(project, 'metadata/create', { prepared: plan.prepared });
  assert.equal(result.snapshot, plan.prepared.expectedOutputSnapshot);
  assert.equal((await readFile(source.descriptor, 'utf8')).replace(/^\uFEFF/, ''), preview.after);
  const created = await revealHit(tree, project, { objectId: result.objectId, node: { kind: 'object', objectId: result.objectId } });
  assert.equal(created.node.label.text, 'СозданЧерезExplorer');
  await assert.rejects(tree.request(project, 'metadata/create', { prepared: plan.prepared }), error => ['property_conflict', 'creation_collision'].includes(error.domain));
  assert.equal((await readFile(source.descriptor, 'utf8')).match(/<Name>СозданЧерезExplorer<\/Name>/g).length, 1);
});

test('reference descriptions do not repeat names already in captions', async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { composite: true, referenceDescriptions: true });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
});

test('matching reference captions preserve both opaque identities', async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { composite: true, duplicateCaptions: true });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.requests[0].types.filter(type => type.kind === 'reference'), [
    { kind: 'reference', object: 'opaque-reference' }, { kind: 'reference', object: 'other-reference' },
  ]);
});

for (const owner of ['catalog:Customers', 'document:Order', 'catalog:Customers/tabular-section:Rows', 'document:Order/tabular-section:Rows']) {
  test(`typed creation routes ${owner} without defined-type flags`, () => {
    const hello = {apiVersion:{major:1,minor:48}, capabilities:{metadataCreation:{schemaVersion:1,enabled:true,preparedPlans:true}}};
    const state = {metadataCreation:creationCapability(hello)};
    const location = { kind: 'collection', owner, metadataKind: 'attribute' };
    assert.equal(typedCreationKind(state, location), 'attribute');
    assert.equal(typedCreationKind({metadataCreation:creationCapability({capabilities:{}})}, location), undefined);
    assert.equal(typedCreationKind({metadataCreation:false, definedResourceCreation:true}, location), undefined);
    if (owner.includes('/')) assert.equal(typedCreationKind(state, { kind: 'direct', owner }), 'attribute');
  });
}
test('resource creation retains its explicit capability requirement', () => {
  const location = { kind: 'collection', owner: 'information-register:Balances', metadataKind: 'resource' };
  assert.equal(typedCreationKind({metadataCreation:true}, location), undefined);
  assert.equal(typedCreationKind({metadataCreation:true, definedResourceCreation:true}, location), 'resource');
});

test('named dimension routing requires the opt-in capability and an information-register collection', () => {
  const location = {kind:'collection',metadataKind:'dimension',owner:'information-register:Codes'};
  assert.equal(typedCreationKind({metadataCreation:true}, location), undefined);
  assert.equal(typedCreationKind({metadataCreation:true,definedDimensionCreation:true}, location), 'dimension');
  assert.equal(typedCreationKind({metadataCreation:true,definedDimensionCreation:true}, {...location,owner:'accumulation-register:Codes'}), undefined);
  assert.equal(typedCreationKind({metadataCreation:false,definedDimensionCreation:true}, location), undefined);
});

test('register attribute typed route requires negotiated capability and exact owner', () => {
  const location = { kind: 'collection', metadataKind: 'attribute', owner: 'information-register:Prices' };
  assert.equal(typedCreationKind({ metadataCreation: true }, location), undefined);
  assert.equal(typedCreationKind({ metadataCreation: true, definedRegisterAttributeCreation: true }, location), 'attribute');
  assert.equal(typedCreationKind({ metadataCreation: true, definedRegisterAttributeCreation: true }, { ...location, owner: 'information-register:Prices/attribute:Other' }), undefined);
});

test('register resource routes directly when the backend offers primitive types, even without named types', () => {
  const sample = schema();
  const resource = { ...sample, owner: 'information-register:Codes', kinds: ['resource'], references: [] };
  assert.equal(creationRoute(resource, 'resource'), 'typed');
  const onlyNamed = { ...resource, capabilities: { ...resource.capabilities, primitiveTypes: [] } };
  assert.equal(creationRoute(onlyNamed, 'resource'), 'regular');
  const named = { ...onlyNamed, references: [{ kind: 'DefinedType' }] };
  assert.equal(creationRoute(named, 'resource'), 'choose');
  assert.equal(creationRoute({ ...resource, references: named.references }, 'resource'), 'typed');
  assert.equal(creationRoute({ ...resource, writable: false }, 'resource'), 'regular');
  assert.equal(creationRoute(resource, 'dimension'), 'regular');
});

test('dimension with only verified direct references enters the same single-type wizard', () => {
  const sample = schema();
  const dimension = { ...sample, owner: 'information-register:Codes', kinds: ['dimension'],
    capabilities: { ...sample.capabilities, primitiveTypes: [] }, references: [{kind:'Catalog'}] };
  assert.equal(creationRoute(dimension, 'dimension'), 'typed');
  assert.equal(creationRoute({ ...dimension, references: [{kind:'DefinedType'}] }, 'dimension'), 'choose');
  assert.equal(creationRoute({ ...dimension, references: [{kind:'Catalog'}, {kind:'DefinedType'}] }, 'dimension'), 'typed');
});

// These are backend wire fixtures: XML serialization and register periodicity validation
// belong to backend coverage, while this regression guards the existing Explorer wizard.
for (const locale of ['ru-RU', 'en-US']) {
  for (const scenario of [
    { register: 'F_Month', reference: { object: 'document:Заявка', kind: 'Document', name: 'Заявка',
      caption: caption('Документ · ссылка: Заявка', 'Document · reference: Заявка') }, names: ['ДокументОснование'], primitives: [] },
    { register: 'F_Second', reference: { object: 'defined-type:УчастникЭДО', kind: 'DefinedType', name: 'УчастникЭДО',
      caption: caption('Определяемый тип: УчастникЭДО', 'Defined Type: УчастникЭДО') }, names: ['Отправитель', 'Получатель'],
      primitives: [{ kind: 'string', length: 0, fixed: false }, { kind: 'number', digits: 10, fractionDigits: 0, nonNegative: false },
        { kind: 'boolean' }, { kind: 'date', fractions: 'dateTime' }] },
  ]) test(`register document and defined-type attribute regression: ${scenario.register} ${locale}`, async t => {
    const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
    const registerOwner = `information-register:${scenario.register}`;
    const wire = schema();
    Object.assign(wire, { owner: registerOwner, kinds: ['attribute'], kindOptions: [option('attribute')], references: [scenario.reference] });
    const captions = { ...primitiveCaptions, boolean: caption('Булево', 'Boolean') };
    wire.capabilities.primitiveTypes = scenario.primitives.map(type => ({ key: {}, default: type, caption: captions[type.kind] }));
    const parsed = creationSchema(wire, registerOwner);
    assert.equal(creationRoute(parsed, 'attribute'), 'typed');
    assert.equal(typedCreationKind({ metadataCreation: true, definedRegisterAttributeCreation: true },
      { kind: 'collection', metadataKind: 'attribute', owner: registerOwner }), 'attribute');
    const value = harness(root, { registerSchema: parsed, locale, referenceObject: scenario.reference.object,
      inputs: scenario.names.flatMap(name => [name, '', '']) });
    deferCleanup(t, () => value.creation.dispose());
    for (const [index, name] of scenario.names.entries()) {
      assert.equal(await value.run(), 'opaque-new-object');
      const snapshot = index ? value.writes[index - 1].prepared.expectedOutputSnapshot : hash(original);
      assert.deepEqual(value.requests[index], { owner: registerOwner, snapshot, kind: 'attribute',
        name, types: [{ kind: 'reference', object: scenario.reference.object }], synonyms: [], comment: '' });
      assert.deepEqual(value.writes[index].prepared.request, value.requests[index]);
      assert.equal(hash(await readFile(join(root, 'owner.xml'))), value.writes[index].prepared.expectedOutputSnapshot);
      assert.deepEqual(value.picks[index].map(item => item.label), [
        ...wire.capabilities.primitiveTypes.map(item => item.caption[locale]), scenario.reference.caption[locale],
      ]);
      assert.equal(value.pickPrompts[index].canPickMany, false);
      assert.equal(value.pickPrompts[index].title, locale === 'ru-RU' ? 'Тип' : 'Type');
      assert.ok(value.reviews[index].includes(scenario.reference.caption[locale]));
      assert.equal(value.calls.includes('error'), false);
    }
    assert.equal(value.calls.filter(call => call === 'metadata/creationSchema').length, scenario.names.length);
    assert.equal(value.calls.filter(call => call === 'metadata/create').length, scenario.names.length);
  });
}

test('dimension with backend scalar types uses the same direct typed route', () => {
  const sample = schema();
  const dimension = { ...sample, owner: 'information-register:Codes', kinds: ['dimension'],
    capabilities: { ...sample.capabilities, primitiveTypes: [{default:{kind:'boolean'}}] }, references: [] };
  assert.equal(creationRoute(dimension, 'dimension'), 'typed');
});

test('server-advertised composite group filters references, retries invalid count and previews exact types', async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,compositeGroup:true}); deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),'opaque-new-object');
  assert.deepEqual(value.requests[0].types,[{kind:'reference',object:'opaque-reference'},{kind:'reference',object:'catalog:A'}]);
  assert.equal(value.calls.filter(call=>call==='metadata/create').length,1);
  assert.ok(value.messages.some(text=>/2.*4/.test(text)));
});
test('Escape from composite member selection never previews or writes', async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,compositeGroup:true,cancel:'group'}); deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),undefined);
  assert.equal(value.requests.length,0);
  assert.equal(value.calls.includes('metadata/create'),false);
});
test('composite reference capability is optional and rejects invalid shapes', () => {
  const value=schema();
  assert.equal(creationSchema(value,owner).capabilities.sameFamilyReferenceCombinations,undefined);
  const valid={kind:'Catalog',minMembers:2,maxMembers:4,caption:caption('Catalog')};
  value.capabilities.sameFamilyReferenceCombinations=[valid];
  assert.equal(creationSchema(value,owner).capabilities.sameFamilyReferenceCombinations[0].maxMembers,4);
  for(const invalid of [[{...valid,minMembers:1}],[{...valid,maxMembers:65}],[valid,valid]]) {
    value.capabilities.sameFamilyReferenceCombinations=invalid;
    assert.throws(()=>creationSchema(value,owner),{code:'protocolInvalid'});
  }
});

test('native core scalar types are accepted in advertised choices and preview plans', () => {
  for (const [kind, name] of [['uuid', 'UUID'], ['valueStorage', 'ValueStorage']]) {
    const value = schema();
    value.capabilities.primitiveTypes.push({ key: { namespace: 'http://v8.1c.ru/8.1/data/core', name }, default: { kind }, caption: caption(name) });
    assert.equal(creationSchema(value, owner).capabilities.primitiveTypes.at(-1).default.kind, kind);
    const plan = planFor({ ...request, types: [{ kind }] });
    assert.equal(creationPlan(plan).prepared.request.types[0].kind, kind);
  }
});


for (const [kind, locale, fixed, length, expected] of [
  ['attribute', 'ru-RU', false, 0, 'Тип: Строка (Переменная, Длина 0)'],
  ['dimension', 'en-US', true, 17, 'Type: String (Fixed, Length 17)'],
  ['resource', 'en-US', false, 1024, 'Type: String (Variable, Length 1024)'],
]) test(`wizard reviews the only advertised string mode without another pick: ${kind}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { register: true, kind, locale, allowedLength: [fixed], inputs: ['НовыйРеквизит', String(length), '', ''],
    primitiveTypes: [{ kind: 'string', length: 10, fixed: !fixed }] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.equal(value.calls.filter(call => call === 'pick').length, 1);
  assert.equal(reviewType(value), expected);
  assert.equal(value.requests[0].kind, kind);
  assert.deepEqual(value.requests[0].types, [{ kind: 'string', length, fixed }]);
});

for (const type of [
  { kind: 'unknown' }, { kind: 'string', length: 10, fixed: 'false' }, { kind: 'reference', object: 'unlisted' },
]) test(`wizard rejects incompatible type data before review or write: ${type.kind}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { primitiveTypes: [type] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), undefined);
  assert.equal(value.calls.at(-1), 'error');
  assert.deepEqual(value.reviews, []);
  assert.equal(value.calls.includes('metadata/create'), false);
});

for (const [kind, label] of [
  ['uuid', 'UUID'], ['valueStorage', 'Хранилище значения'],
]) test(`wizard retries single-only combination and reviews the plain caption: ${kind}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { singleOnly: { key: {}, default: { kind }, caption: caption(label) } });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.requests[0].types, [{ kind }]);
  assert.equal(reviewType(value), 'Тип: ' + label);
  assert.equal(value.requests.length, 1);
  assert.ok(value.messages.some(text => text.includes('нельзя сочетать')));
});

for (const locale of ['ru-RU', 'en-US']) for (const [offered, initial, selected] of [
  [['date'], 'date', 'date'], [['dateTime'], 'dateTime', 'dateTime'],
  [['date', 'dateTime'], 'dateTime', 'date'], [['date', 'dateTime'], 'dateTime', 'dateTime'],
  [['date', 'time', 'dateTime'], 'dateTime', 'time'],
]) test(`date wizard uses only advertised fractions and reviews the selected value: ${locale}/${offered}/${selected}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { register: true, kind: selected === 'time' ? 'resource' : 'attribute', locale, dateFractions: offered, fractions: selected,
    primitiveTypes: [{ kind: 'date', fractions: initial }] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.requests[0].types, [{ kind: 'date', fractions: selected }]);
  const choices = value.picks.find(items => items.some(item => item.value === initial));
  assert.deepEqual(choices.map(item => item.value), [initial, ...offered.filter(part => part !== initial)]);
  assert.equal(choices[0].picked, true);
  const label = datePart(selected).caption[locale];
  assert.equal(reviewType(value), locale === 'ru-RU' ? `Тип: Дата (Состав даты: ${label})` : `Type: Date (Date fractions: ${label})`);
  assert.equal(value.calls.filter(call => call === 'metadata/create').length, 1);
});

test('date fraction captions alone never advertise a date primitive', async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { register: true, kind: 'attribute' });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.ok(value.picks.every(items => items.every(item => item.value?.kind !== 'date')));
  assert.deepEqual(value.requests[0].types, [{ kind: 'boolean' }]);
});

for (const [offered, fractions] of [
  [['date'], 'dateTime'], [['dateTime'], 'time'], [['unknown'], 'unknown'], [['date', 'unknown'], 'date'], [[], 'date'],
]) test(`inconsistent date schema is rejected before preview: ${offered}/${fractions}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { register: true, kind: 'attribute', dateFractions: offered, primitiveTypes: [{ kind: 'date', fractions }] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), undefined);
  assert.equal(value.requests.length, 0);
  assert.deepEqual(value.reviews, []);
  assert.equal(value.calls.includes('metadata/create'), false);
});

test('date fractions reject values that merely stringify to a known qualifier', () => {
  const value = schema();
  value.capabilities.dateFractions = [datePart('date'), datePart(['time'])];
  assert.throws(() => creationSchema(value, owner), { code: 'protocolInvalid' });
});

for (const locale of ['ru-RU', 'en-US']) test(`cancelled date review never creates metadata: ${locale}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { register: true, kind: 'attribute', locale, cancel: 'review', dateFractions: ['date'],
    primitiveTypes: [{ kind: 'date', fractions: 'date' }] });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), undefined);
  assert.deepEqual(value.requests[0].types, [{ kind: 'date', fractions: 'date' }]);
  assert.equal(value.reviews.length, 1);
  assert.equal(value.calls.includes('metadata/create'), false);
  assert.deepEqual(await readFile(join(root, 'owner.xml')), original);
});
