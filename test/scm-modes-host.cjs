const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const vscode = require('vscode');
const { until } = require('./webview-host.cjs');
const { attachScm } = require('./scm-view-host.cjs');

/** Installed-host regression: ownership is local to the manifested workspace folder. */
exports.run = async function () {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const uri = vscode.Uri.file(fixture.root);
  const output = path.join(fixture.root, 'host-result.json');
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(key)));
  const git = async (root, ...args) => (await execFile('git', ['-C', root, ...args], { env: gitEnv })).stdout;
  const command = (id, ...args) => vscode.commands.executeCommand(id, ...args);
  const native = (await vscode.extensions.getExtension('vscode.git').activate()).getAPI(1);
  const roots = () => native.repositories.map(repo => repo.rootUri.fsPath).sort();
  const nativeRepo = root => native.repositories.find(repo => repo.rootUri.fsPath === root);
  const initialGitSettings = ['enabled', 'autorefresh', 'ignoredRepositories', 'autoRepositoryDetection'].map(key => [key, vscode.workspace.getConfiguration('git', uri).inspect(key)]);
  const config = () => vscode.workspace.getConfiguration('eska.explorer', uri);
  const setMode = value => config().update('scm.mode', value, vscode.ConfigurationTarget.WorkspaceFolder);
  const manifest = path.join(fixture.root, 'eska.toml');
  const manifestBytes = await fs.readFile(manifest);
  const relative = path.relative(fixture.root, fixture.module).split(path.sep).join('/');
  const baseline = await fs.readFile(fixture.module);
  const checks = [];
  let ui, lastContext;
  async function gitLogs() {
    const found = [];
    async function visit(directory) {
      for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) await visit(file);
        else if (entry.name === 'Git.log') found.push({ path: file, text: (await fs.readFile(file, 'utf8')).slice(-100000) });
      }
    }
    await visit(path.join(path.dirname(fixture.root), 'profile', 'logs'));
    return found;
  }
  async function monitors() {
    if (process.platform !== 'linux') return undefined;
    const found = [];
    for (const entry of await fs.readdir('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        const args = (await fs.readFile(`/proc/${entry}/cmdline`, 'utf8')).split('\0');
        if (args.includes('monitor') && args.includes(fixture.root)) found.push({ pid: Number(entry), args });
      } catch (error) { if (!['ENOENT', 'ESRCH', 'EACCES'].includes(error.code)) throw error; }
    }
    return found;
  }
  async function expectOwners(expected, monitor) {
    await until(() => JSON.stringify(roots()) === JSON.stringify([...expected].sort()), `native roots: ${expected.join(', ')}`);
    if (process.platform === 'linux') await until(async () => (await monitors()).length === (monitor ? 1 : 0), `ESKA monitor active=${monitor}`);
  }
  const branchItems = () => ui.workbench(`(() => [...document.querySelectorAll('.part.statusbar .statusbar-item')]
    .filter(node => node.querySelector('[class*=\"codicon-git-branch\"], .codicon-git-commit') && node.getBoundingClientRect().width > 0)
    .map(node => ({ text: node.textContent.trim(), title: node.title, label: node.getAttribute('aria-label') })))()`);
  async function expectBranch(name) {
    await until(async () => { const items = await branchItems(); return items.length === 1 && items[0].text.includes(name); }, `exactly one visible branch status: ${name}`);
  }
  async function clickBranch() {
    await ui.workbench(`(() => {
      const nodes = [...document.querySelectorAll('.part.statusbar .statusbar-item')]
        .filter(node => node.querySelector('[class*=\"codicon-git-branch\"], .codicon-git-commit') && node.getBoundingClientRect().width > 0);
      if (nodes.length !== 1) throw new Error('Expected exactly one visible branch status');
      (nodes[0].querySelector('a') ?? nodes[0]).click();
    })()`);
    await until(() => ui.workbench("Boolean(document.querySelector('.quick-input-widget input:focus'))"), 'status bar click opens Quick Pick');
  }
  async function pickBranch(name) {
    await selectRepository(fixture.root);
    await clickBranch();
    await ui.insertText(name);
    await until(() => ui.workbench("[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].some(row => row.textContent.includes(" + JSON.stringify(name) + "))"), `Quick Pick lists ${name}`);
    await command('workbench.action.acceptSelectedQuickOpenItem');
    await until(async () => (await git(fixture.root, 'branch', '--show-current')).trim() === name, `actual branch switched to ${name}`);
    await expectBranch(name);
  }
  async function selectRepository(root) {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(root === fixture.root ? fixture.module : path.join(root, 'ordinary.txt'))));
    await command('workbench.view.scm');
    await ui.workbench(`(() => {
      const provider = [...document.querySelectorAll('.scm-view .scm-provider, .scm-repositories-view .monaco-list-row')]
        .find(row => row.querySelector('.label-name')?.textContent === ${JSON.stringify(path.basename(root))});
      // VS Code hides the repository header when only one provider remains.
      if (!provider && document.querySelectorAll('.scm-view .scm-provider').length === 0) return;
      if (!provider) throw new Error('Repository selector was not found');
      const target = provider.querySelector('.label-name') ?? provider;
      for (const type of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons: type === 'mousedown' ? 1 : 0 }));
    })()`);
  }
  async function expandProviders() {
    await ui.workbench(`(() => {
      for (const row of document.querySelectorAll('.scm-view .monaco-list-row[aria-level=\"1\"][aria-expanded=\"false\"]')) {
        const target = row.querySelector('.monaco-tl-twistie');
        for (const type of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons: type === 'mousedown' ? 1 : 0 }));
      }
    })()`);
  }
  async function showProjectChanges() {
    await expandProviders();
    // Keep the project resource inside the virtualized native Changes viewport.
    await ui.workbench(`(() => {
      const ordinary = [...document.querySelectorAll('.scm-view .monaco-list-row[aria-level="1"][aria-expanded="true"]')]
        .find(row => row.querySelector('.label-name')?.textContent === ${JSON.stringify(path.basename(fixture.ordinary))});
      const twistie = ordinary?.querySelector('.monaco-tl-twistie');
      if (twistie) for (const type of ['mousedown', 'mouseup', 'click'])
        twistie.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons: type === 'mousedown' ? 1 : 0 }));
    })()`);
  }
  const hasModule = () => ui.webview("[...document.querySelectorAll('.scm-row .scm-label')].some(node => node.textContent.includes('ObjectModule') || node.textContent.includes('МодульОбъекта'))");
  async function rowContext() {
    const context = () => ui.webview("JSON.parse([...document.querySelectorAll('.scm-row')].find(row => row.querySelector('.scm-label')?.textContent.includes('ObjectModule') || row.querySelector('.scm-label')?.textContent.includes('МодульОбъекта')).dataset.vscodeContext)");
    let current = await context(), stableSince = Date.now();
    await until(async () => {
      const next = await context();
      if (next.eskaScmRevision !== current.eskaScmRevision) { current = next; stableSince = Date.now(); }
      return Date.now() - stableSince >= 350;
    }, 'stable SCM action context');
    lastContext = current;
    return current;
  }

  try {
    assert.equal(config().get('scm.mode'), 'vscode', 'default uses native Git');
    await vscode.extensions.getExtension('1c-tooling.eska-explorer').activate();
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(fixture.module)));
    await command('workbench.view.scm');
    await command('eska.explorer.scm.focus');
    await command('workbench.action.closeAuxiliaryBar');
    ui = await attachScm();
    const connecting = command('eska.explorer.connect');
    await until(() => ui.workbench("document.activeElement?.matches('.quick-input-widget input')"), 'multi-root project picker');
    await ui.insertText('project');
    await command('workbench.action.acceptSelectedQuickOpenItem');
    await connecting;
    await expectOwners([fixture.root, fixture.ordinary], false);
    await fs.appendFile(fixture.module, '// Native default SCM fixture\n');
    await nativeRepo(fixture.root).status();
    await until(hasModule, 'native default shows semantic object name without an ESKA monitor');
    assert.equal(await ui.webview("document.querySelectorAll('textarea').length"), 1, 'ordinary Git checkout is excluded from ESKA');
    if (process.platform === 'linux') assert.equal((await monitors()).length, 0);
    await fs.writeFile(fixture.module, baseline);
    await nativeRepo(fixture.root).status();
    await until(async () => !(await hasModule()), 'native list clears after restoring module');
    checks.push('default-vscode-semantic-list-no-monitor');

    // With exactly three tracked paths, native status clips at two. The ESKA
    // view must neither invent its own third row in vscode nor inherit the cap in both.
    const cappedPaths = [fixture.module, fixture.form.path, fixture.form.second];
    const original = await Promise.all(cappedPaths.map(file => fs.readFile(file)));
    const scmRows = () => ui.webview(`[...document.querySelectorAll('.scm-row')].map(row => ({
      label: row.querySelector('.scm-label').textContent, group: JSON.parse(row.dataset.vscodeContext).eskaScmGroup,
    }))`);
    const statusConfig = () => vscode.workspace.getConfiguration('git', uri);
    const setLimit = value => statusConfig().update('statusLimit', value, vscode.ConfigurationTarget.WorkspaceFolder);
    const previousLimit = statusConfig().inspect('statusLimit').workspaceFolderValue;
    const nativeChanges = () => {
      const state = nativeRepo(fixture.root)?.state;
      return state ? [...state.indexChanges, ...state.workingTreeChanges].length : 0;
    };
    try {
      await setLimit(2);
      await fs.appendFile(fixture.module, '// Working module\n');
      for (const [i, file] of cappedPaths.entries()) if (i > 0) {
        const updated = original[i].toString().replace('<Width>50</Width>', '<Width>60</Width>');
        await fs.writeFile(file, updated);
      }
      await git(fixture.root, 'add', '--', fixture.form.path);
      await nativeRepo(fixture.root).status();
      assert.equal((await git(fixture.root, 'status', '--porcelain', '--untracked-files=no')).trim().split('\n').length, 3,
        'CLI control reports three distinct changed paths');
      await until(async () => nativeChanges() === 2 && (await scmRows()).length === 2, 'vscode reads the same limited native snapshot');
      const indexBefore = await fs.readFile(path.join(fixture.root, '.git', 'index'));
      const headBefore = await git(fixture.root, 'rev-parse', 'HEAD');
      await setMode('both');
      await expectOwners([fixture.root, fixture.ordinary], true);
      await until(async () => nativeChanges() === 2 && (await scmRows()).length === 3, 'both mode ignores native truncation for ESKA rows');
      const labels = await scmRows();
      assert.ok(labels.some(row => /Preview/i.test(row.label) && row.group === 'index'), 'staged form has its 1C name');
      assert.ok(labels.some(row => /Second/i.test(row.label) && row.group === 'working'), 'working form has its 1C name');
      assert.ok(labels.some(row => /ObjectModule|МодульОбъекта/.test(row.label) && row.group === 'working'), 'working module has its 1C name');
      assert.deepEqual(await fs.readFile(path.join(fixture.root, '.git', 'index')), indexBefore);
      assert.equal(await git(fixture.root, 'rev-parse', 'HEAD'), headBefore);
      await setMode('vscode');
      await expectOwners([fixture.root, fixture.ordinary], false);
      await until(async () => (await scmRows()).length === 2, 'return to capped native data');
      await setLimit(0);
      await nativeRepo(fixture.root).status();
      await until(async () => nativeChanges() === 3 && (await scmRows()).length === 3, 'uncapped native snapshot and ESKA view expose all three');
      checks.push('native-status-limit-and-both-authoritative');
    } finally {
      await setLimit(previousLimit);
      await git(fixture.root, 'restore', '--staged', '--', fixture.form.path);
      await Promise.all(cappedPaths.map((file, i) => fs.writeFile(file, original[i])));
      await nativeRepo(fixture.root)?.status();
    }
    await setMode('eska');
    await expectOwners([fixture.ordinary], true);
    checks.push('eska-only-manifested-root');
    const originalBranch = (await git(fixture.root, 'branch', '--show-current')).trim();
    await git(fixture.root, 'branch', 'host-status-topic');
    await selectRepository(fixture.ordinary);
    const ordinaryBranch = (await git(fixture.ordinary, 'branch', '--show-current')).trim();
    await until(() => nativeRepo(fixture.ordinary)?.state.HEAD?.name === ordinaryBranch, 'ordinary Git model initialized');
    await expectBranch(ordinaryBranch);
    // Complete the initial Git status before changing HEAD while the other root is selected.
    await nativeRepo(fixture.ordinary).status();
    await selectRepository(fixture.root);
    await expectBranch(originalBranch);
    await git(fixture.ordinary, 'switch', '-c', 'ordinary-native');
    const monitorPids = (await monitors())?.map(item => item.pid);
    if (monitorPids) assert.equal(monitorPids.length, 1, 'one existing ESKA monitor');
    await selectRepository(fixture.root);
    await expectBranch(originalBranch);
    await clickBranch();
    await command('workbench.action.closeQuickOpen');
    assert.equal((await git(fixture.root, 'branch', '--show-current')).trim(), originalBranch, 'cancel leaves HEAD unchanged');
    await pickBranch('host-status-topic');
    await git(fixture.root, 'switch', '--detach');
    const detached = (await git(fixture.root, 'rev-parse', '--short=7', 'HEAD')).trim();
    await expectBranch(detached);
    await git(fixture.root, 'switch', originalBranch);
    await expectBranch(originalBranch);
    await selectRepository(fixture.ordinary);
    await until(() => nativeRepo(fixture.ordinary)?.state.HEAD?.name === 'ordinary-native', 'ordinary Git model observes external switch');
    await expectBranch('ordinary-native');
    await selectRepository(fixture.root);
    await expectBranch(originalBranch);
    assert.deepEqual((await monitors())?.map(item => item.pid), monitorPids, 'branch changes reuse the resident monitor');
    assert.ok(await ui.workbench("[...document.querySelectorAll('.scm-view .scm-editor')].filter(node => node.getBoundingClientRect().height > 0).length <= 1"), 'no extra native commit input');
    assert.equal(await ui.workbench("document.querySelectorAll('.scm-view .monaco-editor[data-uri^=\"vscode-scm:eska/\"]').length"), 0, 'ESKA status provider hides its native commit input');
    checks.push('statusbar-dom-click-pick-switch-cancel-detached-external-multiroot-one-monitor');
    await expandProviders();

    await command('workbench.view.explorer');
    await new Promise(resolve => setTimeout(resolve, 500)); // Allow visibility/disposal handlers to run.
    await expectOwners([fixture.ordinary], true);
    checks.push('resident-monitor-with-scm-hidden');
    await command('eska.explorer.scm.focus');
    ui.close();
    ui = await attachScm();
    assert.equal(await hasModule(), false);
    const changed = Buffer.concat([baseline, Buffer.from('// SCM modes автономный 😀\r\n')]);
    await fs.writeFile(fixture.module, changed);
    await until(hasModule, 'autonomous ESKA sees module change');
    const ordinaryFile = path.join(fixture.ordinary, 'ordinary.txt');
    await fs.appendFile(ordinaryFile, 'native auto refresh\n');
    await until(() => nativeRepo(fixture.ordinary)?.state.workingTreeChanges.some(change => change.uri.fsPath === ordinaryFile), 'ordinary native Git still auto-refreshes');
    const nativeRow = name => ui.workbench("[...document.querySelectorAll('.scm-view:not(.scm-history-view):not(.scm-repositories-view) .label-name')].some(node => node.textContent === " + JSON.stringify(name) + ')');
    await until(() => nativeRow('ordinary.txt'), 'ordinary change is visible in native Git panel');
    assert.equal(await nativeRow('ObjectModule.bsl'), false);
    checks.push('ordinary-native-autorefresh');

    await command('eska.explorer.scm.diff', { ...await rowContext(), webview: 'eska.explorer.scm' });
    let diff;
    await until(() => { diff = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab => tab.input instanceof vscode.TabInputTextDiff)?.input; return Boolean(diff); }, 'actual ESKA diff tab');
    assert.notEqual(diff.original.scheme, 'git', 'ESKA owns original revision content');
    const originalDoc = await vscode.workspace.openTextDocument(diff.original);
    const modifiedDoc = await vscode.workspace.openTextDocument(diff.modified);
    assert.deepEqual(Buffer.from(originalDoc.getText()), baseline);
    assert.deepEqual(Buffer.from(modifiedDoc.getText()), changed);
    checks.push('autonomous-diff-correct-bytes');
    await command('workbench.action.closeAllEditors');

    await command('eska.explorer.scm.stage', { ...await rowContext(), webview: 'eska.explorer.scm' });
    await until(async () => (await git(fixture.root, 'diff', '--cached', '--name-only', '-z')).split('\0').filter(Boolean).join('\n') === relative, 'ESKA stages exact file');
    await until(async () => (await rowContext()).eskaScmGroup === 'index', 'staged snapshot context');
    await command('eska.explorer.scm.unstage', { ...await rowContext(), webview: 'eska.explorer.scm' });
    await until(async () => (await git(fixture.root, 'diff', '--cached', '--name-only')).trim() === '', 'ESKA unstages exact file');
    checks.push('autonomous-stage-unstage');
    await until(async () => (await rowContext()).eskaScmGroup === 'working', 'unstaged snapshot context');
    await ui.pointer('textarea', 'left');
    await ui.insertText('ESKA autonomous modes save');
    await until(() => ui.webview("document.querySelector('textarea').value === 'ESKA autonomous modes save'"), 'autonomous commit draft');
    await ui.pointer('.scm-commit', 'left');
    await until(async () => (await git(fixture.root, 'log', '-1', '--format=%s')).trim() === 'ESKA autonomous modes save', 'eska save commits without native repository');
    assert.deepEqual(Buffer.from(await git(fixture.root, 'show', `HEAD:${relative}`)), changed);
    assert.equal((await git(fixture.root, 'diff', '--cached', '--name-only')).trim(), '');
    await until(async () => !(await hasModule()), 'ESKA save clears change');
    checks.push('autonomous-save-head-index');

    const retainedDraft = 'Retained draft across provider modes';
    await ui.pointer('textarea', 'left');
    await ui.insertText(retainedDraft);
    await until(() => ui.webview("document.querySelector('textarea').value === " + JSON.stringify(retainedDraft)), 'draft before mode changes');
    await setMode('eska');
    await vscode.workspace.getConfiguration('eska.explorer').update('scm.mode', 'vscode', vscode.ConfigurationTarget.Workspace);
    assert.equal(config().get('scm.mode'), 'eska', 'folder overrides workspace mode');
    await expectOwners([fixture.ordinary], true);
    checks.push('resource-folder-overrides-workspace');
    await setMode('vscode');
    await expectOwners([fixture.root, fixture.ordinary], false);
    await fs.appendFile(fixture.module, '// vscode mode\r\n');
    await until(() => nativeRepo(fixture.root)?.state.workingTreeChanges.some(change => change.uri.fsPath === fixture.module), 'vscode mode native update');
    assert.equal(nativeRepo(fixture.root).inputBox.value, retainedDraft, 'vscode provider receives existing ESKA draft');
    await showProjectChanges();
    await until(() => nativeRow('ObjectModule.bsl'), 'vscode mode native module row visible');
    await until(hasModule, 'vscode mode also shows semantic ESKA module row');
    await selectRepository(fixture.root);
    await expectBranch(originalBranch);
    checks.push('vscode-mode-both-native-roots-no-monitor-one-branch');
    await setMode('both');
    await expectOwners([fixture.root, fixture.ordinary], true);
    ui.close();
    await command('eska.explorer.scm.focus');
    ui = await attachScm();
    await showProjectChanges();
    await until(() => nativeRow('ObjectModule.bsl'), 'both mode native row visible');
    await until(hasModule, 'both mode ESKA panel active');
    await until(() => ui.webview("document.querySelector('textarea').value === " + JSON.stringify(retainedDraft)), 'draft survives both mode');
    assert.ok(nativeRepo(fixture.root).state.workingTreeChanges.some(change => change.uri.fsPath === fixture.module));
    await selectRepository(fixture.root);
    await expectBranch(originalBranch);
    checks.push('both-mode-native-and-eska-one-branch');
    await setMode('eska');
    await expectOwners([fixture.ordinary], true);
    await until(() => ui.webview("document.querySelector('textarea').value === " + JSON.stringify(retainedDraft)), 'draft survives return to eska');
    await selectRepository(fixture.root);
    await expectBranch(originalBranch);
    checks.push('folder-override-back-to-eska-one-branch');
    await fs.unlink(manifest);
    await expectOwners([fixture.root, fixture.ordinary], false);
    checks.push('manifest-removal-restores-displaced-root');
    await fs.writeFile(manifest, manifestBytes);
    await expectOwners([fixture.ordinary], true);
    checks.push('manifest-return-resumes-eska');
    if (process.env.ESKA_HOST_SCM_GIT_DISABLED === '1') {
      const gitConfiguration = vscode.workspace.getConfiguration('git');
      const previous = gitConfiguration.inspect('enabled').workspaceValue;
      try {
        await gitConfiguration.update('enabled', false, vscode.ConfigurationTarget.Workspace);
        await until(() => vscode.workspace.getConfiguration('git').get('enabled') === false, 'native Git disabled dynamically');
        await expectOwners([], true);
        ui.close();
        await command('eska.explorer.scm.focus');
        ui = await attachScm();
        await expectBranch(originalBranch);
        // The preceding mode assertions leave a tracked change; branch switches require a clean fixture.
        assert.deepEqual((await git(fixture.root, 'diff', '--name-only', '-z')).split('\0').filter(Boolean), [relative]);
        const committedModule = await fs.readFile(fixture.module);
        await git(fixture.root, 'commit', '-qm', 'Record mode-switch fixture edit', '--', relative);
        assert.equal(await git(fixture.root, 'status', '--porcelain'), '');
        await git(fixture.root, 'branch', 'host-status-git-disabled');
        await pickBranch('host-status-git-disabled');
        await pickBranch(originalBranch);
        await setMode('both');
        await expectOwners([], true);
        await expectBranch(originalBranch);
        await pickBranch('host-status-git-disabled');
        await pickBranch(originalBranch);
        await setMode('eska');
        await expectOwners([], true);
        if (process.platform === 'linux') assert.equal((await monitors()).length, 1, 'Git disabled retains one monitor');
        assert.deepEqual(await fs.readFile(fixture.module), committedModule);
        assert.equal(await git(fixture.root, 'status', '--porcelain'), '');
        await until(async () => !(await hasModule()), 'ESKA independent clean snapshot with Git disabled');
        await fs.appendFile(fixture.module, '// git.enabled=false autonomy\r\n');
        await until(hasModule, 'ESKA watches changes with Git disabled');
        await command('eska.explorer.scm.stage', { ...await rowContext(), webview: 'eska.explorer.scm' });
        await until(async () => (await git(fixture.root, 'diff', '--cached', '--name-only', '-z')).split('\0').filter(Boolean).join('\n') === relative, 'ESKA stages with Git disabled');
        await until(async () => (await rowContext()).eskaScmGroup === 'index', 'Git-disabled staged context');
        await command('eska.explorer.scm.unstage', { ...await rowContext(), webview: 'eska.explorer.scm' });
        await until(async () => (await git(fixture.root, 'diff', '--cached', '--name-only')).trim() === '', 'ESKA unstages with Git disabled');
        assert.ok((await git(fixture.ordinary, 'status', '--porcelain=v1')).includes('ordinary.txt'), 'ordinary checkout is preserved');
      } finally { await gitConfiguration.update('enabled', previous, vscode.ConfigurationTarget.Workspace); }
      await until(() => vscode.workspace.getConfiguration('git').get('enabled') === true, 'native Git re-enabled dynamically');
      await expectOwners([fixture.ordinary], true);
      checks.push('git-disabled-eska-independent-ordinary-restored');
    }
    const finalGitSettings = initialGitSettings.map(([key]) => [key, vscode.workspace.getConfiguration('git', uri).inspect(key)]);
    assert.deepEqual(finalGitSettings, initialGitSettings, 'Git configuration is untouched');
    checks.push('git-settings-unchanged');
    await fs.writeFile(output, JSON.stringify({ passed: true, vscode: vscode.version, checks, nativeRoots: roots(), monitors: await monitors(), diff: { original: diff.original.toString(), modified: diff.modified.toString() }, gitSettingsUnchanged: true, branchStatus: await branchItems() }));
  } catch (error) {
    await fs.writeFile(output, JSON.stringify({ passed: false, vscode: vscode.version, error: String(error.stack ?? error), checks, nativeRoots: roots(), monitors: await monitors(), lastContext, statusDom: await ui?.workbench("document.querySelector('.part.statusbar')?.outerHTML").catch(() => undefined), scmDom: await ui?.workbench("[...document.querySelectorAll('.scm-view, .scm-repositories-view')].map(node => node.outerHTML).join('\\n').slice(0, 30000)").catch(() => undefined), branchStatus: ui ? await branchItems().catch(() => undefined) : undefined, gitLogs: await gitLogs(), dom: await ui?.webview('document.body.innerText').catch(() => undefined), workbench: await ui?.workbench('document.body.innerText').catch(() => undefined), tabs: vscode.window.tabGroups.all.flatMap(group => group.tabs).map(tab => ({label:tab.label,input:tab.input})) }));
    throw error;
  } finally {
    ui?.close();
    await fs.writeFile(manifest, manifestBytes);
  }
};
