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
    '<ChildObjects><StyleItem>PaletteColor</StyleItem><StyleItem>ReportColor</StyleItem><StyleItem>ReportFont</StyleItem><StyleItem>WebColor</StyleItem>'));
  const location = path.join(fixture.source, 'StyleItems');
  await fs.mkdir(location);
  await fs.writeFile(path.join(location, 'PaletteColor.xml'),
    descriptor('StyleItem', 'PaletteColor', '', '<Type>Color</Type><Value xmlns:palette="http://v8.1c.ru/8.1/data/ui/colors/palette">palette:Red</Value>'));
  await fs.writeFile(path.join(location, 'ReportColor.xml'),
    descriptor('StyleItem', 'ReportColor', '', '<Type>Color</Type><Value>#123456</Value>'));
  await fs.writeFile(path.join(location, 'WebColor.xml'),
    descriptor('StyleItem', 'WebColor', '', '<Type>Color</Type><Value xmlns:web="http://v8.1c.ru/8.1/data/ui/colors/web">web:Tomato</Value>'));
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
  assert.deepEqual(view.editor.schema.styleItems, [
    { name: 'PaletteColor', kind: 'color', color: { kind: 'role', value: 'PaletteRed' } },
    { name: 'ReportColor', kind: 'color', color: { kind: 'rgb', value: '#123456' } },
    { name: 'ReportFont', kind: 'font' },
    { name: 'WebColor', kind: 'color', color: { kind: 'web', value: 'Tomato' } },
  ]);
  const ui = await frame({ state: { title: panel.panel.title } });
  try {
    const select = '[data-element$=":2"]';
    await until(() => ui.evaluate(`!!document.querySelector('.taxi-element${select}')`), 'input field rendered');
    await ui.evaluate(`document.querySelector('.taxi-element${select}').click()`);
    const css = name => `[data-edit-property="${name}"] .form-style-item-choice`;
    const options = name => ui.evaluate(`[...document.querySelectorAll(${JSON.stringify(css(name))} + ' option')].map(option => option.value).filter(Boolean)`);
    const choose = (name, reference) => until(() => ui.evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(css(name))});
      if (!field || field.disabled) return false;
      field.value = ${JSON.stringify(reference)};
      if (field.value !== ${JSON.stringify(reference)}) return false;
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`), 'style option ready: ' + reference);
    await until(async () => (await options('TextColor')).includes('style:ReportColor'), 'color choices visible');
    assert.deepEqual(await options('TextColor'), ['style:PaletteColor', 'style:ReportColor', 'style:WebColor']);
    assert.deepEqual(await options('Font'), ['style:ReportFont']);
    const layout = await ui.evaluate(`(() => {
      const row = document.querySelector('[data-edit-property="TextColor"] .form-edit-color');
      const bounds = selector => row.querySelector(selector).getBoundingClientRect();
      const measure = () => {
        const color = bounds('input[type=color]'), select = bounds('select');
        return { width: color.width, height: color.height, adjacent: select.left > color.right,
          sameLine: Math.abs(color.top + color.height / 2 - select.top - select.height / 2) < 1 };
      };
      const normal = measure();
      row.style.width = '124px';
      const compact = measure();
      row.style.removeProperty('width');
      return { normal, compact,
        sourceHint: [...document.querySelectorAll('.form-properties tr[title]')]
          .some(row => /Источник в форме|Form source/.test(row.title)) };
    })()`);
    const square = { width: 27, height: 27, adjacent: true, sameLine: true };
    assert.deepEqual(layout, { normal: square, compact: square, sourceHint: false });
    const swatch = '[data-edit-property="TextColor"] input[type=color]';
    await choose('TextColor', 'style:PaletteColor');
    await until(() => ui.evaluate(`document.querySelector(${JSON.stringify(swatch)})?.value === '#ffbbb8'`), '1C palette role updated the swatch');
    await until(async () => (await read()).includes('>style:PaletteColor</TextColor>') && !view.editor.status.saving, 'palette reference persisted');
    // The XML reference stays unchanged when the preview switches its palette.
    await ui.evaluate(`document.querySelector('.taxi-preview').dataset.profile = 'version-8.5';
      document.querySelector('.taxi-preview').dataset.previewTheme = 'dark';
      document.querySelector('.form-shell').dataset.previewProfile = 'version-8.5';
      document.querySelector('.form-shell').dataset.previewTheme = 'dark';`);
    await until(() => ui.evaluate(`document.querySelector(${JSON.stringify(swatch)})?.value === '#70302d'`), 'selected style swatch follows dark preview theme');
    await ui.evaluate(`document.querySelector('.taxi-preview').dataset.previewTheme = 'light';
      document.querySelector('.form-shell').dataset.previewTheme = 'light';`);
    await until(() => ui.evaluate(`document.querySelector(${JSON.stringify(swatch)})?.value === '#ffbbb8'`), 'selected style swatch follows light preview theme');

    const originalBodyClass = await ui.evaluate(`document.body.className`);
    await ui.evaluate(`document.querySelector('.taxi-preview').dataset.previewTheme = 'vscode';
      document.querySelector('.form-shell').dataset.previewTheme = 'vscode';
      document.body.className = 'vscode-dark';`);
    await until(() => ui.evaluate(`document.querySelector(${JSON.stringify(swatch)})?.value === '#70302d'`), 'selected style swatch follows editor dark theme');
    await ui.evaluate(`document.body.className = 'vscode-light'`);
    await until(() => ui.evaluate(`document.querySelector(${JSON.stringify(swatch)})?.value === '#ffbbb8'`), 'selected style swatch follows editor light theme');
    await ui.evaluate(`document.body.className = ${JSON.stringify(originalBodyClass)}`);
    await choose('TextColor', 'style:WebColor');
    await until(() => ui.evaluate(`document.querySelector(${JSON.stringify(swatch)})?.value === '#ff6347'`), 'named 1C web color updated the swatch');
    await until(async () => (await read()).includes('>style:WebColor</TextColor>') && !view.editor.status.saving, 'named style reference persisted');
    await choose('TextColor', 'style:ReportColor');
    await until(() => ui.evaluate(`document.querySelector(${JSON.stringify(swatch)})?.value === '#123456'`), 'style color updated the swatch');
    await until(async () => (await read()).includes('>style:ReportColor</TextColor>') && !view.editor.status.saving, 'style color written to source');
    await until(() => [...view.nodes.values()].some(node => node.name === 'Name' && node.presentation.foreground.value === '#123456'), 'style color resolved for preview');
    await until(() => ui.evaluate(`(() => {
      const details = document.querySelector('[data-edit-property="Font"] details');
      if (!details) return false;
      details.open = true;
      return true;
    })()`), 'font editor ready after saving the color');
    await choose('Font', 'style:ReportFont');
    await until(async () => /<Font[^>]*ref="style:ReportFont"[^>]*height="11"/.test(await read()) && !view.editor.status.saving, 'style font and size override written to source');
    await until(() => view.snapshot.dependencies.some(dependency => dependency.path.value.endsWith('StyleItems/ReportFont.xml')), 'style font resolved for preview');
    assert.match(await read(), /xmlns:style="http:\/\/v8\.1c\.ru\/8\.1\/data\/ui\/style"/);
    await until(() => ui.evaluate(`!!document.querySelector('[data-edit-action="undo"]:not([disabled])')`), 'undo is available');
    await ui.evaluate(`document.querySelector('[data-edit-action="undo"]').click()`);
    await until(async () => !(await read()).includes('ref="style:ReportFont"') && (await read()).includes('style:ReportColor'), 'undo restores only font');
    await fs.writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true, styles: 4, undo: true, colorSwatch: true, sameLine: true }));
  } finally {
    ui.close();
  }
};
