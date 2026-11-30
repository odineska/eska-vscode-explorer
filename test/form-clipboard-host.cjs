const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');

const dom = (ui, fn, ...args) => ui.evaluate('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
const editButton = (ui, action) => dom(ui, action => {
  const button = document.querySelector('[data-edit-action="' + action + '"]');
  if (!button || button.disabled) return false;
  button.click();
  return true;
}, action);

exports.run = async () => {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const root = process.env.ESKA_PERF_PROJECT;
  assert.equal(path.basename(root), 'project', 'Use an isolated demo project copy');
  const form = (document) => path.join(root, 'src', 'Documents', document, 'Forms', 'ФормаДокумента', 'Ext', 'Form.xml');
  const source = form('Заказ'), destination = form('ПриходТовара');
  const [beforeSource, beforeDestination, previousClipboard] = await Promise.all([
    fs.readFile(source, 'utf8'), fs.readFile(destination, 'utf8'), vscode.env.clipboard.readText(),
  ]);
  const extension = vscode.extensions.all.find(item => item.packageJSON.name === 'eska-explorer');
  const explorer = await extension.activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  const ui = [];
  let status = {};
  async function open(file) {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(document, {preview:false});
    await vscode.commands.executeCommand('eska.explorer.previewForm');
    let view;
    await until(() => {
      view = [...explorer.formPreview.views.values()].find(item => item.path === file);
      return view?.editor?.schema?.writable && view.phase === 'ready';
    }, 'editable ' + file);
    const page = await frame({state:{title:view.frames.get('main').panel.title}});
    ui.push(page);
    return {view,page};
  }
  function context(page, name) {
    return dom(page, name => {
      const element = name
        ? [...document.querySelectorAll('[data-form-tree-node]')].find(item => item.querySelector('.form-truncate')?.textContent === name)
        : document.querySelector('[data-form-drop-root]');
      if (!element) return false;
      element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      return true;
    }, name);
  }
  async function action(page, name, command) {
    await until(async () => await context(page, name) && await editButton(page, command), command);
  }
  try {
    const start = await open(source);
    await action(start.page, 'Дата', 'clipboardcopy');
    await until(() => explorer.formPreview.clipboard?.fragment?.data.includes('Объект.Date'), 'copy data binding');
    await action(start.page, null, 'clipboardPaste');
    await until(async () => (await fs.readFile(source,'utf8')).includes('Дата_Copy1'), 'paste into source');
    assert.match(await fs.readFile(source, 'utf8'), /name="Дата_Copy1"[\s\S]*?<DataPath>Объект.Date<\/DataPath>/);
    const afterFirstPaste = await fs.readFile(source, 'utf8');
    await until(() => explorer.formPreview.clipboard?.snapshot === start.view.editor.base?.snapshot, 'copy survives its first paste');
    await action(start.page, null, 'clipboardPaste');
    await until(async () => (await fs.readFile(source, 'utf8')).includes('Дата_Copy2'), 'repeat paste');
    await until(() => editButton(start.page, 'undo'), 'undo repeated paste');
    await until(async () => (await fs.readFile(source, 'utf8')) === afterFirstPaste, 'byte-exact undo of second paste');
    await until(() => start.view.editor.status.undo, 'undo within source');
    await until(() => editButton(start.page, 'undo'), 'undo source click');
    await until(async () => (await fs.readFile(source,'utf8')) === beforeSource, 'byte-exact source undo');
    status.sameForm = true;

    await action(start.page, 'Дата', 'clipboardcut');
    await until(() => explorer.formPreview.clipboard?.action === 'cut', 'cut selection');
    assert.equal(await fs.readFile(source, 'utf8'), beforeSource);
    await action(start.page, null, 'clipboardPaste');
    await until(async () => (await fs.readFile(source, 'utf8')) !== beforeSource, 'move cut element');
    const cutOutput = await fs.readFile(source, 'utf8');
    assert.equal((cutOutput.match(/<InputField name="Дата"/g) ?? []).length, 1);
    assert.ok(!cutOutput.includes('Дата_Copy1'));
    await until(() => editButton(start.page, 'undo'), 'undo cut and paste');
    await until(async () => (await fs.readFile(source, 'utf8')) === beforeSource, 'byte-exact cut undo');
    status.cutAndPaste = true;

    await action(start.page, 'Дата', 'clipboardcopy');
    await until(() => explorer.formPreview.clipboard?.action === 'copy', 'copy before cross-form paste');
    start.view.frames.get("main").panel.dispose();

    const target = await open(destination);
    await action(target.page, null, 'clipboardPaste');
    const confirm = async (selector) => {
      try { await target.page.clickWorkbench(selector); return true; }
      catch (error) { if (error.message.startsWith('missing native control:')) return false; throw error; }
    };
    await until(() => confirm('.quick-input-widget .quick-input-list .monaco-list-row[aria-label*="Paste elements"]'), 'review and apply cross-form paste');
    await until(async () => (await fs.readFile(destination,'utf8')).includes('Дата_Copy1'), 'paste into other form');
    assert.match(await fs.readFile(destination,'utf8'), /name="Дата_Copy1"[\s\S]*?<DataPath>Объект.Date<\/DataPath>/);
    assert.equal(await fs.readFile(source,'utf8'), beforeSource);
    await until(() => target.view.editor.status.undo, 'undo destination');
    await until(() => editButton(target.page, 'undo'), 'undo destination click');
    await until(async () => (await fs.readFile(destination,'utf8')) === beforeDestination, 'byte-exact destination undo');
    status.crossForm = true;
    await fs.writeFile(path.join(fixture.root,'host-result.json'), JSON.stringify({passed:true,...status}));
  } catch (error) {
    await Promise.all(ui.map((page, index) => page.screenshot('clipboard-failure-' + index + '.png').catch(() => {})));
    await fs.writeFile(path.join(fixture.root,'host-result.json'), JSON.stringify({passed:false,...status,error:String(error.stack)}));
    throw error;
  } finally {
    for (const page of ui) page.close();
    await fs.writeFile(source, beforeSource);
    await fs.writeFile(destination, beforeDestination);
    await vscode.env.clipboard.writeText(previousClipboard);
  }
};
