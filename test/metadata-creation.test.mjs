import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { creationCapability, creationRange, creationSchema, creationPlan, creationPreview } from '../out/metadata-creation-protocol.js';
import { MetadataCreation, typedCreationKind, creationRoute, creationSchemaParams } from '../out/metadata-creation.js';
import { message } from '../out/messages.js';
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

test('exact unlimited variable string is a valid zero-only range independent of fixed length', () => {
  const value = schema();
  value.capabilities.primitiveTypes = [{ key: { namespace: 'xs', name: 'string' }, default: { kind: 'string', length: 0, fixed: false }, caption: primitiveCaptions.string }];
  Object.assign(value.capabilities.limits, { stringLengthMin: 0, stringLengthMax: 0, stringFixedLengthMin: 64, stringFixedLengthMax: 64 });
  const parsed = creationSchema(value, owner);
  assert.deepEqual(creationRange(parsed.capabilities.limits, 'stringLength'), { min: 0, max: 0 });
  assert.deepEqual(creationRange(parsed.capabilities.limits, 'stringFixedLength'), { min: 64, max: 64 });
  for (const [key, limits] of [
    ['stringLength', { stringLengthMin: 1, stringLengthMax: 0 }],
    ['stringFixedLength', { stringFixedLengthMin: 0, stringFixedLengthMax: 0 }],
    ['numberDigits', { numberDigitsMin: 0, numberDigitsMax: 0 }],
  ]) assert.throws(() => creationRange(limits, key), { code: 'protocolInvalid' });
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
  const reviews = [], panels = [], diffs = [], picks = [], pickPrompts = [], inputPrompts = [], writes = [], schemas = [], plans = [];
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
  class CancellationTokenSource {
    token = { isCancellationRequested: false, onCancellationRequested: fn => { this.listener = fn; } };
    cancel() { this.token.isCancellationRequested = true; this.listener?.(); }
    dispose() {}
  }
  let working = false;
  const api = { Uri, TabInputTextDiff, CancellationTokenSource, ViewColumn: { Active: 1 }, QuickPickItemKind: { Separator: -1 },
    workspace: { isTrusted: true, textDocuments: [], registerTextDocumentContentProvider(_scheme, value) { provider = value; return { dispose() {} }; },
      async openTextDocument() { return { get isDirty() { return dirty; }, getText: () => text }; } },
    commands: { async executeCommand(command, before, after) {
      assert.equal(command, 'vscode.diff'); calls.push('diff');
      diffs.push({ uri: before.toString(), before: provider.provideTextDocumentContent(before), after: provider.provideTextDocumentContent(after) });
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
        if (options.register && options.referenceNumberGroup) {
          if (items.some(item => item.numberPair)) return items.find(item => item.numberPair);
          if (items.every(item => typeof item.value === 'boolean')) return options.cancel === 'number' ? undefined : items.find(item => item.value === options.nonNegative);
          assert.ok(items.every(item => item.value?.kind === 'reference'));
          assert.ok(items.every(item => item.value.object !== 'document:C' && item.value.object !== 'standalone' && item.value.object !== 'enum:E'));
          if (options.cancel === 'group') return undefined;
          return items.find(item => item.value.object === 'catalog:A');
        }
        if (options.register && options.referenceStringGroup) {
          if (items.some(item => item.stringPair)) return items.find(item => item.stringPair);
          assert.equal(settings.canPickMany, undefined);
          assert.ok(items.every(item => item.value?.kind === 'reference'));
          assert.ok(items.every(item => item.value.object !== 'document:C' && item.value.object !== 'standalone'));
          if (options.cancel === 'group') return undefined;
          return items.find(item => item.value.object === (options.referenceObject ?? 'enum:E'));
        }
        if (options.register && options.mixedGroup) {
          if (!settings.canPickMany) return items.find(item => item.group?.kinds);
          assert.ok(items.every(item => item.value.object !== 'standalone'));
          assert.ok(items.every(item => item.value.kind === 'reference'));
          assert.ok(items.some(item => item.label === 'Документ C'));
          if (options.cancel === 'group') return undefined;
          if (groupPicks++ === 0) return items.filter(item => item.family === 'Catalog').slice(0,2);
          assert.equal(items[0].picked,true);
          return [items.find(item => item.family === 'Catalog'), items.find(item => item.family === 'Document')];
        }
        if (options.register && options.compositeGroup) {
          if (!settings.canPickMany) return items.find(item => item.group);
          assert.equal(items.length,3);
          assert.ok(items.every(item => item.value.object !== 'standalone'));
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
        if (settings.canPickMany && options.pickTypes) return options.pickTypes(items, picks.length);
        if (settings.canPickMany && options.singleOnly) {
          const item = items.find(choice => choice.singleOnly);
          assert.ok(item);
          if (specialPicks++ === 0) return [item, items.find(choice => choice.value.kind === 'reference')];
          return [item];
        }
        if (options.referenceObject)
          return items.find(item => item.value?.object === options.referenceObject);
        if (options.primitiveKind) return items.find(item => item.value?.kind === options.primitiveKind);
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
              reviews.push(value.detail); panels.push(value);
              assert.match(value.detail, /Товары/);
              assert.equal(tabs.length, 0, 'no XML tabs left on entry');
              if (options.panel) {
                const action = await options.panel(value, panels.length, { receive, setDirty: value => { dirty = value; } });
                if (action === 'close') dispose();
                else receive({ type: action ?? 'cancel' });
                return;
              }
              if (!value.source) return receive({ type: 'cancel' });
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
  const project = { info: { projectId: 'p0', root: { kind: 'object', objectId: 'configuration:Test' }, sourcePath: { value: root, encoding: 'utf-8' } } };
  const entry = { project, node: { id: { kind: 'object', objectId: itemOwner }, label: { kind: 'name', text: 'Товары' } } };
  const tree = { projects: [project], session: { sessionId: 's1' }, async request(_project, method, params, signal) {
    assert.equal(working, true);
    calls.push(method);
    if (method === 'metadata/creationSchema') {
      schemas.push(params);
      if (options.schemaFailure) throw options.schemaFailure;
      const bytes = await readFile(join(root, 'owner.xml'));
      if (options.registerSchema) {
        const value = { ...options.registerSchema, snapshot: hash(bytes) };
        if (requests.length) await options.refresh?.(value, signal);
        return value;
      }
      const value = schema(bytes);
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
      if (options.mixedGroup) value.capabilities.mixedReferenceCombinations=[{kinds:['Catalog','Document'],minMembers:2,maxMembers:5,caption:caption('Справочники и документы')}];
      if (options.referenceNumberGroup) {
        value.capabilities.referenceNumberCombination={kinds:['Catalog'],minDigits:1,maxDigits:38,allowedSigns:[false,true],default:{digits:15,fractionDigits:5,nonNegative:false},caption:caption('Справочник и число','Catalog and number')};
        value.references.push({object:'enum:E',kind:'Enum',name:'E',caption:caption('Перечисление E','Enum E')});
        value.capabilities.primitiveTypes.push({key:{},default:{kind:'number',digits:10,fractionDigits:0,nonNegative:true},caption:primitiveCaptions.number});
      }
      if (options.referenceStringGroup) {
        value.capabilities.referenceStringCombination={kinds:['Catalog','Enum'],minLength:1,maxLength:255,defaultLength:50,caption:caption('Ссылка и строка','Reference and string')};
        value.references.push({object:'enum:E',kind:'Enum',name:'E',caption:caption('Перечисление E','Enum E')});
        value.capabilities.primitiveTypes.push({key:{},default:{kind:'string',length:50,fixed:false},caption:primitiveCaptions.string});
      }
      if (options.compositeGroup || options.mixedGroup || options.referenceStringGroup || options.referenceNumberGroup) value.references.push({ ...value.references[0], object: 'standalone', singleOnly: true });
      if (options.duplicateCaptions) value.references.push({ ...value.references[0], object: 'other-reference' });
      if (options.referenceDescriptions) value.references.push({ ...value.references[0], object: 'fallback-reference', name: 'ДругиеТовары', caption: caption('Другой синоним') });
      if (options.primitiveTypes) value.capabilities.primitiveTypes = options.primitiveTypes.map(type => ({
        default: type, caption: primitiveCaptions[type.kind] ?? caption(type.kind), key: {},
      }));
      if (options.singleOnly) value.capabilities.primitiveTypes.push({ ...options.singleOnly, singleOnly: true });
      if (requests.length) await options.refresh?.(value, signal);
      return value;
    }
    if (method === 'metadata/previewCreate') {
      requests.push(params.request);
      const plan = planFor(structuredClone(params.request), await readFile(join(root, 'owner.xml')));
      plans.push(plan);
      await options.preview?.(plan, plans.length, signal);
      return plan;
    }
    assert.equal(method, 'metadata/create');
    writes.push(params);
    const response = await options.commit?.(writes.length);
    if (response) return response;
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
  return { creation, api, project, tree, calls, requests, reviews, panels, diffs, messages, tabs, picks, pickPrompts, inputPrompts, writes, schemas, plans,
    run: () => creation.run(tree, entry, () => current, options.locale ?? 'ru-RU', options.initialKind, options.offered) };
}

function reviewType(value) {
  assert.equal(value.reviews.length, 1);
  return value.reviews[0].split('\n').find(line => /^(Тип|Type):/.test(line));
}

const reviewNotice = caption('Новый элемент добавится в исходник владельца. База не обновится.',
  'Adds a declaration to the owner’s source. The infobase is not updated.');
const conflictNotice = caption(
  'Исходник изменился. Элемент не создан. Проверьте черновик по актуальным файлам и просмотрите новое сравнение перед подтверждением.',
  'The source changed. The item was not created. Recheck the draft against the latest files, then review the new comparison before confirming.');

function assertDraftPanel(value, index, locale, notice, recheck = false) {
  const [owner, effect, ...fields] = value.reviews[0].split('\n');
  const ru = locale === 'ru-RU';
  assert.equal(owner, ru ? 'Владелец: Товары' : 'Owner: Товары');
  assert.equal(effect, reviewNotice[locale]);
  assert.deepEqual(value.panels[index], {
    type: 'review', title: value.panels[0].title, detail: [notice, '', owner, ...fields].join('\n'),
    accept: recheck ? (ru ? 'Проверить черновик' : 'Recheck draft') : null,
    cancel: ru ? 'Отмена' : 'Cancel', source: undefined, kind: undefined,
  });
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

// Match ide/creation.rs: accumulation resources omit string/date capabilities,
// and an unavailable resource omits number limits and numberQualifiers as well.
function accumulationResourceSchema(writable = true) {
  const value = schema();
  const resourceOption = { value: 'resource', metadataKind: 'Resource', caption: caption('Ресурс', 'Resource') };
  Object.assign(value, { owner: `accumulation-register:${writable ? 'F_AccumTurnovers' : 'F_AccumBalance'}`, writable,
    kinds: ['resource'], kindOptions: [resourceOption], references: [],
    languages: [{ object: 'language:Русский', name: 'Русский', code: 'ru' }] });
  const profile = { digits: 15, fractionDigits: 2, nonNegative: false };
  const fieldCaptions = Object.fromEntries(Object.entries(value.capabilities.fieldCaptions)
    .filter(([key]) => !['length', 'fixed', 'fractions'].includes(key)));
  Object.assign(fieldCaptions, { name: caption('Имя', 'Name'), synonym: caption('Синоним', 'Synonym'), comment: caption('Комментарий', 'Comment') });
  value.capabilities = {
    ownerKinds: ['AccumulationRegister'], kinds: ['resource'], kindOptions: [resourceOption],
    ownerOptions: [{ value: 'AccumulationRegister', caption: caption('Регистр накопления', 'Accumulation Register') }],
    primitiveTypes: writable ? [{ key: { namespace: 'http://www.w3.org/2001/XMLSchema', name: 'decimal' },
      default: numberType(profile), caption: primitiveCaptions.number }] : [],
    stringFixedSupported: false, limits: { nameUtf16Max: 80, ...(writable ? { numberDigitsMin: 15, numberDigitsMax: 15 } : {}) },
    ...(writable ? { numberQualifiers: [profile] } : {}),
    fieldCaptions, dateFractions: [], allowedLength: [], allowedSign: writable ? [signMode(false)] : [],
  };
  return value;
}

test('accumulation resource discovery is owner-specific and never offers regular creation after refusal', () => {
  const wire = accumulationResourceSchema(), owner = wire.owner;
  const location = { kind: 'collection', metadataKind: 'resource', owner };
  const state = { metadataCreation: true, registerFieldDiscovery: true };
  assert.equal(typedCreationKind(state, location), 'resource');
  assert.equal(typedCreationKind({ metadataCreation: true, definedResourceCreation: true }, location), undefined);
  assert.equal(typedCreationKind({ ...state, metadataCreation: false }, location), undefined);
  for (const other of ['accumulation-register:', owner + '/resource:Other', 'document:Other', 'accounting-register:Other'])
    assert.equal(typedCreationKind(state, { ...location, owner: other }), undefined);
  assert.equal(typedCreationKind(state, { ...location, metadataKind: 'table-part' }), undefined);
  assert.equal(typedCreationKind(state, { kind: 'direct', owner }), undefined);
  assert.deepEqual(creationSchemaParams(owner, 'resource'), { owner, kind: 'resource' });
  assert.deepEqual(creationSchemaParams('information-register:Prices', 'resource'), { owner: 'information-register:Prices' });
  assert.equal(creationRoute(wire, 'resource'), 'typed');
  assert.equal(creationRoute(wire, 'attribute'), 'unsupported');
  for (const refusal of [accumulationResourceSchema(false), { ...wire, kinds: ['dimension'] },
    { ...wire, kindOptions: [] }, { ...accumulationResourceSchema(false), writable: true }])
    assert.equal(creationRoute(refusal, 'resource'), 'unsupported');
});

for (const [label, mutate] of [
  ['missing number profiles', value => { delete value.capabilities.numberQualifiers; }],
  ['missing sign choices', value => { delete value.capabilities.allowedSign; }],
  ['missing precision caption', value => { delete value.capabilities.fieldCaptions.digits; }],
  ['missing minimum precision', value => { delete value.capabilities.limits.numberDigitsMin; }],
  ['string primitive with no string modes', value => {
    value.capabilities.primitiveTypes.push({ key: { namespace: 'http://www.w3.org/2001/XMLSchema', name: 'string' },
      default: { kind: 'string', length: 0, fixed: false }, caption: primitiveCaptions.string });
  }],
]) test(`sparse accumulation resource schema rejects ${label}`, () => {
  const value = accumulationResourceSchema();
  mutate(value);
  assert.throws(() => creationSchema(value, value.owner), { code: 'protocolInvalid' });
});

for (const locale of ['ru-RU', 'en-US']) for (const cancel of [undefined, 'review']) {
  test(`accumulation resource wizard reviews the only sparse Number(15,2,false) choice: ${locale}/${cancel ?? 'accept'}`, async t => {
    const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
    const wire = accumulationResourceSchema();
    const value = harness(root, { registerSchema: wire, initialKind: 'resource', locale, cancel });
    deferCleanup(t, () => value.creation.dispose());
    assert.equal(await value.run(), cancel ? undefined : 'opaque-new-object');
    assert.deepEqual(value.schemas, [{ owner: wire.owner, kind: 'resource' }]);
    assert.deepEqual(value.requests, [{ owner: wire.owner, snapshot: hash(original), kind: 'resource',
      name: 'НовыйРеквизит', types: [{ kind: 'number', digits: 15, fractionDigits: 2, nonNegative: false }], synonyms: [], comment: '' }]);
    assert.deepEqual(value.picks.map(items => items.map(item => item.label)), [[primitiveCaptions.number[locale]]]);
    assert.equal(value.pickPrompts[0].canPickMany, false);
    assert.equal(reviewType(value), locale === 'ru-RU'
      ? 'Тип: Число (Длина 15, Точность 2, Допустимый знак: Любой)'
      : 'Type: Number (Precision 15, Scale 2, Allowed sign: Any)');
    assert.ok(value.inputPrompts.every(prompt => !/Indexing|Индексирован/i.test(JSON.stringify(prompt))));
    assert.ok(value.reviews.every(review => !/Indexing|Индексирован/i.test(review)));
    assert.equal(value.writes.length, cancel ? 0 : 1);
    if (cancel) assert.deepEqual(await readFile(join(root, 'owner.xml')), original);
    else {
      assert.deepEqual(value.writes, [{ prepared: value.plans[0].prepared }]);
      assert.deepEqual(value.writes[0].prepared.request, value.requests[0]);
      assert.equal(hash(await readFile(join(root, 'owner.xml'))), value.plans[0].prepared.expectedOutputSnapshot);
      assert.ok(value.calls.indexOf('metadata/previewCreate') < value.calls.indexOf('metadata/create'));
    }
    assert.deepEqual(value.messages, cancel ? [] : [locale === 'ru-RU' ? 'Создан объект НовыйРеквизит.' : 'Created НовыйРеквизит.']);
  });
}

for (const locale of ['ru-RU', 'en-US']) for (const failure of ['read-only', 'unsupported-owner']) {
  test(`accumulation resource refusal is localized without prompts, retries or writes: ${locale}/${failure}`, async t => {
    const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
    const wire = accumulationResourceSchema(false);
    const value = harness(root, { registerSchema: wire, initialKind: 'resource', locale,
      ...(failure === 'unsupported-owner' ? { schemaFailure: new ExplorerError('requestFailed', 'creation_unsupported_owner') } : {}) });
    deferCleanup(t, () => value.creation.dispose());
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.schemas, [{ owner: wire.owner, kind: 'resource' }]);
    assert.deepEqual(value.messages, [locale === 'ru-RU'
      ? 'В этот регистр нельзя добавить ресурс.'
      : 'Cannot add a resource to this register.']);
    for (const events of [value.picks, value.inputPrompts, value.requests, value.reviews, value.writes]) assert.deepEqual(events, []);
    assert.deepEqual(await readFile(join(root, 'owner.xml')), original);
  });
}

test('accumulation dimension requires discovery and rejects a different or empty offer', () => {
  const owner = 'accumulation-register:Any', kind = 'dimension', location = { kind: 'collection', metadataKind: kind, owner };
  const state = { metadataCreation: true, registerFieldDiscovery: true };
  assert.equal(typedCreationKind(state, location), kind);
  assert.equal(typedCreationKind({ metadataCreation: true, definedDimensionCreation: true }, location), undefined);
  assert.equal(typedCreationKind({ ...state, metadataCreation: false }, location), undefined);
  assert.equal(typedCreationKind(state, { ...location, owner: owner + '/dimension:X' }), undefined);
  assert.deepEqual(creationSchemaParams(owner, kind), { owner, kind });
  const offer = { ...schema(), owner, kinds: [kind], kindOptions: [option(kind)] };
  assert.equal(creationRoute(offer, kind), 'typed');
  assert.equal(creationRoute(offer, 'attribute'), 'unsupported');
  for (const change of [{ writable: false }, { kinds: ['resource'] }, { kindOptions: [option('resource')] },
    { capabilities: { primitiveTypes: [] }, references: [] }])
    assert.equal(creationRoute({ ...offer, ...change }, kind), 'unsupported');
});

for (const locale of ['ru-RU', 'en-US']) test(`accumulation dimension: grouped references retain opaque IDs, ${locale}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const wire = accumulationResourceSchema(false);
  const reference = { ...schema().references[0], key: { name: 'CatalogRef.Товары' } };
  Object.assign(wire, { writable: true, kinds: ['dimension'], kindOptions: [option('dimension')],
    references: [reference, { ...reference, object: 'other-ref' }] });
  const value = harness(root, { registerSchema: wire, initialKind: 'dimension', locale, referenceObject: 'other-ref', cancel: 'review' });
  deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), undefined);
  assert.deepEqual(value.schemas, [{ owner: wire.owner, kind: 'dimension' }]);
  assert.deepEqual(value.picks[0][0], { kind: -1, label: locale === 'ru-RU' ? 'СправочникСсылка' : 'Catalog reference' });
  assert.deepEqual(value.picks[0].slice(1).map(item => item.value.object), wire.references.map(ref => ref.object));
  assert.equal(value.pickPrompts[0].canPickMany, false);
  assert.deepEqual(value.requests[0].types, [{ kind: 'reference', object: 'other-ref' }]);
  assert.equal(value.writes.length, 0);
  assert.deepEqual(await readFile(join(root, 'owner.xml')), original);
});

function accumulationAttributeSchema(...names) {
  const owner = 'accumulation-register:Movements', snapshot = hash(original), kind = 'attribute';
  const references = names.map(name => ({ object: 'enum:' + name, name, kind: 'Enum', caption: caption('Статус ' + name, 'Status ' + name),
    key: { name: 'EnumRef.' + name, namespace: 'http://v8.1c.ru/8.1/data/enterprise/current-config' } }));
  const record = properties => ({ type: 'object', required: Object.keys(properties), properties });
  const items = record({ kind: { const: 'reference' }, object: { enum: references.map(ref => ref.object) } });
  const request = record({ owner: { const: owner }, snapshot: { const: snapshot }, kind: { const: kind }, name: { type: 'string' },
    types: { type: 'array', minItems: 1, maxItems: 1, items } });
  return { schemaVersion: 1, owner, snapshot, writable: true, kinds: [kind],
    kindOptions: [{ value: kind, caption: caption('Реквизит', 'Attribute') }], languages: schema().languages, references,
    capabilities: { primitiveTypes: [], dateFractions: [], allowedLength: [], allowedSign: [], limits: { nameUtf16Max: 80 },
      fieldCaptions: { name: caption('Имя', 'Name'), type: caption('Тип', 'Type'),
        synonym: caption('Синоним', 'Synonym'), comment: caption('Комментарий', 'Comment') } },
    requestSchemas: { add: record({ schemaVersion: { const: 1 }, request }) } };
}

// Explicit metadata/creationSchema, not the allKinds response (whose add is for Dimension).
function accumulationDateSchema(fractions = 'date') {
  const wire = accumulationAttributeSchema();
  const { capabilities: caps, requestSchemas: { add } } = wire;
  caps.primitiveTypes = [{ key: { namespace: 'http://www.w3.org/2001/XMLSchema', name: 'dateTime' },
    default: { kind: 'date', fractions }, caption: primitiveCaptions.date }];
  caps.fieldCaptions.fractions = caption('Состав даты', 'Date fractions');
  caps.dateFractions = [datePart(fractions)];
  const request = add.properties.request;
  add.additionalProperties = request.additionalProperties = false;
  request.properties.name.minLength = 1;
  request.properties.comment = { type: 'string' };
  request.properties.synonyms = { type: 'array', items: { type: 'object', additionalProperties: false,
    required: ['language', 'content'], properties: { language: { type: 'string' }, content: { type: 'string' } } } };
  request.properties.types.items = { type: 'object', additionalProperties: false, required: ['kind', 'fractions'],
    properties: { kind: { const: 'date' }, fractions: { const: fractions } } };
  return wire;
}

// Synthetic explicit add contract. The order of alternatives is independent of the picker.
function accumulationBooleanSchema() {
  const wire = accumulationDateSchema();
  wire.capabilities.primitiveTypes.push({ key: { namespace: 'http://www.w3.org/2001/XMLSchema', name: 'boolean' },
    default: { kind: 'boolean' }, caption: caption('Булево', 'Boolean') });
  const { types } = wire.requestSchemas.add.properties.request.properties;
  types.items = { oneOf: [{ type: 'object', additionalProperties: false, required: ['kind'],
    properties: { kind: { const: 'boolean' } } }, types.items] };
  return wire;
}

function accumulationNumberSchema(profile = positionNumbers[0]) {
  const wire = accumulationBooleanSchema(), caps = wire.capabilities;
  const { primitiveTypes, numberQualifiers, allowedSign, fieldCaptions } = numberSchema([profile]).capabilities;
  const [row] = primitiveTypes;
  row.key = { namespace: 'http://www.w3.org/2001/XMLSchema', name: 'decimal' };
  caps.primitiveTypes.push(row);
  Object.assign(caps, { numberQualifiers, allowedSign });
  caps.limits.numberDigitsMin = caps.limits.numberDigitsMax = profile.digits;
  for (const key of ['digits', 'fractionDigits', 'nonNegative']) caps.fieldCaptions[key] = fieldCaptions[key];
  const { types } = wire.requestSchemas.add.properties.request.properties;
  types.items.oneOf.unshift({ type: 'object', additionalProperties: false, required: Object.keys(row.default),
    properties: Object.fromEntries(Object.entries(row.default).map(([key, value]) => [key, { const: value }])) });
  return wire;
}

for (const locale of ['ru-RU', 'en-US']) test(`accumulation Number uses one complete localized row from the schema: ${locale}`, async t => {
  for (const profiles of [positionNumbers, monthNumbers]) {
    const type = numberType(profiles[0]), description = numberProfileCaptions.get(profiles)[0][locale];
    const wire = accumulationNumberSchema(profiles[0]);
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale, primitiveKind: 'number' });
    assert.equal(await value.run(), 'opaque-new-object');
    assert.deepEqual(value.calls, ['metadata/creationSchema', 'input', 'pick', 'input', 'input', 'metadata/previewCreate', 'metadata/create']);
    assert.equal(value.pickPrompts[0].canPickMany, false);
    assert.deepEqual(value.picks[0].map(row => row.value.kind), ['date', 'boolean', 'number']);
    const label = primitiveCaptions.number[locale];
    assert.deepEqual(value.picks[0][2], { label, description, value: type });
    assert.equal(value.reviews[0].split('\n')[2], `${wire.capabilities.fieldCaptions.type[locale]}: ${label} (${description})`);
    assert.deepEqual(value.requests[0].types, [type]);
    assert.deepEqual(value.writes, [{ prepared: value.plans[0].prepared }]);
  }
});

test('inconsistent or ambiguous accumulation Number offers stop before the wizard', async t => {
  for (const change of [
    caps => { caps.primitiveTypes[2].key.name = 'integer'; },
    caps => { caps.primitiveTypes[2].default.extra = true; },
    caps => { delete caps.numberQualifiers; },
    caps => { caps.numberQualifiers[0].fractionDigits++; },
    caps => { caps.numberQualifiers.push({ ...caps.numberQualifiers[0], fractionDigits: 0 }); },
    caps => { caps.allowedSign.push(signMode(true)); },
    caps => { delete caps.fieldCaptions.digits['en-US']; },
    (_, item) => { item.properties.nonNegative.const = true; },
    (_, item) => { item.properties.digits = { minimum: 1 }; },
    (_, item) => { item.required = ['kind', 'digits', 'fractionDigits']; },
  ]) {
    const wire = accumulationNumberSchema();
    change(wire.capabilities, wire.requestSchemas.add.properties.request.properties.types.items.oneOf[0]);
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute' });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.calls, ['metadata/creationSchema', 'error']);
  }
});

test('accumulation Boolean requires matching explicit, closed alternatives for one type', () => {
  const route = wire => creationRoute(creationSchema(wire, wire.owner), 'attribute');
  assert.equal(route(accumulationBooleanSchema()), 'typed');
  const single = accumulationBooleanSchema();
  single.capabilities.primitiveTypes.shift();
  single.capabilities.dateFractions = [];
  delete single.capabilities.fieldCaptions.fractions;
  const singleTypes = single.requestSchemas.add.properties.request.properties.types;
  singleTypes.items = singleTypes.items.oneOf[0];
  assert.equal(route(single), 'typed');
  for (const [name, change] of Object.entries({
    'absent add': s => { delete s.requestSchemas.add; },
    'read only': s => { s.writable = false; },
    'stale snapshot': s => { s.snapshot = hash('stale'); },
    'mixed reference': s => { s.references = accumulationAttributeSchema('Phase').references; },
    'wrong namespace': (_, row) => { row.key.namespace = 'xs'; },
    'wrong key': (_, row) => { row.key.name = 'string'; },
    'qualified boolean': (_, row) => { row.default.fractions = 'date'; },
    'duplicate choice': (s, row) => { s.capabilities.primitiveTypes[0] = row; },
    'multiple selections': (_, row, types) => { types.maxItems = 2; },
    'only Date allowed': (_, row, types) => { types.items = types.items.oneOf[1]; },
    'missing Boolean row': s => { s.capabilities.primitiveTypes.pop(); },
    'unsupported primitive': (_, row, types, item) => {
      row.default = { kind: 'uuid' }; row.key.name = item.properties.kind.const = 'uuid';
    },
    'invalid alternatives': (_, row, types) => { types.items.oneOf = null; },
    'conflicting wrapper': (_, row, types) => { types.items.type = 'string'; },
    'nested alternatives': (_, row, types, item) => { item.oneOf = [{ type: 'string' }]; },
    'duplicated alternative': (_, row, types) => { types.items.oneOf[1] = types.items.oneOf[0]; },
    'open boolean': (_, row, types, item) => { item.additionalProperties = true; },
    'optional kind': (_, row, types, item) => { item.required = []; },
    'wrong constant': (_, row, types, item) => { item.properties.kind.const = 'uuid'; },
    'extra qualifier': (_, row, types, item) => { item.properties.fractions = { const: 'date' }; },
    'wrong Date precision': (_, row, types) => { types.items.oneOf[1].properties.fractions.const = 'time'; },
  })) {
    const wire = accumulationBooleanSchema(), { types } = wire.requestSchemas.add.properties.request.properties;
    change(wire, wire.capabilities.primitiveTypes[1], types, types.items.oneOf[0]);
    assert.equal(route(wire), 'unsupported', name);
  }
});

for (const locale of ['ru-RU', 'en-US']) test(`accumulation Boolean preserves picker order and applies only the selected row: ${locale}`, async t => {
  const ru = locale === 'ru-RU';
  const date = { kind: 'date', fractions: 'date' }, flag = { kind: 'boolean' };
  const rows = [
    { label: ru ? 'Дата' : 'Date', description: ru ? 'Состав даты: Дата' : 'Date fractions: Date', value: date },
    { label: ru ? 'Булево' : 'Boolean', value: flag },
  ];
  for (const flagFirst of [false, true]) for (const reverseSchema of [false, true]) for (const type of [flag, date]) {
    const wire = accumulationBooleanSchema();
    if (flagFirst) wire.capabilities.primitiveTypes.reverse();
    if (reverseSchema) wire.requestSchemas.add.properties.request.properties.types.items.oneOf.reverse();
    const name = type === flag ? 'ProbeBoolean' : 'ProbeDate';
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale, primitiveKind: type.kind,
      inputs: [name, '', ''] });
    assert.equal(await value.run(), 'opaque-new-object');
    assert.deepEqual(value.schemas, [{ owner: wire.owner, kind: 'attribute' }]);
    assert.deepEqual(value.calls, ['metadata/creationSchema', 'input', 'pick', 'input', 'input', 'metadata/previewCreate', 'metadata/create']);
    assert.equal(value.pickPrompts[0].canPickMany, false);
    assert.deepEqual(value.picks, [flagFirst ? [...rows].reverse() : rows]);
    assert.deepEqual(value.requests, [{ ...request, owner: wire.owner, name, types: [type] }]);
    const typeLine = type === flag ? (ru ? 'Тип: Булево' : 'Type: Boolean')
      : (ru ? 'Тип: Дата (Состав даты: Дата)' : 'Type: Date (Date fractions: Date)');
    assert.deepEqual(value.panels, [{
      type: 'review', title: (ru ? 'Реквизит: ' : 'Attribute: ') + name,
      detail: [ru ? 'Владелец: Товары' : 'Owner: Товары', reviewNotice[locale], typeLine].join('\n'),
      accept: ru ? 'Создать' : 'Create', cancel: ru ? 'Отмена' : 'Cancel',
      source: ru ? 'Сравнить XML' : 'Compare XML', kind: ru ? 'Создание элемента метаданных' : 'Create a metadata item',
    }]);
    assert.deepEqual(value.diffs, []);
    assert.deepEqual(value.writes, [{ prepared: value.plans[0].prepared }]);
  }
});

test('accumulation Boolean malformed offers stop before input, preview or write', async t => {
  for (const change of [
    s => { s.capabilities.primitiveTypes[1].default = null; },
    s => { delete s.capabilities.primitiveTypes[1].caption['ru-RU']; },
    s => { s.requestSchemas.add.properties.request.properties.types.items.oneOf[0] = null; },
    s => { s.requestSchemas.add.properties.request.properties.types.items.oneOf.pop(); },
  ]) {
    const wire = accumulationBooleanSchema();
    change(wire);
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute' });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.calls, ['metadata/creationSchema', 'error']);
    assert.deepEqual(await readFile(value.file), original);
  }
});

test('accumulation Boolean cancel, stale source and substituted plan never write', async t => {
  for (const options of [{ xml: true, cancel: 'review' }, { changed: true },
    { preview(plan) { plan.prepared.request.types = [{ kind: 'date', fractions: 'date' }]; } }]) {
    const value = await draftWizard(t, { registerSchema: accumulationBooleanSchema(), initialKind: 'attribute',
      primitiveKind: 'boolean', ...options });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.requests.map(r => r.types), [[{ kind: 'boolean' }]]);
    assert.deepEqual(value.writes, []);
    assert.equal(value.diffs.length, options.xml ? 1 : 0);
    assert.equal(value.panels.length, options.preview ? 0 : options.changed ? 2 : 1);
    assert.deepEqual(await readFile(value.file), options.changed ? Buffer.from('changed') : original);
  }
});

test('accumulation Boolean rejects a qualified or composite selection even with both rows available', async t => {
  const flag = { kind: 'boolean' }, date = { kind: 'date', fractions: 'date' };
  for (const types of [[{ ...flag, fractions: 'date' }], [flag, date], [date, flag], [flag, flag]]) {
    const value = await draftWizard(t, { registerSchema: accumulationBooleanSchema(), initialKind: 'attribute' });
    value.api.window.showQuickPick = async () => types.map(value => ({ value }));
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.requests, []);
    assert.deepEqual(value.writes, []);
    assert.deepEqual(await readFile(value.file), original);
  }
});

test('accumulation Date requires one matching primitive, qualifier and closed add item', () => {
  const route = wire => creationRoute(creationSchema(wire, wire.owner), 'attribute');
  assert.equal(route(accumulationDateSchema()), 'typed');
  for (const part of ['time', 'dateTime']) assert.equal(route(accumulationDateSchema(part)), 'unsupported');
  for (const [name, change] of Object.entries({
    'no primitive': caps => { caps.primitiveTypes = []; },
    'second primitive': caps => caps.primitiveTypes.push(...schema().capabilities.primitiveTypes),
    'wrong key': caps => { caps.primitiveTypes[0].key.name = 'date'; },
    'wrong namespace': caps => { caps.primitiveTypes[0].key.namespace = 'xs'; },
    'extra default property': caps => { caps.primitiveTypes[0].default.indexing = 'Index'; },
    'multiple fractions': caps => caps.dateFractions.push(datePart('dateTime')),
    'duplicate fraction': caps => caps.dateFractions.push(datePart('date')),
    'mixed references': (caps, item, wire) => { wire.references = accumulationAttributeSchema('Phase').references; },
    'optional fractions': (caps, item) => { item.required = ['kind']; },
    'open item': (caps, item) => { item.additionalProperties = true; },
    'mixed item': (caps, item) => { item.properties.object = { enum: ['enum:Phase'] }; },
    'wrong item': (caps, item) => { item.properties.kind.const = 'reference'; },
    'wrong precision': (caps, item) => { item.properties.fractions.const = 'time'; },
    'multiple types': (caps, item, wire) => { wire.requestSchemas.add.properties.request.properties.types.maxItems = 2; },
    'stale snapshot': (caps, item, wire) => { wire.snapshot = hash('changed'); },
    'wrong owner': (caps, item, wire) => { wire.owner = 'accumulation-register:Other'; },
  })) {
    const wire = accumulationDateSchema();
    change(wire.capabilities, wire.requestSchemas.add.properties.request.properties.types.items, wire);
    assert.equal(route(wire), 'unsupported', name);
  }
  for (const change of [
    caps => { delete caps.fieldCaptions.fractions['en-US']; },
    caps => { delete caps.primitiveTypes[0].default.fractions; },
    caps => { caps.dateFractions = [datePart('time')]; },
    caps => { caps.dateFractions = []; },
  ]) {
    const wire = accumulationDateSchema();
    change(wire.capabilities);
    assert.throws(() => route(wire), { code: 'protocolInvalid' });
  }
});

test('the attribute picker requires an unambiguous single-reference add contract bound to this offer', () => {
  const route = wire => creationRoute(creationSchema(wire, wire.owner), 'attribute');
  const wire = accumulationAttributeSchema('Status', 'Phase');
  wire.references.reverse();
  assert.equal(route(wire), 'typed');
  for (const [name, change] of Object.entries({
    'wrong envelope': s => { s.requestSchemas.add.properties.schemaVersion.const = 2; },
    'read only': s => { s.writable = false; },
    'mixed kinds': s => s.kinds.push('dimension'),
    'wrong option': s => { s.kindOptions = [option('resource')]; },
    'stale snapshot': s => { s.snapshot = hash('stale'); },
    'other owner': (s, r) => { r.properties.owner.const = 'accumulation-register:Other'; },
    'wrong selector': (s, r) => { r.properties.kind.const = 'dimension'; },
    'optional types': (s, r) => { r.required = r.required.filter(key => key !== 'types'); },
    'empty selection': (s, r, types) => { types.minItems = 0; },
    'multiple types': (s, r, types) => { types.maxItems = 2; },
    'primitive request': (s, r, types) => { types.items.properties.kind.const = 'boolean'; },
    'optional object': (s, r, types) => { types.items.required = ['kind']; },
    'foreign reference': (s, r, types) => { types.items.properties.object.enum[0] = 'enum:Other'; },
    'duplicate IDs': (s, r, types) => { s.references[1] = s.references[0]; types.items.properties.object.enum.fill(s.references[0].object); },
    'wrong family': s => { s.references[0].kind = 'Catalog'; },
    'wrong object': (s, r, types) => { s.references[0].object = types.items.properties.object.enum[1] = 'enum:Other'; },
    'missing key': s => { delete s.references[0].key; },
    'wrong key': s => { s.references[0].key.name = 'EnumRef.Other'; },
    'wrong namespace': s => { s.references[0].key.namespace = 'other'; },
    'primitive choice': s => { s.capabilities.primitiveTypes = schema().capabilities.primitiveTypes; },
    'composite choice': s => { s.capabilities.sameFamilyReferenceCombinations = [{ kind: 'Enum', minMembers: 2, maxMembers: 2, caption: caption('Group') }]; },
  })) {
    const sample = structuredClone(wire), request = sample.requestSchemas.add.properties.request;
    change(sample, request, request.properties.types);
    assert.equal(route(sample), 'unsupported', name);
  }
  assert.equal(route(accumulationAttributeSchema()), 'unsupported');
});

for (const locale of ['ru-RU', 'en-US']) test(`explicit accumulation attribute Add selects one offered reference: ${locale}`, async t => {
  const wire = accumulationAttributeSchema('Phase'), ref = wire.references[0], ru = locale === 'ru-RU';
  const snapshots = { projectSnapshot: hash('project'), referenceSnapshots: { [ref.object]: hash('dependency') } };
  const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale, referenceObject: ref.object,
    preview(plan) { Object.assign(plan.prepared, snapshots); } });
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.schemas, [{ owner: wire.owner, kind: 'attribute' }]);
  assert.deepEqual(value.calls, ['metadata/creationSchema', 'input', 'pick', 'input', 'input', 'metadata/previewCreate', 'metadata/create']);
  assert.deepEqual(value.inputPrompts.map(p => p.title), ru ? ['Имя', 'Синоним', 'Комментарий'] : ['Name', 'Synonym', 'Comment']);
  assert.equal(value.pickPrompts[0].canPickMany, false);
  assert.equal(value.pickPrompts[0].title, ru ? 'Тип' : 'Type');
  assert.deepEqual(value.picks[0][0], { kind: -1, label: ru ? 'ПеречислениеСсылка' : 'Enum reference' });
  assert.deepEqual(value.picks[0].slice(1).map(item => item.label), [ref.caption[locale]]);
  assert.deepEqual(value.requests, [{ ...request, owner: wire.owner, types: [{ kind: 'reference', object: ref.object }] }]);
  assert.equal(reviewType(value), (ru ? 'Тип: ' : 'Type: ') + ref.caption[locale]);
  assert.equal(value.panels[0].title, (ru ? 'Реквизит: ' : 'Attribute: ') + request.name);
  assert.deepEqual(value.writes, [{ prepared: { ...value.plans[0].prepared, ...snapshots } }]);
});

for (const locale of ['ru-RU', 'en-US']) test(`accumulation Date has one localized choice and applies the first plan: ${locale}`, async t => {
  const wire = accumulationDateSchema(), ru = locale === 'ru-RU';
  const date = { kind: 'date', fractions: 'date' };
  const snapshots = { projectSnapshot: hash('project'), referenceSnapshots: {
    'configuration:F_DimensionControl': hash('root'), 'document:F_RecorderOne': hash('one'),
    'document:F_RecorderTwo': hash('two'), 'catalog:F_Buckets': hash('catalog'),
  } };
  const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale, inputs: ['ProbeDate', '', ''],
    preview(plan) { Object.assign(plan.prepared, snapshots); } });
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.schemas, [{ owner: wire.owner, kind: 'attribute' }]);
  assert.deepEqual(value.calls, ['metadata/creationSchema', 'input', 'pick', 'input', 'input', 'metadata/previewCreate', 'metadata/create']);
  assert.deepEqual(value.inputPrompts.map(p => p.title), ru ? ['Имя', 'Синоним', 'Комментарий'] : ['Name', 'Synonym', 'Comment']);
  assert.equal(value.pickPrompts[0].title, ru ? 'Тип' : 'Type');
  assert.equal(value.pickPrompts[0].canPickMany, false);
  assert.deepEqual(value.picks, [[{ label: ru ? 'Дата' : 'Date', description: ru ? 'Состав даты: Дата' : 'Date fractions: Date', value: date }]]);
  assert.deepEqual(value.requests, [{ owner: wire.owner, snapshot: wire.snapshot, kind: 'attribute', name: 'ProbeDate',
    types: [date], synonyms: [], comment: '' }]);
  assert.equal(reviewType(value), ru ? 'Тип: Дата (Состав даты: Дата)' : 'Type: Date (Date fractions: Date)');
  const [panel] = value.panels;
  assert.equal(panel.title, ru ? 'Реквизит: ProbeDate' : 'Attribute: ProbeDate');
  assert.equal(panel.accept, ru ? 'Создать' : 'Create');
  assert.equal(panel.cancel, ru ? 'Отмена' : 'Cancel');
  assert.equal(panel.source, ru ? 'Сравнить XML' : 'Compare XML');
  assert.doesNotMatch(panel.detail, /<|xml|dateTime|Indexing|Индексирован/i);
  assert.deepEqual(value.diffs, []);
  assert.deepEqual(value.writes, [{ prepared: { ...value.plans[0].prepared, ...snapshots } }]);
  assert.equal(hash(await readFile(value.file)), value.plans[0].prepared.expectedOutputSnapshot);
});

for (const locale of ['ru-RU', 'en-US']) test(`accumulation Date stops on older, implicit or incompatible offers: ${locale}`, async t => {
  const wire = accumulationDateSchema();
  for (const options of [
    { schemaFailure: new ExplorerError('requestFailed', 'creation_unsupported_owner') },
    { registerSchema: accumulationResourceSchema() },
    { registerSchema: { ...wire, writable: false } },
    { registerSchema: { ...wire, requestSchemas: undefined } },
    { registerSchema: { ...wire, requestSchemas: { addAttribute: wire.requestSchemas.add } } },
    { registerSchema: accumulationDateSchema('dateTime') },
    { registerSchema: accumulationDateSchema('time') },
    { initialKind: undefined },
  ]) {
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale, ...options });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.calls, ['metadata/creationSchema', 'error']);
    assert.deepEqual(value.messages, [locale === 'ru-RU' ? 'В этот регистр нельзя добавить реквизит.' : 'Cannot add an attribute to this register.']);
    assert.deepEqual(value.panels, []);
    assert.deepEqual(await readFile(value.file), original);
  }
});

test('accumulation Date cancellation, including after explicit XML comparison, leaves the source untouched', async t => {
  for (const options of [{ cancel: 'input' }, { cancel: 'review' }, { xml: true, closed: true }]) {
    const value = await draftWizard(t, { registerSchema: accumulationDateSchema(), initialKind: 'attribute', ...options });
    assert.equal(await value.run(), undefined);
    assert.equal(value.requests.length, options.cancel === 'input' ? 0 : 1);
    assert.equal(value.diffs.length, options.xml ? 1 : 0);
    assert.deepEqual(value.tabs, []);
    assert.equal(value.creation.documents.size, 0);
    assert.deepEqual(value.writes, []);
    assert.deepEqual(value.messages, []);
    assert.deepEqual(await readFile(value.file), original);
  }
});

for (const title of ['Date', 'Boolean']) test(`rechecking ${title} keeps the draft and confirms a fresh plan separately`, async t => {
  const wire = title === 'Date' ? accumulationDateSchema() : accumulationBooleanSchema();
  const type = wire.capabilities.primitiveTypes.at(-1).default;
  const name = 'Probe' + title, synonym = title === 'Date' ? 'Дата' : 'Флаг';
  const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale: 'en-US',
    primitiveKind: type.kind, inputs: [name, synonym, 'Comment'],
    async panel(_panel, n) {
      if (n === 1) await writeFile(value.file, external);
      return n <= 3 ? 'accept' : 'cancel';
    },
    refresh(next) {
      next.capabilities = structuredClone(next.capabilities);
      next.capabilities.primitiveTypes.reverse();
      next.requestSchemas = structuredClone(next.requestSchemas);
      next.requestSchemas.add.properties.request.properties.snapshot.const = next.snapshot;
    },
  });
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.panels.map(p => p.accept), ['Create', 'Recheck draft', 'Create']);
  assert.deepEqual(value.schemas, Array(2).fill({ owner: wire.owner, kind: 'attribute' }));
  assert.equal(value.picks.length, 1);
  assert.equal(value.inputPrompts.length, 3);
  const first = { owner: wire.owner, snapshot: wire.snapshot, kind: 'attribute', name,
    types: [type], synonyms: [{ language: 'ru', content: synonym }], comment: 'Comment' };
  assert.deepEqual(value.requests, [first, { ...first, snapshot: hash(external) }]);
  assert.deepEqual(value.writes, [{ prepared: value.plans[1].prepared }]);
  assert.equal(hash(await readFile(value.file)), value.plans[1].prepared.expectedOutputSnapshot);
});

for (const locale of ['ru-RU', 'en-US']) test(`withdrawn Boolean offer preserves the draft and external XML: ${locale}`, async t => {
  const ru = locale === 'ru-RU', wire = accumulationBooleanSchema();
  const replaced = Buffer.from(original.toString().replace('</Properties>', '<Attribute><Name>ProbeDate</Name></Attribute></Properties>'));
  const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale, primitiveKind: 'boolean',
    inputs: ['ProbeBoolean', 'Alias', 'Note'],
    async panel(_panel, n) {
      if (n === 1) await writeFile(value.file, replaced);
      return n <= 2 ? 'accept' : 'cancel';
    },
    refresh(next) {
      assert.equal(next.snapshot, hash(replaced));
      next.writable = false;
      next.capabilities = accumulationAttributeSchema().capabilities;
      delete next.requestSchemas;
    },
  });
  assert.equal(await value.run(), undefined);
  assert.deepEqual(value.schemas, Array(2).fill({ owner: wire.owner, kind: 'attribute' }));
  assert.deepEqual(value.calls, ['metadata/creationSchema', 'input', 'pick', 'input', 'input', 'metadata/previewCreate', 'metadata/creationSchema']);
  assert.deepEqual(value.requests[0].types, [{ kind: 'boolean' }]);
  assert.equal(value.panels.length, 3);
  assert.equal(value.panels[0].title, ru ? 'Реквизит: ProbeBoolean' : 'Attribute: ProbeBoolean');
  assert.equal(value.reviews[0], ru
    ? `Владелец: Товары\n${reviewNotice[locale]}\nТип: Булево\nСиноним (ru): Alias\nКомментарий: Note`
    : `Owner: Товары\n${reviewNotice[locale]}\nType: Boolean\nSynonym (ru): Alias\nComment: Note`);
  assertDraftPanel(value, 1, locale, conflictNotice[locale], true);
  assertDraftPanel(value, 2, locale, ru ? 'В этот регистр нельзя добавить реквизит.' : 'Cannot add an attribute to this register.');
  assert.deepEqual(value.writes, []);
  assert.deepEqual(await readFile(value.file), replaced);
});

test('a withdrawn or malformed accumulation offer never switches type or precision on recheck', async t => {
  const date = accumulationDateSchema(), enumeration = accumulationAttributeSchema('Phase'), flag = accumulationBooleanSchema();
  const number = accumulationNumberSchema();
  const malformed = accumulationBooleanSchema();
  malformed.requestSchemas.add.properties.request.properties.types.items.oneOf[0].additionalProperties = true;
  for (const [first, next] of [[date, enumeration], [enumeration, date], [date, accumulationDateSchema('dateTime')],
    [flag, date], [flag, enumeration], [flag, malformed], [flag, { ...flag, requestSchemas: undefined }],
    [date, { ...date, requestSchemas: undefined }], [number, flag], [number, accumulationNumberSchema(monthNumbers[0])]]) {
    const value = await draftWizard(t, { registerSchema: first, initialKind: 'attribute', locale: 'en-US',
      primitiveKind: first === flag ? 'boolean' : first === number ? 'number' : undefined,
      referenceObject: first.references[0]?.object,
      preview() { throw new ExplorerError('requestFailed', 'stale_generation'); },
      refresh(schema) { Object.assign(schema, next); },
      panel(_panel, n) { return n === 1 ? 'accept' : 'cancel'; },
    });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.schemas, Array(2).fill({ owner: first.owner, kind: 'attribute' }));
    assert.deepEqual(value.panels.map(p => p.accept), ['Recheck draft', null]);
    assert.equal(value.picks.length, 1);
    assert.equal(value.requests.length, 1);
    if (first === flag) assert.deepEqual(value.requests[0].types, [{ kind: 'boolean' }]);
    if (first === number) assert.deepEqual(value.requests[0].types, [numberType(positionNumbers[0])]);
    assert.deepEqual(value.writes, []);
    assert.deepEqual(await readFile(value.file), original);
  }
});

test('a replaced Date qualifier in a prepared request cannot reach review or apply', async t => {
  const value = await draftWizard(t, { registerSchema: accumulationDateSchema(), initialKind: 'attribute',
    preview(plan) { plan.prepared.request.types[0].fractions = 'dateTime'; } });
  assert.equal(await value.run(), undefined);
  assert.equal(value.requests.length, 1);
  assert.deepEqual(value.panels, []);
  assert.deepEqual(value.writes, []);
  assert.deepEqual(await readFile(value.file), original);
});

test('refused, locked, legacy and implicit attribute offers stop before any prompt or fallback', async t => {
  const wire = accumulationAttributeSchema('Phase');
  for (const options of [
    { schemaFailure: new ExplorerError('requestFailed', 'creation_unsupported_owner') },
    { registerSchema: { ...wire, writable: false, references: [], requestSchemas: undefined } },
    { registerSchema: accumulationResourceSchema() },
    { registerSchema: { ...wire, requestSchemas: undefined } },
    { initialKind: undefined },
  ]) {
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', ...options });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.calls, ['metadata/creationSchema', 'error']);
    assert.deepEqual(value.messages, ['В этот регистр нельзя добавить реквизит.']);
  }
});

test('a stale accumulation draft cannot reuse a withdrawn contract or substitute a new reference', async t => {
  for (const next of [accumulationAttributeSchema('Other'), { requestSchemas: undefined }]) {
    const wire = accumulationAttributeSchema('Phase');
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', referenceObject: wire.references[0].object, locale: 'en-US',
      preview() { throw new ExplorerError('requestFailed', 'stale_generation'); },
      refresh(schema) { Object.assign(schema, next); },
      panel(_panel, n) { return n === 1 ? 'accept' : 'cancel'; },
    });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.schemas, Array(2).fill({ owner: wire.owner, kind: 'attribute' }));
    assert.deepEqual(value.panels.map(panel => panel.accept), ['Recheck draft', null]);
    assert.match(value.reviews[1], next.references ? /selected reference is no longer available/ : /Cannot add an attribute/);
    assert.equal(value.requests.length, 1);
    assert.equal(value.writes.length, 0);
  }
});

for (const [wire, reason] of [
  [accumulationAttributeSchema('Phase'), 'accumulation_attribute_reference'], [accumulationDateSchema(), 'unsupported_type'],
]) test(`core rejection of an offered attribute type leaves only cancellation: ${reason}`, async t => {
  const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', referenceObject: wire.references[0]?.object,
    preview() { throw new ExplorerError('requestFailed', 'creation_invalid', { field: 'types', reason }); } });
  assert.equal(await value.run(), undefined);
  assert.deepEqual(value.panels.map(panel => panel.accept), [null]);
  assert.match(value.reviews[0], /не поддерживает/);
  assert.equal(value.requests.length, 1);
  assert.equal(value.writes.length, 0);
});

test('invalid accumulation attribute picks cannot reach preview', async t => {
  const enumeration = accumulationAttributeSchema('Phase'), ref = { kind: 'reference', object: enumeration.references[0].object };
  const date = { kind: 'date', fractions: 'date' };
  for (const wire of [enumeration, accumulationDateSchema()]) for (const types of [
    [], [ref, ref], [{ kind: 'boolean' }], [{ ...ref, object: 'enum:Other' }], [wire === enumeration ? date : ref],
    [date, date], [date, ref], [{ kind: 'date' }], [{ kind: 'date', fractions: 'time' }], [{ kind: 'date', fractions: 'dateTime' }],
    [{ ...date, indexing: 'Index' }],
  ]) {
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute' });
    value.api.window.showQuickPick = async () => types.map(value => ({ value }));
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.requests, []);
    assert.deepEqual(value.writes, []);
  }
});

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
  if (scenario.dirty || scenario.changed) {
    assert.match(value.reviews.at(-1), scenario.dirty ? /несохранённые изменения/ : /Исходник изменился/);
    assert.equal(value.panels.at(-1).accept, 'Проверить черновик');
    assert.equal(value.requests.length, 1);
    assert.deepEqual(value.messages, []);
  }
});

for (const locale of ['ru-RU', 'en-US']) test(`native wizard applies exactly the reviewed prepared input: ${locale}`, async t => {
  const root = await fixture(t); await writeFile(join(root, 'owner.xml'), original);
  const value = harness(root, { locale, xml: locale === 'ru-RU' }); deferCleanup(t, () => value.creation.dispose());
  assert.equal(await value.run(), 'opaque-new-object');
  assert.equal(reviewType(value), locale === 'ru-RU' ? 'Тип: Булево' : 'Type: Boolean');
  assert.equal(value.calls.filter(call => call === 'metadata/create').length, 1);
  assert.equal(value.calls.includes('diff'), locale === 'ru-RU');
  if (locale === 'ru-RU') {
    assert.ok(value.calls.indexOf('diff') < value.calls.indexOf('metadata/create'));
    assert.equal(value.diffs[0].before, original.toString().slice(1));
    assert.ok(value.diffs[0].after.includes('НовыйРеквизит'));
  }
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

const external = Buffer.concat([original, Buffer.from('<!-- ESKA external -->')]);
const dateOptions = { register: true, kind: 'attribute', primitiveTypes: [{ kind: 'date', fractions: 'dateTime' }], fractions: 'date' };

async function draftWizard(t, options) {
  const root = await fixture(t), file = join(root, 'owner.xml');
  await writeFile(file, original);
  const value = harness(root, options);
  deferCleanup(t, () => value.creation.dispose());
  return { ...value, file };
}

for (const locale of ['ru-RU', 'en-US']) for (const conflict of ['owner', 'reference', 'dirty']) {
  test(`explicit draft recheck and separate confirmation after ${conflict}: ${locale}`, async t => {
    const reference = conflict === 'reference', ru = locale === 'ru-RU', steps = [];
    const value = await draftWizard(t, { ...dateOptions, locale, initialKind: 'attribute',
      referenceObject: reference ? 'opaque-reference' : undefined, inputs: ['Field', 'Синоним', 'Comment & <>'],
      preview(plan, n) {
        plan.prepared.identity.uuid += '-' + n;
        if (reference) plan.prepared.referenceSnapshots = { 'opaque-reference': hash('catalog' + n) };
      },
      commit(n) { if (reference && n === 1) throw new ExplorerError('requestFailed', 'property_conflict'); },
      async panel(panel, n, { receive, setDirty }) {
        steps.push([panel.accept, value.schemas.length, value.plans.length, value.writes.length]);
        if (panel.source) receive({ type: 'source' });
        if (n === 1 && conflict === 'owner') await writeFile(value.file, external);
        if (conflict === 'dirty') setDirty(n === 1);
        return n <= 3 ? 'accept' : 'cancel';
      },
    });
    assert.equal(await value.run(), 'opaque-new-object');
    const create = ru ? 'Создать' : 'Create';
    assert.deepEqual(steps, [[create, 1, 1, 0], [ru ? 'Проверить черновик' : 'Recheck draft', 1, 1, +reference],
      [create, 2, 2, +reference]]);
    assert.deepEqual(value.schemas, Array(2).fill({ owner: 'information-register:Codes', kind: 'attribute' }));
    assert.equal(value.inputPrompts.length, 3);
    const [first, fresh] = value.requests, bytes = conflict === 'owner' ? external : original;
    assert.deepEqual(fresh, { ...first, snapshot: hash(bytes) });
    assert.deepEqual(fresh.synonyms, [{ language: 'ru', content: 'Синоним' }]);
    assert.equal(fresh.comment, 'Comment & <>');
    assert.deepEqual(fresh.types, reference ? [{ kind: 'reference', object: 'opaque-reference' }] : [{ kind: 'date', fractions: 'date' }]);
    assert.ok(value.panels.every(p => p.title.endsWith(': Field')));
    const dirtyNotice = ru
      ? 'В редакторе XML есть несохранённые изменения. Элемент не создан. Сохраните или отмените изменения, затем проверьте черновик.'
      : 'The XML editor has unsaved changes. The item was not created. Save or undo the changes, then recheck the draft.';
    assertDraftPanel(value, 1, locale, conflict === 'dirty' ? dirtyNotice : conflictNotice[locale], true);
    assert.equal(value.reviews[2], message(locale, 'creationDraftReady') + '\n\n' + value.reviews[0]);
    assert.equal(value.diffs.length, 2);
    assert.notEqual(value.diffs[0].uri, value.diffs[1].uri);
    assert.equal(value.diffs[1].before, bytes.toString().slice(1));
    assert.equal(value.diffs[1].after, creationPreview(bytes, value.plans[1]).after);
    assert.deepEqual(value.writes.map(w => w.prepared), value.plans.slice(reference ? 0 : 1).map(p => p.prepared));
    assert.equal(value.creation.documents.size, 0);
    assert.equal(value.tabs.length, 0);
  });
}

for (const cancel of ['close', 'cancel', 'fresh']) test(`cancel ${cancel} after conflict releases the wizard without publishing`, async t => {
  const value = await draftWizard(t, { ...dateOptions, async panel(_panel, n) {
    if (n === 1) { await writeFile(value.file, external); return 'accept'; }
    if (n === 2) {
      await value.run(); // The same wizard stays busy while waiting for the decision.
      return cancel === 'fresh' ? 'accept' : cancel;
    }
    return 'cancel';
  } });
  assert.equal(await value.run(), undefined);
  assert.equal(value.requests.length, cancel === 'fresh' ? 2 : 1);
  assert.equal(value.schemas.length, value.requests.length);
  assert.equal(value.writes.length, 0);
  assert.match(value.messages[0], /Сначала завершите/);
  assert.equal(value.creation.active, undefined);
  assert.deepEqual(await readFile(value.file), external);
});

for (const locale of ['ru-RU', 'en-US']) for (const [name, options, change, expected, ...args] of [
  ['kind', dateOptions, s => { s.kinds = ['resource']; }, 'creationUnsupported'],
  ['resource', { registerSchema: accumulationResourceSchema(), initialKind: 'resource' },
    s => { s.kinds = ['dimension']; s.kindOptions = [option('dimension')]; }, 'creationResourceUnavailable'],
  ['dimension', { registerSchema: { ...accumulationResourceSchema(false), writable: true, kinds: ['dimension'],
    kindOptions: [option('dimension')], references: schema().references }, initialKind: 'dimension' },
    s => { s.kinds = ['resource']; s.kindOptions = [option('resource')]; }, 'creationDimensionUnavailable'],
  ['locked', dateOptions, s => { s.writable = false; }, 'propertyLocked'],
  ['primitive', dateOptions, s => { s.capabilities.primitiveTypes = []; }, 'creationDraftType'],
  ['fractions', dateOptions, s => { s.capabilities.dateFractions = [datePart('dateTime')]; }, 'creationDraftDate'],
  ['reference', { ...dateOptions, referenceObject: 'opaque-reference' }, s => s.references.shift(), 'creationDraftReference'],
  ['group', { register: true, compositeGroup: true }, s => { s.capabilities.sameFamilyReferenceCombinations = []; }, 'creationDraftType'],
  ['singleOnly', { composite: true }, s => { s.capabilities.primitiveTypes[0].singleOnly = true; }, 'creationDraftType'],
  ['name', dateOptions, s => { s.capabilities.limits.nameUtf16Max = 3; }, 'creationNameLength', '3'],
  ['language', { inputs: ['Field', 'Alias', ''] }, s => { s.languages = []; }, 'creationDraftLanguage'],
  ['length', { primitiveTypes: [{ kind: 'string', length: 10, fixed: false }], inputs: ['Field', '120', '', ''] },
    s => { s.capabilities.limits.stringLengthMax = 119; }, 'creationDraftType'],
  ['number profile', { register: true, primitiveTypes: [numberType(positionNumbers[0])], numberQualifiers: positionNumbers, numberProfileIndex: 1 },
    s => { s.capabilities.numberQualifiers.pop(); }, 'creationDraftType'],
]) test(`incompatible draft only offers cancel after schema changes: ${name} ${locale}`, async t => {
  const value = await draftWizard(t, { ...options, locale, refresh: change, panel(_panel, n, { setDirty }) {
    setDirty(n === 1);
    return n <= 2 ? 'accept' : 'cancel';
  } });
  assert.equal(await value.run(), undefined);
  assert.equal(value.schemas.length, 2);
  assert.equal(value.requests.length, 1);
  assert.equal(value.writes.length, 0);
  assert.equal(value.panels.length, 3);
  assertDraftPanel(value, 2, locale, message(locale, expected, ...args));
  assert.deepEqual(await readFile(value.file), original);
});

for (const stage of ['schema', 'echo', 'output', 'invalid type', 'still dirty', 'read only', 'stale generation']) {
  test(`recheck fails closed: ${stage}`, async t => {
    const value = await draftWizard(t, { ...dateOptions,
      refresh(s) { if (stage === 'schema') s.owner = 'other'; },
      preview(plan, n) {
        if (n === 1) throw new ExplorerError('requestFailed', 'stale_generation');
        if (stage === 'echo') plan.prepared.request.comment = 'tampered';
        if (stage === 'output') plan.prepared.expectedOutputSnapshot = hash('tampered');
        if (stage === 'invalid type') throw new ExplorerError('requestFailed', 'creation_invalid', { field: 'types' });
        if (stage === 'stale generation') throw new ExplorerError('sourceChanged');
      },
      panel(_panel, n, { setDirty }) {
        if (stage === 'still dirty') setDirty(true);
        if (stage === 'read only') value.creation.readOnly = () => true;
        return n === 1 ? 'accept' : 'cancel';
      },
    });
    assert.equal(await value.run(), undefined);
    assert.equal(value.schemas.length, 2);
    assert.equal(value.requests.length, stage === 'schema' ? 1 : 2);
    assert.ok(value.panels.every(panel => !panel.source));
    if (stage === 'invalid type') assert.equal(value.panels[1].accept, null);
    if (stage === 'still dirty') assert.match(value.reviews[1], /несохранённые/);
    assert.equal(value.writes.length, 0);
  });
}

for (const outcome of ['sourceChanged', 'timeout', 'connectionLost', 'bad acknowledgement', 'creation_committed_refresh_required']) {
  test(`no draft retry after dispatched create: ${outcome}`, async t => {
    const value = await draftWizard(t, { ...dateOptions, commit() {
      if (outcome === 'creation_committed_refresh_required') throw new ExplorerError('requestFailed', outcome);
      if (outcome === 'bad acknowledgement') return { changed: true, objectId: 'other' };
      throw new ExplorerError(outcome);
    } });
    assert.equal(await value.run(), undefined);
    assert.equal(value.writes.length, 1);
    assert.equal(value.panels.length, 1);
    assert.equal(value.requests.length, 1);
    assert.match(value.messages[0], outcome === 'creation_committed_refresh_required' ? /Объект записан/ : /не подтверждён/);
  });
}

for (const locale of ['ru-RU', 'en-US']) for (const [reason, error, expected] of [
  ['owner removed', new ExplorerError('sourceMissing', 'unknown_object', { objectId: 'information-register:Codes' }), 'creationDraftOwner'],
  ['owner unsupported', new ExplorerError('requestFailed', 'creation_unsupported_owner'), 'creationUnsupported'],
  ['reference removed', new ExplorerError('requestFailed', 'creation_invalid', { field: 'types', reason: 'unknown_reference' }), 'creationDraftReference'],
  ['type unsupported', new ExplorerError('requestFailed', 'creation_invalid', { field: 'types', reason: 'unsupported_type' }), 'creationDraftType'],
]) test(`rejected create only offers cancel: ${reason} ${locale}`, async t => {
  const value = await draftWizard(t, { ...dateOptions, locale, referenceObject: 'opaque-reference', commit() { throw error; } });
  assert.equal(await value.run(), undefined);
  assert.deepEqual(value.panels.map(panel => panel.accept), [locale === 'ru-RU' ? 'Создать' : 'Create', null]);
  assertDraftPanel(value, 1, locale, message(locale, expected));
  assert.equal(value.requests.length, 1);
  assert.deepEqual(value.writes, [{ prepared: value.plans[0].prepared }]);
  assert.deepEqual(await readFile(value.file), original);
});

test('a stale generation on create requires a new plan, a subsequent lost reply ends the wizard', async t => {
  const offered = schema();
  offered.owner = 'information-register:Codes';
  offered.kinds = ['attribute'];
  const value = await draftWizard(t, { register: true, kind: 'attribute', initialKind: 'attribute', offered,
    panel(_panel, n) { return n <= 3 ? 'accept' : 'cancel'; },
    preview(plan, n) { plan.prepared.identity.uuid += '-' + n; },
    commit(n) { throw n === 1 ? new ExplorerError('requestFailed', 'stale_generation') : new ExplorerError('connectionLost'); },
  });
  assert.equal(await value.run(), undefined);
  assert.deepEqual(value.panels.map(panel => panel.accept), ['Создать', 'Проверить черновик', 'Создать']);
  assert.deepEqual(value.schemas, [{ owner: offered.owner, kind: 'attribute' }]);
  assert.equal(value.plans.length, 2);
  assert.deepEqual(value.writes.map(w => w.prepared), value.plans.map(p => p.prepared));
  assert.match(value.messages[0], /не подтверждён/);
});

for (const stage of ['stale', 'dispose', 'trust', 'session', 'root', 'inactive', 'reopen', 'project', 'during schema', 'during preview']) {
  test(`draft is confined to the live wizard: ${stage}`, async t => {
    let aborted;
    const value = await draftWizard(t, { ...dateOptions,
      refresh(_schema, signal) { if (stage === 'during schema') { value.creation.dispose(); aborted = signal.aborted; } },
      preview(_plan, n, signal) { if (stage === 'during preview' && n === 2) { value.creation.stale(); aborted = signal.aborted; } },
      panel(_panel, n, { setDirty }) {
        setDirty(n === 1);
        if (n === 2) {
          if (stage === 'stale') value.creation.stale();
          if (stage === 'dispose') value.creation.dispose();
          if (stage === 'trust') value.api.workspace.isTrusted = false;
          if (stage === 'session') value.tree.session.sessionId = 's2';
          if (stage === 'root') value.project.info.root.objectId = 'configuration:Other';
          if (stage === 'inactive') value.project.info.activity = { enabled: false };
          if (stage === 'reopen') value.project.info.requiresReopen = true;
          if (stage === 'project') value.tree.projects = [];
        }
        return 'accept';
      },
    });
    assert.equal(await value.run(), undefined);
    assert.equal(value.panels.length, 2);
    assert.equal(value.schemas.length, stage.startsWith('during') ? 2 : 1);
    assert.equal(value.requests.length, stage === 'during preview' ? 2 : 1);
    if (stage.startsWith('during')) assert.equal(aborted, true);
    assert.equal(value.writes.length, 0);
  });
}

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

test('large Document dimension capability only accepts the bounded register dimension wire shape', () => {
  const value=schema();
  const id='information-register:Large';
  value.owner=id; value.kinds=['dimension']; value.kindOptions=[option('dimension')];
  value.capabilities.sameFamilyReferenceCombinations=[{kind:'Document',minMembers:2,maxMembers:143,caption:caption('Document')}];
  assert.equal(creationSchema(value,id).capabilities.sameFamilyReferenceCombinations[0].maxMembers,143);
  value.capabilities.sameFamilyReferenceCombinations[0].maxMembers=144;
  assert.throws(()=>creationSchema(value,id),{code:'protocolInvalid'});
  value.capabilities.sameFamilyReferenceCombinations[0].maxMembers=143;
  value.kinds=['resource'];
  assert.throws(()=>creationSchema(value,id),{code:'protocolInvalid'});
  value.kinds=['dimension'];value.capabilities.sameFamilyReferenceCombinations[0].kind='Catalog';
  assert.throws(()=>creationSchema(value,id),{code:'protocolInvalid'});
});

test('mixed group is optional and rejects insufficient or duplicate families', () => {
  const value=schema();
  assert.equal(creationSchema(value,owner).capabilities.mixedReferenceCombinations,undefined);
  const valid={kinds:['Catalog','Document'],minMembers:2,maxMembers:5,caption:caption('Catalog and Document')};
  value.capabilities.mixedReferenceCombinations=[valid];
  assert.deepEqual(creationSchema(value,owner).capabilities.mixedReferenceCombinations,[valid]);
  for(const invalid of [[{...valid,kinds:['Catalog']}],[{...valid,kinds:['Catalog','Catalog']}],
    [{...valid,minMembers:1}],[{...valid,maxMembers:65}],[valid,{...valid,kinds:['Document','Catalog']}]]) {
    value.capabilities.mixedReferenceCombinations=invalid;
    assert.throws(()=>creationSchema(value,owner),{code:'protocolInvalid'});
  }
});
test('mixed group retries a same-family selection and previews both families', async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,mixedGroup:true}); deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),'opaque-new-object');
  assert.deepEqual(value.requests[0].types,[{kind:'reference',object:'opaque-reference'},{kind:'reference',object:'document:C'}]);
  assert.equal(value.calls.filter(call=>call==='metadata/create').length,1);
  assert.ok(value.messages.some(text=>/2.*5/.test(text)));
});
test('mixed group cancel never previews or writes', async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,mixedGroup:true,cancel:'group'}); deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),undefined);
  assert.equal(value.requests.length,0);
  assert.equal(value.calls.includes('metadata/create'),false);
});

test('reference and bounded string capability is optional and validates profile', () => {
  const value=schema();
  assert.equal(creationSchema(value,owner).capabilities.referenceStringCombination,undefined);
  const valid={kinds:['Catalog','Enum'],minLength:1,maxLength:255,defaultLength:50,caption:caption('Reference and string')};
  value.capabilities.referenceStringCombination=valid;
  assert.throws(()=>creationSchema(value,owner),{code:'protocolInvalid'},'missing string caption');
  value.capabilities.primitiveTypes.push({key:{},default:{kind:'string',length:50,fixed:false},caption:primitiveCaptions.string});
  assert.deepEqual(creationSchema(value,owner).capabilities.referenceStringCombination,valid);
  for(const invalid of [{...valid,kinds:[]},{...valid,kinds:['Enum','Enum']},{...valid,minLength:0},
    {...valid,maxLength:0},{...valid,defaultLength:256},{...valid,defaultLength:0}]) {
    value.capabilities.referenceStringCombination=invalid;
    assert.throws(()=>creationSchema(value,owner),{code:'protocolInvalid'});
  }
});
for(const [locale,object,length] of [['ru-RU','catalog:A',1],['en-US','enum:E',255]]) test(`reference and string wizard: ${locale}`,async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,referenceStringGroup:true,referenceObject:object,locale,inputs:['НовыйРеквизит',String(length),'','']});
  deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),'opaque-new-object',JSON.stringify({calls:value.calls,messages:value.messages,requests:value.requests,reviews:value.reviews}));
  assert.deepEqual(value.requests[0].types,[{kind:'reference',object},{kind:'string',length,fixed:false}]);
  assert.equal(value.inputPrompts[1].value,'50');
  assert.ok(value.inputPrompts[1].validateInput('0'));
  assert.ok(value.inputPrompts[1].validateInput('256'));
  assert.equal(value.inputPrompts[1].validateInput('255'),undefined);
  assert.equal(value.calls.filter(call=>call==='metadata/create').length,1);
});
test('reference and string picker cancel never previews or writes', async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,referenceStringGroup:true,cancel:'group'}); deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),undefined);
  assert.equal(value.requests.length,0);
  assert.equal(value.calls.includes('metadata/create'),false);
});

test('reference and number schema requires valid range, sign and captions', () => {
  const value=schema();
  assert.equal(creationSchema(value,owner).capabilities.referenceNumberCombination,undefined);
  const valid={kinds:['Catalog'],minDigits:1,maxDigits:38,allowedSigns:[false,true],default:{digits:15,fractionDigits:5,nonNegative:false},caption:caption('Catalog and number')};
  value.capabilities.referenceNumberCombination=valid;
  assert.throws(()=>creationSchema(value,owner),{code:'protocolInvalid'},'missing numeric caption');
  value.capabilities.primitiveTypes.push({key:{},default:{kind:'number',digits:10,fractionDigits:0,nonNegative:true},caption:primitiveCaptions.number});
  assert.deepEqual(creationSchema(value,owner).capabilities.referenceNumberCombination,valid);
  for(const invalid of [{...valid,kinds:[]},{...valid,kinds:['Catalog','Catalog']},{...valid,minDigits:0},
    {...valid,maxDigits:0},{...valid,allowedSigns:[]},{...valid,allowedSigns:[true]},
    {...valid,default:{digits:3,fractionDigits:4,nonNegative:false}}]) {
    value.capabilities.referenceNumberCombination=invalid;
    assert.throws(()=>creationSchema(value,owner),{code:'protocolInvalid'});
  }
});
for(const [locale,digits,fraction,sign] of [['ru-RU',15,5,false],['en-US',38,38,true]]) test(`reference and number wizard: ${locale}`,async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,kind:'resource',referenceNumberGroup:true,nonNegative:sign,locale,inputs:['НовыйРеквизит',String(digits),String(fraction),'','']});
  deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),'opaque-new-object',JSON.stringify({calls:value.calls,messages:value.messages,requests:value.requests}));
  assert.deepEqual(value.requests[0].types,[{kind:'reference',object:'catalog:A'},{kind:'number',digits,fractionDigits:fraction,nonNegative:sign}]);
  assert.equal(value.inputPrompts[1].value,'15');
  assert.equal(value.inputPrompts[2].value,String(Math.min(5,digits)));
  assert.ok(value.inputPrompts[1].validateInput('0'));
  assert.ok(value.inputPrompts[1].validateInput('39'));
  assert.ok(value.inputPrompts[2].validateInput(String(digits+1)));
  assert.equal(value.inputPrompts[2].validateInput(String(digits)),undefined);
  assert.equal(value.calls.filter(call=>call==='metadata/create').length,1);
});
test('reference and number picker cancel never previews or writes', async t => {
  const root=await fixture(t); await writeFile(join(root,'owner.xml'),original);
  const value=harness(root,{register:true,kind:'resource',referenceNumberGroup:true,cancel:'group'}); deferCleanup(t,()=>value.creation.dispose());
  assert.equal(await value.run(),undefined); assert.equal(value.requests.length,0);
  assert.equal(value.calls.includes('metadata/create'),false);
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

const definedText = 'defined-type:SharedPrimitive', definedPair = 'opaque-pair';
const directCatalog = 'catalog:Goods', directDocument = 'document:Sale';
const ref = object => ({ kind: 'reference', object });
function attributeChoices(owner = directDocument) {
  return { ...schema(), owner, references: [
    { object: directCatalog, kind: 'Catalog', name: 'Goods', caption: caption('СправочникСсылка.Goods', 'CatalogRef.Goods') },
    { object: directDocument, kind: 'Document', name: 'Sale', caption: caption('ДокументСсылка.Sale', 'DocumentRef.Sale'), singleOnly: false },
    { object: definedText, kind: 'DefinedType', name: 'SharedPrimitive', caption: caption('Определяемый тип: SharedPrimitive', 'Defined Type: SharedPrimitive'), singleOnly: true },
    { object: definedPair, kind: 'DefinedType', name: 'SharedReference', caption: caption('Определяемый тип: SharedReference', 'Defined Type: SharedReference'), singleOnly: true },
  ] };
}

function legacyAttributeChoices() {
  const legacy = attributeChoices();
  for (const item of legacy.references) delete item.singleOnly;
  return legacy;
}

test('creation reference singleOnly is optional and strictly boolean', () => {
  const wire = attributeChoices();
  assert.deepEqual(creationSchema(wire, wire.owner).references.map(item => item.singleOnly), [undefined, false, true, true]);
  for (const invalid of [null, 'true', 1, {}]) {
    wire.references[2].singleOnly = invalid;
    assert.throws(() => creationSchema(wire, wire.owner), { code: 'protocolInvalid' });
  }
});

for (const locale of ['ru-RU', 'en-US']) {
  const warning = locale === 'ru-RU' ? 'Этот тип нельзя сочетать с другими. Выберите его отдельно.'
    : 'This type cannot be combined with others. Select it alone.';
  const removed = locale === 'ru-RU' ? /Выбранная ссылка больше недоступна/ : /The selected reference is no longer available/;
  for (const owner of [directDocument, directCatalog, directDocument + '/tabular-section:Rows', directCatalog + '/tabular-section:Rows']) {
    test(`defined type combinations retry the same picker before preview: ${owner} ${locale}`, async t => {
      const wire = attributeChoices(owner);
      const attempts = ['boolean', directCatalog, definedPair].flatMap(other => [[definedText, other], [other, definedText]]);
      const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale, inputs: ['Related', 'Alias', 'Note'],
        pickTypes(items, n) {
          assert.equal(value.requests.length, 0);
          assert.equal(value.writes.length, 0);
          assert.equal(value.inputPrompts.length, 1);
          const ids = n <= attempts.length ? attempts[n - 1] : [definedPair];
          return ids.map(id => items.find(item => (item.value.object ?? item.value.kind) === id));
        },
        preview(plan) {
          plan.prepared.definedTypeSnapshot = hash('pair');
          plan.prepared.referenceSnapshots = { [directCatalog]: hash('goods'), [directDocument]: hash('sale') };
        },
      });
      assert.equal(await value.run(), 'opaque-new-object');
      assert.deepEqual(value.messages.slice(0, -1), attempts.map(() => warning));
      assert.equal(value.picks.length, attempts.length + 1);
      assert.ok(value.pickPrompts.every(prompt => prompt.canPickMany && prompt.ignoreFocusOut && prompt.matchOnDescription
        && prompt.title === (locale === 'ru-RU' ? 'Тип' : 'Type')));
      assert.deepEqual(value.requests, [{ owner, snapshot: hash(original), kind: 'attribute', name: 'Related',
        types: [ref(definedPair)], synonyms: [{ language: 'ru', content: 'Alias' }], comment: 'Note' }]);
      assert.deepEqual(value.writes, [{ prepared: value.plans[0].prepared }]);
      assert.ok(reviewType(value).endsWith(wire.references[3].caption[locale]));
      assert.equal(hash(await readFile(value.file)), value.plans[0].prepared.expectedOutputSnapshot);
    });
  }

  for (const [wire, ids] of [
    [attributeChoices(), [definedText]], [attributeChoices(), [directCatalog, directDocument]], [legacyAttributeChoices(), [definedPair]],
  ]) test(`valid attribute choices pass through: ${ids} ${locale}`, async t => {
    const value = await draftWizard(t, { registerSchema: wire, initialKind: 'attribute', locale,
      pickTypes: items => ids.map(id => items.find(item => item.value.object === id)) });
    assert.equal(await value.run(), 'opaque-new-object');
    assert.equal(value.picks.length, 1);
    assert.equal(value.requests.length, 1);
    assert.deepEqual(value.requests[0].types, ids.map(ref));
    assert.deepEqual(value.writes, [{ prepared: value.plans[0].prepared }]);
  });

  for (const reason of ['escape', 'stale']) test(`cancel a repeated type picker without preview: ${reason} ${locale}`, async t => {
    const value = await draftWizard(t, { registerSchema: attributeChoices(), initialKind: 'attribute', locale,
      pickTypes(items, n) {
        const pair = items.find(item => item.value.object === definedPair);
        if (n === 1) return [pair, items[0]];
        if (reason === 'stale') { value.creation.stale(); return [pair]; }
      } });
    assert.equal(await value.run(), undefined);
    assert.deepEqual(value.messages, [warning]);
    assert.deepEqual(value.calls, ['metadata/creationSchema', 'input', 'pick', 'pick']);
    assert.equal(value.creation.active, undefined);
    assert.deepEqual(await readFile(value.file), original);
  });

  for (const action of ['correct', 'cancel', 'removed']) test(`legacy draft rechecked against fresh reference choices: ${action} ${locale}`, async t => {
    const value = await draftWizard(t, { registerSchema: legacyAttributeChoices(), initialKind: 'attribute', locale, inputs: ['Related', 'Alias', 'Note'],
      pickTypes(items, n) {
        const text = items.find(item => item.value.object === definedText);
        if (n === 1) return [text, items.find(item => item.value.object === directCatalog)];
        return action === 'correct' ? [text] : undefined;
      },
      preview(_plan, n) { if (n === 1) throw new ExplorerError('requestFailed', 'property_conflict'); },
      refresh(fresh) {
        fresh.references = attributeChoices().references;
        if (action === 'removed') fresh.references.shift();
      },
      panel(panel, n) { return n === 1 || panel.source ? 'accept' : 'cancel'; },
    });
    assert.equal(await value.run(), action === 'correct' ? 'opaque-new-object' : undefined);
    assert.equal(value.schemas.length, 2);
    assert.equal(value.inputPrompts.length, 3);
    assert.deepEqual(value.requests[0].types, [ref(definedText), ref(directCatalog)]);
    assert.equal(value.requests.length, action === 'correct' ? 2 : 1);
    assert.equal(value.writes.length, action === 'correct' ? 1 : 0);
    if (action === 'removed') {
      assert.equal(value.picks.length, 1);
      assert.deepEqual(value.messages, []);
      assert.match(value.reviews[1], removed);
      assert.equal(value.panels[1].accept, null);
    } else {
      assert.equal(value.picks.length, 2);
      assert.equal(value.messages[0], warning);
    }
    if (action === 'correct') {
      assert.deepEqual(value.requests[1], { ...value.requests[0], types: [ref(definedText)] });
      assert.deepEqual(value.writes[0].prepared, value.plans[1].prepared);
    } else assert.deepEqual(await readFile(value.file), original);
  });

  test(`a genuinely deleted defined type still reports unknown_reference: ${locale}`, async t => {
    const value = await draftWizard(t, { registerSchema: attributeChoices(), initialKind: 'attribute', locale, referenceObject: definedText,
      preview() { throw new ExplorerError('requestFailed', 'creation_invalid', { field: 'types', reason: 'unknown_reference' }); } });
    assert.equal(await value.run(), undefined);
    assert.match(value.reviews[0], removed);
    assert.deepEqual(value.messages, []);
    assert.equal(value.writes.length, 0);
    assert.deepEqual(await readFile(value.file), original);
  });
}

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

const characteristicTarget = 'chart-of-characteristic-types:Properties';
const characteristicCaption = caption('Значение характеристики: Properties', 'Characteristic value: Properties');
function characteristicResourceSchema() {
  const wire = schema();
  Object.assign(wire, { owner: 'information-register:Codes', kinds: ['resource'], kindOptions: [option('resource')] });
  wire.references.push({
    object: characteristicTarget, kind: 'ChartOfCharacteristicTypes', name: 'Properties',
    key: { namespace: 'http://v8.1c.ru/8.1/data/enterprise/current-config', name: 'Characteristic.Properties' },
    caption: characteristicCaption, singleOnly: true,
  });
  return wire;
}

test('a characteristic value choice must use its canonical domain and single-only identity', () => {
  const wire = characteristicResourceSchema();
  assert.ok(creationSchema(wire, wire.owner));
  for (const change of [
    ref => { ref.singleOnly = false; },
    ref => { ref.kind = 'Catalog'; },
    ref => { ref.object = 'chart-of-characteristic-types:Other'; },
    ref => { ref.key.namespace = 'unknown'; },
    ref => { ref.key.name = 'Characteristic.Other'; },
  ]) {
    const invalid = characteristicResourceSchema();
    change(invalid.references.at(-1));
    assert.throws(() => creationSchema(invalid, invalid.owner), { code: 'protocolInvalid' });
  }
});

for (const locale of ['ru-RU', 'en-US']) test(`characteristic value wizard sends the domain, not a chart reference: ${locale}`, async t => {
  const value = await draftWizard(t, { registerSchema: characteristicResourceSchema(), initialKind: 'resource', locale,
    referenceObject: characteristicTarget });
  assert.equal(await value.run(), 'opaque-new-object');
  assert.deepEqual(value.requests[0].types, [{ kind: 'characteristicValue', object: characteristicTarget }]);
  assert.deepEqual(value.writes[0].prepared.request, value.requests[0]);
  assert.ok(value.reviews[0].includes(characteristicCaption[locale]));
});
