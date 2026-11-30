const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { until } = require('./webview-host.cjs');

exports.run = async () => {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const explorer = await vscode.extensions.all.find(item => item.packageJSON.name === 'eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  const uri = vscode.Uri.file(fixture.form.path);
  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document, { preview: false });
  // The editor-title and file-context menus pass a Uri instead of a tree entry.
  await Promise.all([vscode.commands.executeCommand('eska.explorer.previewForm', uri),
    vscode.commands.executeCommand('eska.explorer.previewForm', uri)]);
  const service = explorer.formPreview;
  await until(() => service.views.size === 1 && [...service.views.values()][0].phase === 'ready', 'Uri command opens one ready form');
  const view = [...service.views.values()][0];
  assert.equal(path.relative(view.path, fixture.form.path), '');
  assert.ok(view.nodes.size > 1);
  await fs.writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true, uriEntry: true, views: service.views.size, nodes: view.nodes.size }));
  await explorer.shutdown();
};
