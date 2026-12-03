const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');
const { attachScm } = require('./scm-view-host.cjs');

exports.run = async () => {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const source = fixture.form.path;
  const original = (await fs.readFile(source, 'utf8')).replaceAll('><', '>\n<');
  const renamed = path.join(source, '..', '..', '..', 'Renamed', 'Ext', 'Form.xml');
  const git = (...args) => execFileSync('git', args, { cwd: fixture.root });
  await fs.writeFile(source, original);
  git('add', '--', source);
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'form');
  await fs.mkdir(path.dirname(renamed), { recursive: true });
  git('mv', source, renamed);
  const edited = process.env.ESKA_ACCEPT_EDITED_RENAME === '1';
  const staged = edited ? original.replace('First page', 'RC staged title') : original;
  if (edited) {
    assert.notEqual(staged, original);
    await fs.writeFile(renamed, staged);
    git('add', '--', renamed);
    assert.match(git('diff', '--cached', '--name-status', '-M').toString(), /^R0[0-9]{2}\t/m);
  }
  const workingBefore = edited ? 'RC staged title' : 'Other page';
  const work = staged.replace(workingBefore, 'RC work title');
  assert.notEqual(work, staged);
  await fs.writeFile(renamed, work);
  const indexPath = path.join(fixture.root, '.git', 'index');
  const index = await fs.readFile(indexPath);

  await vscode.extensions.all.find(e => e.packageJSON.name === 'eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('eska.explorer.scm.focus');
  const scm = await attachScm();
  async function open(group) {
    let context;
    await until(async () => {
      context = await scm.webview(`[...document.querySelectorAll('.scm-row')]
        .filter(row => row.querySelector('.scm-row-target')?.title.includes('Renamed'))
        .map(row => JSON.parse(row.dataset.vscodeContext))
        .find(row => row.eskaScmGroup === ${JSON.stringify(group)})`);
      return context;
    }, 'renamed form in ' + group);
    await vscode.commands.executeCommand('eska.explorer.scm.diff', { ...context, webview: 'eska.explorer.scm' });
  }
  const xmlOpened = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff;
  try {
    for (const group of ['index', 'working']) {
      await open(group);
      if (process.env.ESKA_ACCEPT_XML_ONLY === '1') {
        await until(xmlOpened, 'XML fallback for a backend without form snapshots');
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        continue;
      }
      const ui = await frame({ selector: '.scm-form-diff', state: {} });
      try {
        if (group === 'index' && !edited) {
          assert.ok(await ui.evaluate("document.querySelector('.scm-form-diff aside').textContent.includes('XML contents are identical.')"));
        } else {
          await ui.pointer('.scm-form-diff aside button', true);
          const expected = group === 'index' ? ['First page', 'RC staged title'] : [workingBefore, 'RC work title'];
          await until(() => ui.evaluate(`${JSON.stringify(expected)}.every(value =>
            document.querySelector('.scm-form-diff tbody').textContent.includes(value))`), group + ' property values');
        }
        await ui.pointer('.scm-form-diff nav button:last-child', true);
        await until(xmlOpened, 'XML action');
      } finally {
        ui.close();
      }
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    }
    assert.equal(await fs.readFile(renamed, 'utf8'), work);
    await fs.writeFile(renamed, '<broken');
    await open('working');
    await until(xmlOpened, 'XML fallback');
    assert.equal(await fs.readFile(renamed, 'utf8'), '<broken');
    assert.deepEqual(await fs.readFile(indexPath), index);
  } finally {
    scm.close();
  }
  await fs.writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true }));
};
