const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { connectWorkbench } = require('./query-constructor-dom.cjs');
const { treeAction } = require('./metadata-tree-menu.cjs');
const { frame, until } = require('./webview-host.cjs');

/** Change an unrelated descriptor after the committed object's first real lookup. */
async function createAcrossInvalidation(explorer, forms, unrelated) {
  const tree = explorer.tree, project = forms.project, request = tree.request.bind(tree);
  let committedId, applies = 0, invalidated = false;
  tree.request = async (...args) => {
    if (args[1] === 'metadata/applyObject') applies++;
    const result = await request(...args);
    if (args[1] === 'metadata/applyObject') committedId = result.objectId;
    if (committedId && !invalidated && args[1] === 'metadata/reveal' && args[2]?.objectId === committedId) {
      invalidated = true;
      const old = await fs.readFile(unrelated, 'utf8');
      const updated = old.replace('<Comment/>', '<Comment>External edit</Comment>');
      assert.notEqual(updated, old);
      await fs.writeFile(unrelated, updated);
      await tree.refresh(project);
      assert.notEqual(project.info.generation, result.generation);
    }
    return result;
  };
  try {
    await vscode.commands.executeCommand('eska.explorer.createObject', forms);
    assert.ok(invalidated);
    assert.equal(applies, 1);
    await until(() => explorer.view.selection[0]?.node?.id?.objectId === committedId, 'exact object selected across invalidation');
  } finally { tree.request = request; }
}

