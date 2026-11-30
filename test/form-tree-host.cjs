const assert = require('node:assert/strict');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { connectWorkbench } = require('./query-constructor-dom.cjs');
const { sameSourcePath, until } = require('./webview-host.cjs');

exports.run = async function () {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const extension = vscode.extensions.all.find(item => item.packageJSON.name === 'eska-explorer');
  const explorer = await extension.activate();
  await vscode.workspace.getConfiguration('workbench.tree').update('expandMode', 'singleClick', vscode.ConfigurationTarget.Global);
  await vscode.workspace.getConfiguration('workbench.list').update('openMode', 'singleClick', vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand('eska.explorer.connect');

  await until(() => explorer.connection.state.kind === 'ready', 'backend ready');
  const root = (await explorer.getChildren()).find(row => row.node && !row.node.parent);
  assert.ok(root);
  const common = (await explorer.getChildren(root)).find(row => row.node?.label.translations?.['ru-RU'] === 'Общие');
  assert.ok(common);
  const forms = (await explorer.getChildren(common)).find(row => row.node?.id.collection?.metadataKind === 'common-form');
  assert.ok(forms);
  const parent = (await explorer.getChildren(forms)).find(row => explorer.getTreeItem(row).label === 'Preview');
  assert.ok(parent);
  const children = await explorer.getChildren(parent);
  const formSource = children.find(row => row.target === 'form');
  const moduleSource = children.find(row => row.target === 'form-module');
  assert.ok(formSource && moduleSource);
  const form = explorer.getTreeItem(formSource);
  const module = explorer.getTreeItem(moduleSource);
  assert.equal(explorer.getTreeItem(parent).command, undefined);
  assert.equal(explorer.getTreeItem(parent).collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
  assert.notEqual(form.contextValue, module.contextValue);
  await vscode.commands.executeCommand('eska.explorer.projects.focus');
  await explorer.view.reveal(parent, { select: false, focus: false });

  const workbench = await connectWorkbench(until);
  try {
    await workbench.focus();
    const row = (label, scroll = false) => workbench.evaluate(`(() => {
      const name = [...document.querySelectorAll('.customview-tree .monaco-list-row .label-name')]
        .find(node => node.textContent === ${JSON.stringify(label)});
      if (!name) return null;
      if (${scroll}) name.scrollIntoView({ block: 'nearest' });
      const rect = name.getBoundingClientRect();
      const x = rect.left + Math.min(10, rect.width / 2);
      const y = rect.top + rect.height / 2;
      const row = name.closest('.monaco-list-row');
      return { x, y, expanded: row.getAttribute('aria-expanded'),
        visible: row.contains(document.elementFromPoint(x, y)) };
    })()`);
    const click = async label => {
      await row(label, true);
      await until(async () => (await row(label))?.visible, `visible label ${label}`);
      const { x, y } = await row(label);
      await workbench.movePointer(x, y);
      await workbench.click(x, y);
    };
    await until(async () => (await row('Preview'))?.expanded === 'false', 'collapsed form node');
    await click('Preview');
    await until(async () => (await row('Preview'))?.expanded === 'true' && await row(form.label) && await row(module.label), 'form and module revealed by label click');
    assert.equal(explorer.formPreview.views.size, 0);
    await click('Preview');
    await until(async () => (await row('Preview'))?.expanded === 'false' && !await row(form.label), 'form collapsed by label click');
    assert.equal(explorer.formPreview.views.size, 0);
    await click('Preview');
    await until(() => row(module.label), 'form reopened');
    await click(module.label);
    await until(() => {
      const opened = vscode.window.activeTextEditor?.document.uri.fsPath;
      return opened && sameSourcePath(opened, fixture.form.module);
    }, 'module opened as BSL');
    assert.equal(explorer.formPreview.views.size, 0);
    await click(form.label);
    await until(() => [...explorer.formPreview.views.values()].some(view => sameSourcePath(view.path, fixture.form.path) && view.phase === 'ready'), 'form preview ready');
    await writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true, toggle: true, module: true, preview: true }));
  } finally {
    workbench.close();
  }
};
