const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');
const { connectWorkbench } = require('./query-constructor-dom.cjs');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function fileHash(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function snapshot(source, dest) {
  const hashes = {};
  for (const entry of await fs.readdir(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    hashes[path.relative(source, file)] = await fileHash(file);
  }
  if (dest) await fs.cp(source, dest, { recursive: true, force: false, errorOnExist: true });
  return hashes;
}

const xmlTab = tab => tab.input instanceof vscode.TabInputTextDiff || /\.xml$/i.test(tab.input?.uri?.path ?? '');
const tabs = () => vscode.window.tabGroups.all.flatMap(group => group.tabs);
const progressVisible = "[...document.querySelectorAll('.part.sidebar .monaco-progress-container.active')].some(x => x.getClientRects().length)";

// Observe the wizard's own RPCs. Never create a replacement plan or repeat a write.
function observe(tree, owner, onResponse) {
  const original = tree.request, calls = [], schemas = [], regular = [];
  tree.request = async function (project, method, params, ...rest) {
    const call = { method, params };
    if (method === 'metadata/creationSchema') schemas.push(call);
    if (method === 'metadata/previewObject' || method === 'metadata/applyObject') regular.push(call);
    if (method === 'metadata/previewCreate' || method === 'metadata/create') calls.push(call);
    let value;
    try { value = await original.call(this, project, method, params, ...rest); }
    catch (error) { call.error = { code: error.code, domain: error.domain }; throw error; }
    if (onResponse && (method === 'metadata/creationSchema' && params.owner === owner
      || method === 'metadata/previewCreate' && params.request.owner === owner)) await onResponse(method);
    call.value = value;
    return value;
  };
  return { calls, schemas, regular, restore() { tree.request = original; } };
}

function checkInsertion(original, updated, kind, name, type, synonym) {
  const xml = updated.toString('utf8');
  const tag = kind === 'resource' ? 'Resource' : 'Attribute';
  const added = [...xml.matchAll(new RegExp('<' + tag + '\\b[^>]*>[\\s\\S]*?</' + tag + '>', 'g'))]
    .filter(match => match[0].includes('<Name>' + name + '</Name>'));
  assert.equal(added.length, 1);
  const [{ index, 0: block }] = added;
  const uuid = block.match(/^<(?:Attribute|Resource) uuid="([0-9a-f-]{36})">/)?.[1];
  assert.ok(uuid && !original.includes(uuid), 'fresh ' + tag + ' UUID');
  assert.deepEqual(block.replace(/>\s+</g, '><').match(/<Type>.*?<\/Type>/g), [type]);
  assert.deepEqual(block.match(/<Indexing>.*?<\/Indexing>/g), ['<Indexing>DontIndex</Indexing>']);
  if (kind === 'attribute') assert.deepEqual(block.match(/<FillChecking>.*?<\/FillChecking>/g), ['<FillChecking>DontCheck</FillChecking>']);
  if (!type.includes('<v8:TypeSet>')) assert.doesNotMatch(block, /TypeSet/);
  if (synonym) {
    const content = synonym.replaceAll('&', '&amp;');
    assert.ok(block.replace(/>\s+</g, '><').includes(
      '<Synonym><v8:item><v8:lang>ru</v8:lang><v8:content>' + content + '</v8:content></v8:item></Synonym>'));
  }
  // Only indentation adjacent to the insertion may be new. Do not normalize old bytes.
  const start = Buffer.byteLength(xml.slice(0, index));
  const size = updated.length - original.length;
  const extra = size - Buffer.byteLength(block);
  assert.ok(extra >= 0 && extra <= (xml.slice(0, index).match(/\s*$/)[0].length
    + xml.slice(index + block.length).match(/^\s*/)[0].length));
  for (let offset = start; offset >= start - extra; offset--) {
    if (updated.subarray(offset, offset + size).toString().trim() === block
      && Buffer.concat([updated.subarray(0, offset), updated.subarray(offset + size)]).equals(original)) return uuid;
  }
  assert.fail('previous owner bytes changed outside the inserted field');
}

// Keep the old suites strict about their own types. Allow an extra Number
// only with the server's exact choices, tested in the number suite.
exports.checkPriorPrimitives = (caps, expected, supportsBoolean) => {
  const actual = caps.primitiveTypes.map(type => type.default.kind);
  const types = [...expected];
  if (supportsBoolean && actual.includes('boolean')) types.splice(1, 0, 'boolean');
  if (caps.numberQualifiers?.length) types.splice(1, 0, 'number');
  assert.deepEqual(actual, types);
};

// run-host installs the VSIX and verifies its runtime before starting this suite.
exports.runPeriodic = async ({ inspect, choose, name: defaultName = 'НовоеПоле', delay, guard, useMenu = false }) => {
  const { source, root, owners, controls, length, created: previous } = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const scenario = process.env.ESKA_CREATE_MODE ?? 'apply';
  const staleReference = scenario === 'stale';
  const mode = staleReference || scenario === 'unsaved' ? 'guard' : scenario === 'readonly' ? 'baseline' : scenario;
  assert.ok(['baseline', 'cancel', 'apply'].includes(mode) || (mode === 'guard' && guard));
  const dest = process.env.ESKA_SCREENSHOT_DIR;
  const reopen = process.env.ESKA_HOST_RUN === '1';
  if (reopen) assert.equal(mode, 'apply');
  const manifest = path.join(root, 'eska.toml');
  const manifestSha256 = await fileHash(manifest);
  const before = await snapshot(source, dest && !reopen && path.join(dest, 'before'));
  const expected = { ...before };
  const extension = vscode.extensions.getExtension('1c-tooling.eska-explorer');
  if (process.env.ESKA_TEST_VSIX)
    assert.equal(path.dirname(extension.extensionPath), path.resolve(root, '../extensions'));
  const app = await extension.activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await until(() => app.connection.state.kind === 'ready' && !app.support.loading, 'ready tree');
  const executable = app.connection.state.target.executable;
  assert.equal(executable, process.env.ESKA_TEST_BINARY);
  const backendPid = app.connection.child.pid;
  const binarySha256 = await fileHash(executable);
  if (process.platform === 'linux')
    assert.equal(await fs.readlink('/proc/' + backendPid + '/exe'), await fs.realpath(executable));
  const client = await connectWorkbench(until);
  const ru = vscode.env.language.startsWith('ru');
  if (process.env.ESKA_HOST_LOCALE) assert.equal(vscode.env.language.split('-')[0], process.env.ESKA_HOST_LOCALE);
  const locale = ru ? 'ru-RU' : 'en-US';
  const title = () => client.evaluate("document.activeElement?.matches('.quick-input-widget input') && document.querySelector('.quick-input-title')?.textContent.trim()");
  const labels = () => client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].filter(row=>row.getClientRects().length).map(row=>row.innerText.trim())");
  const prompt = label => until(async () => await title() === label, 'native prompt ' + label);
  const cases = [], checks = [];
  const notifications = [];
  const listener = app.connection.onNotification((method, params) => {
    if (method === 'metadata/changed') notifications.push(params);
  });
  let current, name, evidenceName, review, trace, editingOwner, comparing = false;
  const unexpectedXml = [];
  const unrequestedXml = tab => xmlTab(tab) && (!editingOwner || tab.input?.uri?.fsPath !== editingOwner);
  const watcher = vscode.window.tabGroups.onDidChangeTabs(event => {
    for (const tab of event.opened) if (unrequestedXml(tab) && !comparing) unexpectedXml.push(tab.label);
  });
  const noXml = () => {
    assert.deepEqual(unexpectedXml, [], 'XML opened without an explicit request');
    assert.ok(!tabs().some(unrequestedXml), 'unexpected XML tab');
  };
  async function shot(stage) {
    if (!dest) return;
    await new Promise(resolve => setTimeout(resolve, 260));
    await client.screenshot(path.join(dest, evidenceName + '-' + stage + '.png'));
  }
  async function checkCard(result, typeLabel) {
    const { ownerName } = result;
    const card = await frame({ selector: 'body[aria-busy="false"] #items .property-name', state: {} });
    try {
      result.card = await card.evaluate(`({
        owner: document.getElementById('breadcrumb').innerText,
        title: document.getElementById('title').innerText,
        properties: document.getElementById('items').innerText
      })`);
      assert.ok(result.card.owner.includes(ownerName), result.card.owner);
      assert.equal(result.card.title, result.synonym || name);
      if (typeLabel) {
        const rows = result.card.properties.split('\n');
        const index = rows.indexOf(ru ? 'Тип' : 'Type');
        assert.ok(index >= 0);
        assert.equal(rows[index + 1], typeLabel);
      }
      for (const value of [name, result.target, result.synonym].filter(Boolean)) assert.ok(result.card.properties.includes(value), value);
    } finally { card.close(); }
  }
  async function closeCard(result) {
    // Keep hidden property webviews out of the next review's frame discovery.
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (tab?.input instanceof vscode.TabInputWebview && tab.label.includes(result.synonym || name))
      await vscode.window.tabGroups.close(tab);
  }
  async function button(id) {
    await review.evaluate('document.getElementById(' + JSON.stringify(id) + ').focus()');
    await review.key(' ', 'Space', 32);
  }
  const reviewFrame = () => frame({ selector: '#source:not([hidden])', state: {} });
  async function compare(original) {
    comparing = true;
    await button('source');
    const active = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    await until(() => active() instanceof vscode.TabInputTextDiff, 'explicit XML comparison');
    const diff = active();
    const read = async uri => {
      assert.equal(uri.scheme, 'eska-metadata-creation');
      // The provider strips the source BOM before opening either virtual document.
      const bom = original.subarray(0, 3).equals(Buffer.from('\uFEFF')) ? '\uFEFF' : '';
      return Buffer.from(bom + (await vscode.workspace.openTextDocument(uri)).getText());
    };
    assert.deepEqual(await read(diff.original), original);
    const preview = await read(diff.modified);
    if (dest) await fs.writeFile(path.join(dest, evidenceName + '-preview.xml'), preview);
    await shot('05-xml');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    review.close();
    review = await reviewFrame();
    comparing = false;
    noXml();
    return preview;
  }
  try {
    await client.focus();
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await vscode.commands.executeCommand('eska.explorer.projects.focus');
    await client.evaluate(`for (const panel of document.querySelectorAll('.part.sidebar .pane-header[aria-expanded=true]'))
      if (!panel.textContent.includes('ESKA')) panel.click()`);
    for (current of owners) {
      const { ownerName, kind = 'attribute' } = current;
      name = current.field ?? defaultName;
      evidenceName = current.field ? ownerName + '-' + name : ownerName;
      const id = 'information-register:' + ownerName;
      const relative = path.join('InformationRegisters', ownerName + '.xml');
      const file = path.join(source, relative);
      const original = await fs.readFile(file);
      // Another field of this owner may already have been committed in the same window.
      assert.equal(digest(original), expected[relative]);
      const project = (await app.getChildren()).find(e => e.node);
      const registers = (await app.getChildren(project)).find(e => e.node?.id.collection?.metadataKind === 'information-register');
      const owner = (await app.getChildren(registers)).find(e => e.node?.id.objectId === id);
      assert.ok(owner, id);
      const collection = (await app.getChildren(owner)).find(e => e.node?.id.collection?.metadataKind === kind);
      assert.ok(collection, kind + ' collection of ' + id);
      await vscode.commands.executeCommand('eska.explorer.projects.focus');
      await app.expandRootForReveal(app.tree, owner.project);
      await app.revealInView(app.tree, collection, { select: true, focus: true });
      await until(() => app.view.selection[0]?.key === collection.key, 'selected ' + kind + ' of ' + id);
      assert.deepEqual(app.view.selection[0].node.id, collection.node.id);
      if (reopen) {
        // Second VS Code process, same isolated project. Never replay the creation command.
        const selected = id + '/' + kind + ':' + name;
        const prior = previous[cases.length];
        assert.equal(selected, prior.selected);
        const last = previous.findLast(item => item.selected.startsWith(id + '/'));
        assert.equal(digest(original), last.previewSha256, 'reopened the final reviewed XML');
        const entries = await app.getChildren(collection);
        const entry = entries.find(item => item.node?.id.objectId === selected);
        assert.ok(entry, selected);
        await app.revealInView(app.tree, entry, { select: true, focus: true });
        await until(() => app.view.selection[0]?.node?.id.objectId === selected, 'persisted selection');
        await vscode.commands.executeCommand('eska.explorer.properties', entry);
        const result = { ownerName, selected, synonym: prior.synonym, target: prior.target,
          siblings: entries.map(item => item.node.id.objectId), afterSha256: digest(original) };
        await checkCard(result);
        if (prior.card) assert.deepEqual(result.card, prior.card);
        await shot('07-reopened');
        await closeCard(result);
        cases.push(result);
        continue;
      }
      const schemaRequest = kind === 'resource' ? { owner: id } : { owner: id, kind };
      const schema = await app.tree.request(owner.project, 'metadata/creationSchema', schemaRequest);
      const { primitiveTypes, fieldCaptions } = schema.capabilities;
      const primitives = primitiveTypes.map(type => type.default.kind);
      const references = schema.references.map(ref => ref.caption[locale]);
      const result = { ...current, primitives, references, beforeSha256: digest(original) };
      assert.equal(schema.snapshot, result.beforeSha256);
      if (inspect) await inspect({ app, project: owner.project, controls, schema, result, mode, checks, client });
      noXml();
      await shot('01-tree');
      const eventStart = notifications.length;
      // Hold genuine responses only in designated progress checks.
      trace = observe(app.tree, id, async method => {
        const legacy = ownerName === 'Legacy' && method === 'metadata/creationSchema';
        if (!legacy && !delay?.(mode, ownerName, method)) return;
        await until(() => client.evaluate(progressVisible), 'tree progress during ' + method);
        // The container can become active before the workbench paints its delayed badge.
        if (!legacy) await until(() => client.evaluate(`[...document.querySelectorAll('.activitybar .progress-badge')]
          .some(x => x.getClientRects().length)`), 'visible activity badge during ' + method);
        await shot(legacy ? '01-progress' : 'progress-' + method.split('/')[1]);
        (result.progressMethods ??= []).push(method);
        result.progressObserved = true;
      });
      const started = performance.now();
      let pending;
      if (useMenu) {
        const action = await require('./metadata-tree-menu.cjs').treeAction(app, client, collection, 'create', evidenceName + '-menu');
        result.menu = action.labels;
        pending = action.pending;
      } else {
        // No explicit command argument: the command must honor the selected collection.
        pending = vscode.commands.executeCommand('eska.explorer.createObject');
      }
      const choice = await choose({ client, title, labels, prompt, shot, locale, ru, mode, name, length,
        result, fieldCaptions, schema, started });
      assert.equal(Boolean(choice), mode !== 'baseline');
      assert.deepEqual(trace.schemas, [{ method: 'metadata/creationSchema', params: schemaRequest, value: schema }]);
      result.schemaRequest = trace.schemas[0].params;
      let verifyGuard, guarded = relative;
      if (choice) {
        const { reviewType, type, synonym } = choice;
        await prompt(fieldCaptions.synonym[locale]);
        if (synonym) await client.submitInput(synonym);
        else await client.key('Enter', 'Enter', 13);
        await prompt(fieldCaptions.comment[locale]);
        await client.key('Enter', 'Enter', 13);
        review = await reviewFrame();
        const text = key => review.evaluate('document.getElementById(' + JSON.stringify(key) + ').textContent');
        assert.equal(await text('title'), schema.kindOptions.find(item => item.value === kind).caption[locale] + ': ' + name);
        assert.equal(await text('source'), ru ? 'Сравнить XML' : 'Compare XML');
        assert.equal(await text('accept'), ru ? 'Создать' : 'Create');
        assert.equal(await text('cancel'), ru ? 'Отмена' : 'Cancel');
        result.review = await text('changes');
        assert.deepEqual(trace.calls.map(call => call.method), ['metadata/previewCreate']);
        const plan = trace.calls[0].value;
        assert.equal(plan.prepared.request.owner, id);
        assert.equal(plan.prepared.request.kind, kind);
        assert.deepEqual(plan.prepared.request, trace.calls[0].params.request);
        assert.equal(plan.prepared.request.snapshot, result.beforeSha256);
        if (choice.types) assert.deepEqual(plan.prepared.request.types, choice.types);
        if (choice.referenceFile) {
          const [{ object }] = choice.types;
          assert.deepEqual(plan.prepared.request.synonyms, synonym ? [{ language: 'ru', content: synonym }] : []);
          if (choice.members) {
            assert.equal(plan.prepared.definedTypeSnapshot, before[choice.referenceFile]);
            assert.deepEqual(plan.prepared.referenceSnapshots, Object.fromEntries(
              Object.entries(choice.members).map(([member, file]) => [member, before[file]])));
          } else {
            assert.deepEqual(plan.prepared.referenceSnapshots, { [object]: before[choice.referenceFile] });
            assert.equal(plan.prepared.definedTypeSnapshot, undefined);
          }
          result.targetSha256 = before[choice.referenceFile];
        }
        assert.equal(result.review.split('\n')[0], (ru ? 'Владелец: ' : 'Owner: ') + ownerName);
        if (synonym) assert.equal(result.review.split('\n').at(-1), fieldCaptions.synonym[locale] + ' (ru): ' + synonym);
        assert.deepEqual(result.review.split('\n').filter(line => /^(Тип|Type):/.test(line)), [reviewType]);
        assert.doesNotMatch(result.review, /<|\.xml|xs:string|TypeSet/);
        noXml();
        assert.deepEqual(await fs.readFile(file), original);
        await shot('04-review');
        if (mode === 'apply' || choice.compare) {
          const preview = await compare(original);
          const [edit] = plan.changes;
          assert.equal(plan.changes.length, 1);
          assert.equal(edit.range.start, edit.range.end);
          assert.deepEqual(preview, Buffer.concat([original.subarray(0, edit.range.start),
            Buffer.from(edit.replacement), original.subarray(edit.range.end)]));
          assert.equal(await text('changes'), result.review);
          result.uuid = checkInsertion(original, preview, kind, name, type, synonym);
          result.previewSha256 = digest(preview);
          assert.equal(result.uuid, plan.prepared.identity.uuid);
          assert.equal(result.previewSha256, plan.prepared.expectedOutputSnapshot);
        }
        assert.deepEqual(await fs.readFile(file), original);
        if (mode === 'guard') {
          // A stale reference is rejected at commit. A dirty owner is caught locally.
          if (staleReference) guarded = choice.staleFile ?? choice.referenceFile;
          const target = path.join(source, guarded);
          const bytes = await fs.readFile(target);
          assert.equal(digest(bytes), before[guarded]);
          // Explicitly open the test buffer beside the review. VS Code may otherwise
          // reveal a hidden document when the workspace edit makes it dirty.
          if (scenario === 'unsaved') {
            editingOwner = file;
            await vscode.window.showTextDocument(vscode.Uri.file(file),
              { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, preview: false });
          }
          verifyGuard = await guard({ file: target, result, original: bytes, client, ru,
            reviewTitle: await text('title'), reviewDetail: result.review,
            dirty: scenario === 'unsaved' || (scenario === 'guard' && cases.length === 1) });
          if (dest && staleReference) await fs.copyFile(target, path.join(dest, 'external.xml'));
        }
        await button(mode === 'cancel' ? 'cancel' : 'accept');
        review.close();
        review = undefined;
      }
      if (verifyGuard) expected[guarded] = digest(await verifyGuard());
      await pending;
      assert.deepEqual(trace.schemas, [{ method: 'metadata/creationSchema', params: schemaRequest, value: schema }]);
      trace.restore();
      result.methods = trace.calls.map(call => call.method);
      const commits = mode === 'apply' || staleReference;
      assert.deepEqual(result.methods, mode === 'baseline' ? [] : commits
        ? ['metadata/previewCreate', 'metadata/create'] : ['metadata/previewCreate']);
      result.notifications = notifications.slice(eventStart);
      if (dest) await fs.writeFile(path.join(dest, evidenceName + '-rpc.json'),
        JSON.stringify([...trace.schemas, ...trace.calls, ...trace.regular], null, 2));
      if (current.readonly) {
        assert.deepEqual(trace.regular.map(call => call.method), ['metadata/previewObject', 'metadata/applyObject']);
        assert.equal(trace.regular[1].error?.domain, 'property_read_only');
      } else assert.deepEqual(trace.regular, []);
      if (commits) assert.deepEqual(trace.calls[1].params.prepared, trace.calls[0].value.prepared);
      if (staleReference) assert.equal(trace.calls[1].error?.domain, 'property_conflict');
      if (mode === 'apply') {
        const created = trace.calls[1].value;
        assert.equal(created.changed, true);
        assert.equal(created.objectId, id + '/' + kind + ':' + name);
        // The create event invalidates the owner. Its new child appears on refresh.
        assert.equal(result.notifications.filter(event => event.projectId === owner.project.info.projectId
          && event.sessionId === created.sessionId && event.eventSequence === created.eventSequence
          && event.affected.includes(id)).length, 1, JSON.stringify(result.notifications));
        assert.equal(trace.calls[1].value.snapshot, result.previewSha256);
        assert.equal(trace.calls[1].value.uuid, result.uuid);
      }
      trace = undefined;
      await until(async () => !app.support.loading && !(await title()) && !await client.evaluate(progressVisible),
        'no pending prompt or tree progress');
      result.progressSettled = true;
      noXml();
      const after = await fs.readFile(file);
      result.afterSha256 = digest(after);
      if (mode !== 'apply') {
        assert.equal(result.afterSha256, expected[relative]);
        assert.ok(!result.notifications.some(event => event.affected.includes(id + '/' + kind + ':' + name)));
        if (mode !== 'guard') assert.equal(app.view.selection[0]?.key, collection.key);
      } else {
        assert.equal(result.afterSha256, result.previewSha256, 'exact reviewed bytes');
        const created = id + '/' + kind + ':' + name;
        await until(() => app.view.selection[0]?.node?.id.objectId === created, 'created attribute selected');
        result.selected = created;
        expected[relative] = result.afterSha256;
        if (current.field) {
          const entries = await app.getChildren(collection);
          result.siblings = entries.map(entry => entry.node.id.objectId);
          for (const field of [...cases, result].filter(item => item.ownerName === ownerName))
            assert.equal(result.siblings.filter(item => item === field.selected).length, 1);
        }
        if (result.target || choice.card || choice.typeLabel) await checkCard(result, choice.typeLabel);
      }
      await shot('06-after');
      if (scenario === 'unsaved') {
        const editor = vscode.window.visibleTextEditors.find(item => item.document.uri.fsPath === editingOwner);
        assert.ok(editor, 'unsaved owner is still visible');
        assert.ok(editor.document.isDirty);
        assert.equal(editor.document.getText(), result.bufferBefore);
        await vscode.window.showTextDocument(editor.document, editor.viewColumn);
        const end = editor.document.positionAt(result.bufferAfter.length);
        editor.revealRange(new vscode.Range(end, end));
        await shot('06-dirty');
        assert.equal(vscode.window.activeTextEditor?.document, editor.document);
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        editingOwner = undefined;
      }
      if (mode === 'apply') await closeCard(result);
      cases.push(result);
    }
    const after = await snapshot(source, dest && !reopen && path.join(dest, 'after'));
    assert.deepEqual(after, expected);
    assert.equal(await fileHash(manifest), manifestSha256);
    assert.equal(app.connection.child.pid, backendPid);
    const result = { passed: true, locale: vscode.env.language, vscode: vscode.version, explorer: extension.packageJSON.version,
      executable, backendPid, binarySha256, manifestSha256, mode, reopen, length, before, after, unexpectedXml, cases, checks };
    await fs.writeFile(path.join(root, 'host-result.json'), JSON.stringify(result));
  } catch (error) {
    if (current) await shot('failure').catch(() => {});
    error.message += ' ' + JSON.stringify({ current, selection: app.view.selection[0]?.node?.id, title: await title(), labels: await labels() });
    throw error;
  } finally {
    listener.dispose();
    trace?.restore();
    watcher.dispose();
    review?.close();
    client.close();
  }
};
