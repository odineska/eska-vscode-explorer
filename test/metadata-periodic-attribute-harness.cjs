const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');
const { connectWorkbench } = require('./query-constructor-dom.cjs');

const name = 'НовоеПоле';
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
function observe(tree, owner, onSlowSchema) {
  const original = tree.request, calls = [];
  tree.request = async function (project, method, params, ...rest) {
    const call = { method, params };
    if (method === 'metadata/previewCreate' || method === 'metadata/create') calls.push(call);
    const value = await original.call(this, project, method, params, ...rest);
    if (method === 'metadata/creationSchema' && params.owner === owner && onSlowSchema) await onSlowSchema();
    call.value = value;
    return value;
  };
  return { calls, restore() { tree.request = original; } };
}

function checkInsertion(original, updated, type, synonym) {
  const xml = updated.toString('utf8');
  const added = [...xml.matchAll(/<Attribute\b[^>]*>[\s\S]*?<\/Attribute>/g)]
    .filter(match => match[0].includes('<Name>' + name + '</Name>'));
  assert.equal(added.length, 1);
  const [{ index, 0: block }] = added;
  const uuid = block.match(/^<Attribute uuid="([0-9a-f-]{36})">/)?.[1];
  assert.ok(uuid && !original.includes(uuid), 'fresh Attribute UUID');
  assert.deepEqual(block.replace(/>\s+</g, '><').match(/<Type>.*?<\/Type>/g), [type]);
  assert.deepEqual(block.match(/<Indexing>.*?<\/Indexing>/g), ['<Indexing>DontIndex</Indexing>']);
  assert.deepEqual(block.match(/<FillChecking>.*?<\/FillChecking>/g), ['<FillChecking>DontCheck</FillChecking>']);
  assert.doesNotMatch(block, /TypeSet/);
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
  assert.fail('previous owner bytes changed outside the inserted Attribute');
}

