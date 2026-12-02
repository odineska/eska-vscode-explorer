const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');

const dom = (ui, action, ...args) => ui.evaluate('(' + action.toString() + ')(...' + JSON.stringify(args) + ')');

exports.run = async () => {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const file = fixture.form.path;
  await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('<ChildItems>', '<ChildItems><Table name="Rows" id="20"/>'));
  const extension = vscode.extensions.all.find(item => item.packageJSON.name === 'eska-explorer');
  const explorer = await extension.activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)), { preview: false });
  await vscode.commands.executeCommand('eska.explorer.previewForm');
  await until(() => [...explorer.formPreview.views.values()][0]?.editor?.schema?.writable, 'editable form ready');
  const view = [...explorer.formPreview.views.values()][0];
  const ui = await frame({ state: { title: view.frames.get('main').panel.title } });
  try {
    await dom(ui, () => {
      window.addEventListener('message', event => {
        if (event.data.type === 'state' && event.data.revision) globalThis.__commandSetRevision = event.data.revision;
      });
    });
    await until(() => dom(ui, () => {
      const row = [...document.querySelectorAll('[data-form-tree-node]')]
        .find(row => row.querySelector(':scope > .form-truncate')?.textContent === 'Rows');
      row?.click();
      return !!row;
    }), 'select table in structure');
    await until(() => dom(ui, () => !!document.querySelector('[data-command-set-editor]')), 'table command set ready');
    assert.equal(await dom(ui, () => document.querySelector('[data-command-set-editor]').open), false);
    await ui.screenshot('command-set-collapsed-' + vscode.env.language + '.png');
    await dom(ui, () => {
      const summary = document.querySelector('[data-command-set-editor] > summary');
      summary.scrollIntoView({ block: 'center' });
      summary.focus();
    });
    await ui.key('Enter', 'Enter', 13);
    await until(() => dom(ui, () => document.querySelector('[data-command-set-editor]').open), 'Enter opens command set');
    await dom(ui, () => {
      const details = document.querySelector('[data-command-set-editor]');
      globalThis.__commandSetNodes = { details, MoveUp: details.querySelector('[data-command-set=MoveUp]'), MoveDown: details.querySelector('[data-command-set=MoveDown]') };
    });
    const results = [];
    for (const [command, value] of [['MoveUp', 'ExcludedCommand'], ['MoveDown', 'IncludedCommand']]) {
      const previous = view.snapshot.revision;
      await dom(ui, (command, value) => {
        const select = globalThis.__commandSetNodes[command];
        select.scrollIntoView({ block: 'center' });
        select.focus();
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }, command, value);
      await until(async () => (await fs.readFile(file, 'utf8')).includes('<' + value + '>' + command + '</' + value + '>'), 'command XML autosaved');
      await view.editor.pending;
      await until(() => view.phase === 'ready' && !view.editor.status.saving && view.snapshot.revision !== previous, 'new form snapshot published');
      await until(() => dom(ui, revision => globalThis.__commandSetRevision === revision, view.snapshot.revision), 'new snapshot received by webview');
      await ui.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const actual = await dom(ui, command => {
        const saved = globalThis.__commandSetNodes;
        const details = document.querySelector('[data-command-set-editor]');
        const select = details.querySelector('[data-command-set=' + command + ']');
        return { sameDetails: details === saved.details, sameSelect: select === saved[command], open: details.open, focused: document.activeElement === select, value: select.value };
      }, command);
      assert.deepEqual(actual, { sameDetails: true, sameSelect: true, open: true, focused: true, value });
      results.push({ command, ...actual });
    }
    await ui.screenshot('command-set-expanded-' + vscode.env.language + '.png');
    await dom(ui, () => {
      const root = document.querySelector('[data-form-tree-node][aria-level="1"]');
      root.click();
    });
    await until(() => dom(ui, () => {
      const details = document.querySelector('[data-command-set-editor]');
      return details && details !== globalThis.__commandSetNodes.details;
    }), 'selecting the form creates its own command set');
    assert.equal(await dom(ui, () => document.querySelector('[data-command-set-editor]').open), false);
    await fs.writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true, suite: 'form-command-set', locale: vscode.env.language, results }));
  } finally {
    ui.close();
    view.frames.get('main').panel.dispose();
  }
};
