const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { frame, until } = require('./webview-host.cjs');

exports.prepare = async fixture => {
  const { createFormSource } = await import('./form-fixture.mjs');
  const { descriptor } = await import('./fixture.mjs');
  const form = await createFormSource(fixture);
  const configuration = path.join(fixture.source, 'Configuration.xml');
  await fs.writeFile(configuration, (await fs.readFile(configuration, 'utf8')).replace('<ChildObjects>',
    '<ChildObjects><StyleItem>ReportColor</StyleItem><StyleItem>ReportFont</StyleItem>'));
  const location = path.join(fixture.source, 'StyleItems');
  await fs.mkdir(location);
  await fs.writeFile(path.join(location, 'ReportColor.xml'),
    descriptor('StyleItem', 'ReportColor', '', '<Type>Color</Type><Value>#123456</Value>'));
  await fs.writeFile(path.join(location, 'ReportFont.xml'), descriptor('StyleItem', 'ReportFont', '',
    '<Type>Font</Type><Value xmlns:sys="http://v8.1c.ru/8.1/data/ui/fonts/system" ref="sys:DefaultGUIFont" height="16" kind="WindowsFont"/>'));
  await fs.writeFile(form.path, form.text.replace('<Width>20</Width>', '<Width>20</Width><Font ref="0" kind="StyleItem" height="11"/>'));
  return form;
};

exports.run = async () => {
  const vscode = require('vscode');
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const file = fixture.form.path;
  const read = () => fs.readFile(file, 'utf8');
  const explorer = await vscode.extensions.all.find(item => item.packageJSON.name === 'eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)), { preview: false });
  await vscode.commands.executeCommand('eska.explorer.previewForm');
  const getView = () => [...explorer.formPreview.views.values()][0];
  await until(() => getView()?.editor?.schema?.writable, 'form editing ready with style options');
  const view = getView(), panel = view.frames.get('main');
  assert.deepEqual(view.editor.schema.styleItems, [{ name: 'ReportColor', kind: 'color' }, { name: 'ReportFont', kind: 'font' }]);
  const ui = await frame({ state: { title: panel.panel.title } });
  try {
    const select = '[data-element$=":2"]';
    await until(() => ui.evaluate(`!!document.querySelector('.taxi-element${select}')`), 'input field rendered');
    await ui.evaluate(`document.querySelector('.taxi-element${select}').click()`);
    const css = name => `[data-edit-property="${name}"] .form-style-item-choice`;
    const options = name => ui.evaluate(`[...document.querySelectorAll(${JSON.stringify(css(name))} + ' option')].map(option => option.value).filter(Boolean)`);
    const choose = (name, reference) => ui.evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(css(name))});
      field.value = ${JSON.stringify(reference)};
      field.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(async () => (await options('TextColor')).includes('style:ReportColor'), 'color choices visible');
    assert.deepEqual(await options('TextColor'), ['style:ReportColor']);
    assert.deepEqual(await options('Font'), ['style:ReportFont']);
    await choose('TextColor', 'style:ReportColor');
    await until(async () => (await read()).includes('>style:ReportColor</TextColor>') && !view.editor.status.saving, 'style color written to source');
    await until(() => [...view.nodes.values()].some(node => node.name === 'Name' && node.presentation.foreground.value === '#123456'), 'style color resolved for preview');
    await ui.evaluate(`document.querySelector('[data-edit-property="Font"] details').open = true`);
    await choose('Font', 'style:ReportFont');
    await until(async () => /<Font[^>]*ref="style:ReportFont"[^>]*height="11"/.test(await read()) && !view.editor.status.saving, 'style font and size override written to source');
    await until(() => view.snapshot.dependencies.some(dependency => dependency.path.value.endsWith('StyleItems/ReportFont.xml')), 'style font resolved for preview');
    assert.match(await read(), /xmlns:style="http:\/\/v8\.1c\.ru\/8\.1\/data\/ui\/style"/);
    await until(() => ui.evaluate(`!!document.querySelector('[data-edit-action="undo"]:not([disabled])')`), 'undo is available');
    await ui.evaluate(`document.querySelector('[data-edit-action="undo"]').click()`);
    await until(async () => !(await read()).includes('ref="style:ReportFont"') && (await read()).includes('style:ReportColor'), 'undo restores only font');
    await fs.writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true, styles: 2, undo: true }));
  } finally {
    ui.close();
  }
};