// run-host installs the VSIX and verifies its runtime before starting this suite.
exports.runPeriodic = async ({ inspect, choose }) => {
  const { source, root, owners, controls, length } = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const mode = process.env.ESKA_CREATE_MODE ?? 'apply';
  assert.ok(['baseline', 'cancel', 'apply'].includes(mode));
  const dest = process.env.ESKA_SCREENSHOT_DIR;
  const before = await snapshot(source, dest && path.join(dest, 'before'));
  const expected = { ...before };
  const extension = vscode.extensions.getExtension('1c-tooling.eska-explorer');
  if (process.env.ESKA_TEST_VSIX)
    assert.equal(path.dirname(extension.extensionPath), path.resolve(root, '../extensions'));
  const app = await extension.activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await until(() => app.connection.state.kind === 'ready' && !app.support.loading, 'ready tree');
  const executable = app.connection.state.target.executable;
  assert.equal(executable, process.env.ESKA_TEST_BINARY);
  const binarySha256 = await fileHash(executable);
  const client = await connectWorkbench(until);
  const ru = vscode.env.language.startsWith('ru');
  const locale = ru ? 'ru-RU' : 'en-US';
  const title = () => client.evaluate("document.activeElement?.matches('.quick-input-widget input') && document.querySelector('.quick-input-title')?.textContent.trim()");
  const labels = () => client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].filter(row=>row.getClientRects().length).map(row=>row.innerText.trim())");
  const prompt = label => until(async () => await title() === label, 'native prompt ' + label);
  const cases = [], checks = [];
  let current, review, trace, comparing = false;
  const unexpectedXml = [];
  const watcher = vscode.window.tabGroups.onDidChangeTabs(event => {
    for (const tab of event.opened) if (xmlTab(tab) && !comparing) unexpectedXml.push(tab.label);
  });
  const noXml = () => {
    assert.deepEqual(unexpectedXml, [], 'XML opened without an explicit request');
    assert.ok(!tabs().some(xmlTab), 'unexpected XML tab');
  };
  async function shot(stage) {
    if (!dest) return;
    await new Promise(resolve => setTimeout(resolve, 260));
    await client.screenshot(path.join(dest, current.ownerName + '-' + stage + '.png'));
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
      return Buffer.from('\uFEFF' + (await vscode.workspace.openTextDocument(uri)).getText());
    };
    assert.deepEqual(await read(diff.original), original);
    const preview = await read(diff.modified);
    if (dest) await fs.writeFile(path.join(dest, current.ownerName + '-preview.xml'), preview);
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
      const { ownerName } = current;
      const id = 'information-register:' + ownerName;
      const relative = path.join('InformationRegisters', ownerName + '.xml');
      const file = path.join(source, relative);
      const original = await fs.readFile(file);
      assert.equal(digest(original), before[relative]);
      const project = (await app.getChildren()).find(e => e.node);
      const registers = (await app.getChildren(project)).find(e => e.node?.id.collection?.metadataKind === 'information-register');
      const owner = (await app.getChildren(registers)).find(e => e.node?.id.objectId === id);
      assert.ok(owner, id);
      const attributes = (await app.getChildren(owner)).find(e => e.node?.id.collection?.metadataKind === 'attribute');
      assert.ok(attributes, 'Attributes collection of ' + id);
      await vscode.commands.executeCommand('eska.explorer.projects.focus');
      await app.expandRootForReveal(app.tree, owner.project);
      await app.revealInView(app.tree, attributes, { select: true, focus: true });
      await until(() => app.view.selection[0]?.key === attributes.key, 'selected Attributes of ' + id);
      assert.deepEqual(app.view.selection[0].node.id, attributes.node.id);
      const schema = await app.tree.request(owner.project, 'metadata/creationSchema', { owner: id, kind: 'attribute' });
      const { primitiveTypes, fieldCaptions } = schema.capabilities;
      const primitives = primitiveTypes.map(type => type.default.kind);
      const references = schema.references.map(ref => ref.caption[locale]);
      const result = { ...current, primitives, references, beforeSha256: digest(original) };
      assert.equal(schema.snapshot, result.beforeSha256);
      if (inspect) await inspect({ app, project: owner.project, controls, schema, result, mode, checks, client });
      noXml();
      await shot('01-tree');
      // The separate legacy control holds one genuine response so a fast local
      // backend can exercise the delayed progress indicator. Matrix runs are unpaced.
      trace = observe(app.tree, id, ownerName === 'Legacy' ? async () => {
        await until(() => client.evaluate(progressVisible), 'tree progress during schema request');
        await shot('01-progress');
        result.progressObserved = true;
      } : undefined);
      // No explicit command argument: the command must honor the selected collection.
      const started = performance.now();
      const pending = vscode.commands.executeCommand('eska.explorer.createObject');
      const choice = await choose({ client, title, labels, prompt, shot, locale, ru, mode, name, length,
        result, fieldCaptions, schema, started });
      assert.equal(Boolean(choice), mode !== 'baseline');
      if (choice) {
        const { reviewType, type, synonym } = choice;
        await prompt(fieldCaptions.synonym[locale]);
        if (synonym) await client.submitInput(synonym);
        else await client.key('Enter', 'Enter', 13);
        await prompt(fieldCaptions.comment[locale]);
        await client.key('Enter', 'Enter', 13);
        review = await reviewFrame();
        const text = key => review.evaluate('document.getElementById(' + JSON.stringify(key) + ').textContent');
        assert.equal(await text('title'), (ru ? 'Реквизит: ' : 'Attribute: ') + name);
        assert.equal(await text('source'), ru ? 'Сравнить XML' : 'Compare XML');
        assert.equal(await text('accept'), ru ? 'Создать' : 'Create');
        assert.equal(await text('cancel'), ru ? 'Отмена' : 'Cancel');
        result.review = await text('changes');
        assert.deepEqual(trace.calls.map(call => call.method), ['metadata/previewCreate']);
        const plan = trace.calls[0].value;
        assert.equal(plan.prepared.request.owner, id);
        assert.equal(plan.prepared.request.snapshot, result.beforeSha256);
        if (result.target) {
          const object = 'catalog:' + result.target;
          assert.deepEqual(plan.prepared.request.types, [{ kind: 'reference', object }]);
          assert.deepEqual(plan.prepared.request.synonyms, [{ language: 'ru', content: synonym }]);
          assert.deepEqual(plan.prepared.referenceSnapshots, { [object]: before[path.join('Catalogs', result.target + '.xml')] });
          result.targetSha256 = plan.prepared.referenceSnapshots[object];
        }
        assert.equal(result.review.split('\n')[0], (ru ? 'Владелец: ' : 'Owner: ') + ownerName);
        if (synonym) assert.equal(result.review.split('\n').at(-1), fieldCaptions.synonym[locale] + ' (ru): ' + synonym);
        assert.deepEqual(result.review.split('\n').filter(line => /^(Тип|Type):/.test(line)), [reviewType]);
        assert.doesNotMatch(result.review, /<|\.xml|xs:string|TypeSet/);
        noXml();
        assert.deepEqual(await fs.readFile(file), original);
        await shot('04-review');
        if (mode === 'apply') {
          const preview = await compare(original);
          assert.equal(await text('changes'), result.review);
          result.uuid = checkInsertion(original, preview, type, synonym);
          result.previewSha256 = digest(preview);
          assert.equal(result.uuid, plan.prepared.identity.uuid);
          assert.equal(result.previewSha256, plan.prepared.expectedOutputSnapshot);
        }
        assert.deepEqual(await fs.readFile(file), original);
        await button(mode === 'apply' ? 'accept' : 'cancel');
        review.close();
        review = undefined;
      }
      await pending;
      trace.restore();
      result.methods = trace.calls.map(call => call.method);
      assert.deepEqual(result.methods, mode === 'baseline' ? [] : mode === 'cancel'
        ? ['metadata/previewCreate'] : ['metadata/previewCreate', 'metadata/create']);
      if (mode === 'apply') {
        assert.deepEqual(trace.calls[1].params.prepared, trace.calls[0].value.prepared);
        assert.equal(trace.calls[1].value.snapshot, result.previewSha256);
      }
      trace = undefined;
      await until(async () => !app.support.loading && !(await title()) && !await client.evaluate(progressVisible),
        'no pending prompt or tree progress');
      result.progressSettled = true;
      noXml();
      const after = await fs.readFile(file);
      result.afterSha256 = digest(after);
      if (mode !== 'apply') assert.deepEqual(after, original);
      else {
        assert.equal(result.afterSha256, result.previewSha256, 'exact reviewed bytes');
        const created = id + '/attribute:' + name;
        await until(() => app.view.selection[0]?.node?.id.objectId === created, 'created attribute selected');
        result.selected = created;
        expected[relative] = result.afterSha256;
        if (result.target) {
          const card = await frame({ selector: 'body[aria-busy="false"] #items .property-name', state: {} });
          try {
            result.card = await card.evaluate(`({
              owner: document.getElementById('breadcrumb').innerText,
              title: document.getElementById('title').innerText,
              properties: document.getElementById('items').innerText
            })`);
            assert.ok(result.card.owner.includes(ownerName), result.card.owner);
            assert.equal(result.card.title, result.synonym);
            for (const value of [name, result.target, result.synonym]) assert.ok(result.card.properties.includes(value), value);
          } finally { card.close(); }
        }
      }
      await shot('06-after');
      // Keep hidden property webviews out of the next review's frame discovery.
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (mode === 'apply' && tab?.input instanceof vscode.TabInputWebview && tab.label.includes(result.synonym || name))
        await vscode.window.tabGroups.close(tab);
      cases.push(result);
    }
    const after = await snapshot(source, dest && path.join(dest, 'after'));
    assert.deepEqual(after, expected);
    const result = { passed: true, locale: vscode.env.language, vscode: vscode.version, explorer: extension.packageJSON.version,
      executable, binarySha256, mode, length, before, after, unexpectedXml, cases, checks };
    await fs.writeFile(path.join(root, 'host-result.json'), JSON.stringify(result));
  } catch (error) {
    if (current) await shot('failure').catch(() => {});
    error.message += ' ' + JSON.stringify({ current, selection: app.view.selection[0]?.node?.id, title: await title(), labels: await labels() });
    throw error;
  } finally {
    trace?.restore();
    watcher.dispose();
    review?.close();
    client.close();
  }
};