/** Public commands, native review webviews and real metadata publication use an isolated host. */
exports.run = async function () {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  await fs.mkdir(path.join(fixture.source, 'Ext'), { recursive: true });
  await fs.writeFile(path.join(fixture.source, 'Ext', 'ParentConfigurations.bin'), '{6,0,0,0,0,0}');
  const extension = vscode.extensions.all.find(value => value.packageJSON.name === 'eska-explorer');
  assert.ok(extension);
  const explorer = await extension.activate();
  await vscode.commands.executeCommand('eska.explorer.disconnect');
  await vscode.commands.executeCommand('eska.explorer.connect');
  await until(() => explorer.connection.state.kind === 'ready' && !explorer.support.loading, 'ready metadata tree');
  assert.equal(explorer.connection.state.metadataObjects, true);
  const roots = await explorer.getChildren();
  assert.ok(roots.every(value => !("runtimeKind" in value)));
  assert.equal((await explorer.runDebug.getChildren()).length, 6);
  const root = roots.find(value => value.node);
  await vscode.commands.executeCommand("eska.explorer.showEmptyGroups", root);
  const rootChildren = await explorer.getChildren(root);
  const common = rootChildren.find(value => value.node?.id.collection?.kind === 'common');
  const forms = (await explorer.getChildren(common)).find(value => value.node?.id.collection?.metadataKind === 'common-form');
  assert.ok(forms);
  assert.equal(explorer.getTreeItem(forms).contextValue, 'eskaMetadataGroup');
  const service = explorer.metadataObjects, originalApi = service.api, originalReview = service.review.show.bind(service.review);
  const inputs = [], errors = [], reviews = [], menus = [], applies = [];
  const dest = process.env.ESKA_SCREENSHOT_DIR;
  const locale = vscode.env.language;
  const language = locale.startsWith('ru') ? 'ru-RU' : 'en-US';
  const child = explorer.connection.child, transport = child.request;
  const executable = explorer.connection.state.target.executable;
  assert.equal(executable, process.env.ESKA_TEST_BINARY);
  if (process.platform === 'linux') assert.equal(await fs.readlink('/proc/' + child.pid + '/exe'), await fs.realpath(executable));
  const hash = createHash('sha256');
  for await (const part of createReadStream(executable)) hash.update(part);
  const binarySha256 = hash.digest('hex');
  child.request = function (method, params, ...rest) {
    if (method === 'metadata/applyObject') applies.push(params.prepared.request.operation);
    return transport.call(this, method, params, ...rest);
  };
  const client = await connectWorkbench(until);
  // A direct command invocation bypasses the row's view/item/context condition.
  const refreshButtons = async entry => {
    await vscode.commands.executeCommand('eska.explorer.projects.focus');
    const label = explorer.getTreeItem(entry).label;
    const row = `[...document.querySelectorAll('.customview-tree .monaco-list-row.selected')]
      .find(el => el.querySelector('.label-name')?.textContent.trim() === ${JSON.stringify(label)})`;
    let buttons;
    // The refresh may finish restoring its selection while we reveal a source row.
    await until(async () => {
      await explorer.revealInView(explorer.tree, entry, { select: true, focus: true });
      const point = await client.evaluate(`(() => {
        const el = ${row};
        if (!el?.getClientRects().length) return;
        const r = el.getBoundingClientRect(), x = r.left + 8, y = r.top + r.height / 2;
        if (el.contains(document.elementFromPoint(x, y))) return [x, y];
        el.scrollIntoView({ block: 'nearest' });
      })()`);
      if (!point) return false;
      await client.movePointer(...point);
      buttons = await client.evaluate(`(() => {
        const el = ${row};
        if (!el?.matches(':hover')) return;
        return [...el.querySelectorAll('.action-label.codicon-refresh')].map(button => {
          const r = button.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          return button.contains(document.elementFromPoint(x, y)) ? [x, y] : null;
        });
      })()`);
      return buttons !== undefined;
    }, 'selected and hovered row: ' + label);
    return buttons;
  };
  const menu = async (entry, operation, shot) => {
    const context = explorer.getTreeItem(entry).contextValue;
    const { pending, labels } = await treeAction(explorer, client, entry, operation, shot);
    menus.push({ operation, labels, context });
    await pending;
  };
  await client.focus();
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
  await vscode.commands.executeCommand('eska.explorer.projects.focus');
  await client.evaluate(`for (const pane of document.querySelectorAll('.part.sidebar .pane-header[aria-expanded=true]'))
    if (!pane.textContent.includes('ESKA')) pane.click()`);
  let cancel = false, duringReview;
  service.api = { Uri: vscode.Uri, ProgressLocation: vscode.ProgressLocation, CancellationTokenSource: vscode.CancellationTokenSource, workspace: vscode.workspace, window: {
    withProgress(options,task) { return vscode.window.withProgress(options,task); },
    async showInputBox(options, token) {
      const value = inputs.shift(); assert.notEqual(value, undefined, options.title);
      assert.equal(options.validateInput?.(value), undefined);
      const pending = vscode.window.showInputBox(options, token);
      await until(() => client.evaluate(`document.activeElement?.matches('.quick-input-widget input') &&
        document.querySelector('.quick-input-title')?.textContent.trim() === ${JSON.stringify(options.title)}`), options.title);
      await client.submitInput(value);
      return pending;
    },
    async showErrorMessage(message) { errors.push(message); void vscode.window.showErrorMessage(message); },
    async showInformationMessage() {},
  } };
  service.review.show = async (title, detail, accept, dismiss) => {
    const result = originalReview(title, detail, accept, dismiss);
    const dom = await frame({ state: { title } });
    try {
      const rendered = await dom.evaluate(`({detail:document.getElementById('changes').textContent,accept:document.getElementById('accept').textContent})`);
      assert.equal(rendered.detail, detail); assert.equal(rendered.accept, accept); reviews.push(rendered);
      if (dest) await dom.screenshot('review-' + reviews.length + '.png');
      await duringReview?.();
      // Acknowledge CDP evaluation before the click destroys its webview context.
      await dom.evaluate(`setTimeout(() => document.getElementById(${JSON.stringify(cancel ? 'cancel' : 'accept')}).click(), 50); true`);
      return await result;
    } finally { dom.close(); }
  };
  const descriptor = name => path.join(fixture.source, 'CommonForms', `${name}.xml`);
  try {
    for (const locale of ['en-US', 'ru-RU']) {
      await vscode.workspace.getConfiguration('eska.explorer').update('treeLanguage', locale, vscode.ConfigurationTarget.Workspace);
      await until(() => explorer.treeLanguage === locale, 'tree locale changed');
      inputs.push(locale === 'en-US' ? 'NativeForm' : 'РусскаяФорма');
      if (locale === 'ru-RU') await createAcrossInvalidation(explorer, forms, descriptor('NativeForm'));
      else await vscode.commands.executeCommand('eska.explorer.createObject', forms);
      assert.deepEqual(errors, []);
      const name = locale === 'en-US' ? 'NativeForm' : 'РусскаяФорма';
      await until(() => explorer.view.selection[0]?.node?.label?.text === name, 'created form selected');
      assert.ok(await fs.readFile(descriptor(name)));
    }
    const original = explorer.view.selection[0];
    assert.equal(original.node.label.text, 'РусскаяФорма');
    await vscode.workspace.getConfiguration('eska.explorer').update('treeLanguage', language, vscode.ConfigurationTarget.Workspace);
    await until(() => explorer.treeLanguage === language, 'match workbench locale');
    assert.equal(explorer.getTreeItem(original).contextValue, explorer.connection.state.roleRightsEditor ? 'eskaFormRoleRights' : 'eskaForm');
    await vscode.commands.executeCommand('notifications.clearAll');
    const originalXml = await fs.readFile(descriptor('РусскаяФорма'), 'utf8');
    inputs.push('ФормаДвойник');
    await menu(original, 'copy', 'form-menu');
    const captions = language === 'ru-RU' ? require('../package.nls.ru.json') : require('../package.nls.json');
    const labels = menus.at(-1).labels;
    for (const action of ['properties', 'openXml', 'openFormXml', 'copyObject', 'deleteObject']) {
      assert.ok(labels.includes(captions[action]), `${action} missing from common form menu: ${labels}`);
    }
    assert.equal(labels.includes(captions.roleRights), Boolean(explorer.connection.state.roleRightsEditor));
    assert.ok(!labels.includes(captions.previewForm), 'preview belongs to the form source row');
    assert.deepEqual(errors, []);
    await until(() => explorer.view.selection[0]?.node?.label?.text === 'ФормаДвойник', 'copy selected');
    const twin = explorer.view.selection[0];
    const copiedXml = await fs.readFile(descriptor('ФормаДвойник'), 'utf8');
    assert.notEqual(/<CommonForm uuid="([^"]+)"/.exec(copiedXml)[1], /<CommonForm uuid="([^"]+)"/.exec(originalXml)[1]);
    const formPath = name => path.join(fixture.source, 'CommonForms', name, 'Ext', 'Form.xml');
    assert.deepEqual(await fs.readFile(formPath('РусскаяФорма')), await fs.readFile(formPath('ФормаДвойник')));

    cancel = true;
    await menu(twin, 'delete', 'delete-menu');
    assert.deepEqual(applies, ['create', 'create', 'copy']);
    assert.deepEqual(await fs.readFile(descriptor('ФормаДвойник'), 'utf8'), copiedXml);
    cancel = false;
    await menu(twin, 'delete');
    assert.deepEqual(errors, []);
    await assert.rejects(fs.readFile(descriptor('ФормаДвойник')), error => error.code === 'ENOENT');
    assert.equal(await fs.readFile(descriptor('РусскаяФорма'), 'utf8'), originalXml);
    if (vscode.window.tabGroups.activeTabGroup.activeTab?.label.includes('ФормаДвойник'))
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');

    // Unsaved input created while the native review is open must not be copied or saved.
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(formPath('РусскаяФорма')));
    const saved = document.getText();
    duringReview = async () => {
      const edit = new vscode.WorkspaceEdit(); edit.insert(document.uri, document.positionAt(saved.length), '<!-- unsaved -->');
      assert.equal(await vscode.workspace.applyEdit(edit), true); assert.equal(document.isDirty, true);
    };
    inputs.push('НеЗаписывать');
    await vscode.commands.executeCommand('eska.explorer.copyObject', original);
    assert.equal(errors.length, 1); assert.match(errors[0], /несохран|unsaved/i);
    assert.equal(document.isDirty, true);
    await assert.rejects(fs.readFile(descriptor('НеЗаписывать')), error => error.code === 'ENOENT');
    assert.equal(document.getText(), saved + '<!-- unsaved -->');
    assert.deepEqual(applies, ['create', 'create', 'copy', 'delete']);
    // The workbench can suppress transient toasts when another window has focus.
    await vscode.commands.executeCommand('notifications.showList');
    await until(() => client.evaluate(`[...document.querySelectorAll('.notification-list-item-message')]
      .some(el => el.textContent.includes(${JSON.stringify(errors[0])}))`), 'unsaved copy notification');
    if (dest) await client.screenshot(path.join(dest, 'unsaved.png'));
    await vscode.commands.executeCommand('notifications.clearAll');
    duringReview = undefined;
    await vscode.window.showTextDocument(document);
    await vscode.commands.executeCommand('workbench.action.files.revert');
    assert.equal(document.isDirty, false);

    const modules = async () => {
      const group = (await explorer.getChildren(original)).find(item => item.node?.id.collection?.kind === "modules");
      assert.ok(group, "Modules collection");
      return group;
    };
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await explorer.tree.synchronizeInputs();
    // The initial empty collection can have been pruned while switching tree languages.
    const parent = explorer.tree.parent(original);
    assert.equal(parent.key, forms.key);
    const initial = await modules();
    await vscode.commands.executeCommand('eska.explorer.refresh');
    assert.ok(explorer.tree.parent(original) === parent);
    const siblings = await explorer.getChildren(parent);
    assert.ok(siblings.includes(original), 'same form after refresh: ' + JSON.stringify(siblings.map(row => row.node?.id ?? row.label)));
    const group = await modules();
    assert.equal(group, initial);
    assert.equal(explorer.getTreeItem(group).contextValue, 'eskaModulesGroup');
    await menu(group, 'create', 'modules-menu');
    const modulePath = path.join(fixture.source, 'CommonForms', 'РусскаяФорма', 'Ext', 'Form', 'Module.bsl');
    assert.equal((await fs.readFile(modulePath)).length, 0);
    await until(() => vscode.window.activeTextEditor?.document.uri.fsPath === modulePath, 'created form module opens in editor');
    const formBefore = await fs.readFile(descriptor('РусскаяФорма'));
    if (dest) await client.screenshot(path.join(dest, 'module-open.png'));
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    assert.notEqual(vscode.window.activeTextEditor?.document.uri.fsPath, modulePath);
    const buttons = await refreshButtons(original);
    assert.equal(buttons.length, 1, 'one inline refresh action on the common form');
    assert.ok(buttons[0], 'refresh action is clickable');
    let refreshed = false;
    const listener = explorer.connection.onNotification((method, params) => {
      if (method === 'metadata/changed' && params.affected?.includes(original.node.id.objectId)) refreshed = true;
    });
    try {
      await client.click(...buttons[0]);
      await until(() => refreshed, 'clicked refresh invalidates the selected form');
    } finally { listener.dispose(); }
    const rows = await explorer.getChildren(original);
    const source = rows.find(row => row.target === 'form-module');
    assert.ok(source);
    assert.ok(!rows.some(row => row.node?.id.collection?.kind === 'modules'));
    const item = explorer.getTreeItem(source);
    assert.equal(item.contextValue, 'eskaFormModuleFile');
    assert.deepEqual(await refreshButtons(source), [], 'no inline refresh on the form module');
    assert.equal(item.command.command, 'eska.explorer.openFormSource');
    await vscode.commands.executeCommand(item.command.command, ...item.command.arguments);
    await until(() => vscode.window.activeTextEditor?.document.uri.fsPath === modulePath, 'module reopens after refresh');
    if (dest) {
      await client.screenshot(path.join(dest, 'module-reopened.png'));
      await fs.cp(fixture.source, path.join(dest, 'after'), { recursive: true });
    }
    // A repeated command with the former group must not publish a second module.
    await vscode.commands.executeCommand('eska.explorer.createObject', group);
    assert.deepEqual(applies, ['create', 'create', 'copy', 'delete', 'create-module']);
    assert.equal(reviews.length, 4);
    assert.equal(errors.length, 1);
    assert.equal((await fs.readFile(modulePath)).length, 0);
    assert.deepEqual(await fs.readFile(descriptor('РусскаяФорма')), formBefore);
    assert.equal(inputs.length, 0, 'module creation never asks for an arbitrary name');
  } catch (error) {
    if (dest) await client.screenshot(path.join(dest, 'failure.png')).catch(() => {});
    throw error;
  } finally {
    child.request = transport;
    service.api = originalApi;
    service.review.show = originalReview;
    client.close();
    if (dest) await fs.writeFile(path.join(dest, 'observations.json'), JSON.stringify({ menus, reviews, applies, errors }, null, 2));
  }
  await fs.writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true, suite: 'metadata-objects',
    locale, vscode: vscode.version, executable, backendPid: child.pid, binarySha256, menus, applies,
    treeLanguages: ['en-US', 'ru-RU'], nativeReviews: reviews.length,
    checked: ['no runtime branch in Explorer', 'six actions in Run and Debug', 'collection-scoped Add', 'public create/copy/delete commands', 'real review DOM', 'form reveal', 'fresh UUID', 'payload bytes', 'cancel delete', 'dirty copy source', 'inline form refresh', 'no refresh on module', 'form module opens and reopens after refresh', 'duplicate module cannot be created'] }));
};
