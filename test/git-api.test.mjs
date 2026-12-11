import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
function setup({ pendingFormPaths, folders = ['/repo'], nativeRoots = ['/repo'], mutations = true, fail = false, ignored = [], gitEnabled = true, nativeAvailable = true, apiKeepsClosed = false, wrapNativeRepository = false, oldCli = false, safeSwitch = true, trusted = true, recovery = [], delayMonitor = false } = {}) {
  class Emitter {
    listeners = new Set(); event = callback => { this.listeners.add(callback); return { dispose: () => this.listeners.delete(callback) }; };
    fire(value) { for (const callback of this.listeners) callback(value); } dispose() { this.listeners.clear(); }
  }
  class Uri { constructor(fsPath) { this.fsPath = fsPath; this.scheme = 'file'; } static file(path) { return new Uri(path); } static joinPath(uri, path) { return Uri.file(uri.fsPath + '/' + path); } }
  const commands = new Map(), notices = [], picks = []; let pick, generate, warning;
  let readIndex = () => [{}];
  const open = new Emitter(), close = new Emitter(), calls = [], storage = new Map([["eska.scm.closedRepositories.v1", recovery]]);
  let monitor, discoveries = 0, providerOptions, resolveReader;
  const closedRoots = new Set(recovery.map(value => typeof value === 'string' ? value : value.root));
  const repo = root => { const changed = new Emitter(); return { rootUri: Uri.file(root), inputBox: { value: '' }, state: { indexChanges: [], onDidChange: changed.event },
    async log() { return []; }, async getRefs() { return []; }, async getCommit() { return { message: 'native' }; },
    async status() { this.state.indexChanges = await readIndex(this); }, emitState() { changed.fire(); } }; };
  const repositories = nativeRoots.map(repo);
  const wrap = repo => repo && wrapNativeRepository ? { ...repo } : repo;
  const native = { getRepository(uri) { return wrap(repositories.find(repo => repo.rootUri.fsPath === uri.fsPath)) ?? null; }, repositories, onDidOpenRepository: open.event, onDidCloseRepository: close.event,
    async openRepository(uri) { calls.push(['open', uri.fsPath]); if (apiKeepsClosed && closedRoots.has(uri.fsPath)) return null; let value = repositories.find(item => item.rootUri.fsPath === uri.fsPath); if (!value) { value = repo(uri.fsPath); repositories.push(value); open.fire(value); } return wrap(value); },
    toGitUri(uri) { return { ...uri, scheme: 'git' }; } };
  const vscode = { Uri, EventEmitter: Emitter, ProgressLocation: { Notification: 15 }, workspace: {
    isTrusted: trusted, textDocuments: [], onDidGrantWorkspaceTrust: new Emitter().event, onDidChangeConfiguration: new Emitter().event, onDidChangeWorkspaceFolders: new Emitter().event, workspaceFolders: folders.map(path => ({ uri: Uri.file(path) })), registerFileSystemProvider(scheme, provider, options) { providerOptions = options; return { dispose() {} }; },
    getConfiguration() { return { get(key, fallback) { return key === 'enabled' ? gitEnabled : key === 'ignoredRepositories' ? ignored : fallback; } }; },
  }, extensions: { getExtension() { return nativeAvailable ? { activate: async () => ({ enabled: true, getAPI: () => native, onDidChangeEnablement: new Emitter().event }) } : undefined; } },
    window: { withProgress(_options, callback) { return callback(); }, async showQuickPick(items, options) { picks.push({ items, options }); return typeof pick === 'function' ? pick(items) : items.find(item => item.name === pick); }, showErrorMessage(message) { notices.push(message); }, showWarningMessage(message, action) { notices.push(message); return Promise.resolve(warning?.(action)); }, showInformationMessage(message) { notices.push(message); } },
    commands: { registerCommand(name, handler) { commands.set(name, handler); return { dispose() { commands.delete(name); } }; }, async executeCommand(command, uri) {
      const path = typeof uri === 'string' ? uri : (uri.rootUri ?? uri).fsPath;
      calls.push([command, path]);
      if (command === 'git.openRepository') {
        assert.equal(typeof uri, 'string'); closedRoots.delete(path);
        const value = repo(path); repositories.push(value); open.fire(value); return;
      }
      if (command === 'gigacode.new.generateCommitMessage') {
        assert.equal(uri.rootUri.fsPath, path);
        const target = native.getRepository(uri.rootUri);
        if (generate) await generate(target);
        else target.inputBox.value = 'generated';
        return;
      }
      if (command !== 'git.close') return;
      closedRoots.add(path);
      const i = repositories.findIndex(value => value.rootUri.fsPath === path); if (i >= 0) close.fire(repositories.splice(i, 1)[0]);
    } } };
  class EskaRepository { constructor(root, executable, text, mutationsAvailable, branchesAvailable, cacheBlobs = true, lineStagingAvailable = false, branchActionsAvailable = false, safeSwitchAvailable = false) { Object.assign(this, repo(root), { executable, mutationsAvailable, branchesAvailable, cacheBlobs, lineStagingAvailable, branchActionsAvailable, safeSwitchAvailable });
    const changed = new Emitter(); this.onDidChangeInput = changed.event; let draft = '';
    this.inputBox = { get value() { return draft; }, set value(value) { draft = value; changed.fire(value); } };
  } async branches() { return ['main', 'feature']; } async checkout(branch, validate) { validate(); calls.push(['checkout', this.rootUri.fsPath, branch]); return { saved: false, restored: false }; } invalidateContent() {} setBranchStatus(value) { this.branchStatusEnabled = value; } accept() {} async status() { calls.push(['status', this.rootUri.fsPath]); if (fail) throw new Error('failed'); } dispose() {} toGitUri(uri) { return { ...uri, scheme: 'eska-scm' }; } }
  const url = new URL('../out/git-api.js', import.meta.url), module = { exports: {} }, require = createRequire(url);
  runInNewContext('(function(require,module,exports){' + readFileSync(url, 'utf8') + '\n})', { process, AbortController, setTimeout, clearTimeout, queueMicrotask })(name => {
    if (name === 'vscode') return vscode;
    if (name === './scm-branches.js') return {};
    if (name === './scm-monitor.js') return { ScmMonitors: class { snapshots = new Map(); constructor(changed) { this.changed = changed; monitor = this; } synchronize(targets) {
      for (const root of this.snapshots.keys()) if (!targets.some(target => target.root === root)) this.snapshots.delete(root);
      for (const target of targets) { if (!delayMonitor && !this.snapshots.has(target.root)) { if (!fail) this.snapshots.set(target.root, {}); queueMicrotask(() => this.changed(target.root)); } }
    } get(root) { return this.snapshots.get(root); } dispose() {} } };
    if (name === './source.js') return { sourceKey: path => path };
    if (name === './scm-native-history.js') return require(name);
    if (name === './scm-repository.js') return { EskaRepository, EskaScmFileSystemProvider: class { constructor(resolve) { resolveReader = resolve; } dispose() {} }, SCM_SCHEME: 'eska-scm', SCM_CHECKOUT: 'eska.explorer.scm.checkout',
      discoverScmRoot: async () => { discoveries++; return oldCli ? undefined : { root: '/repo', executable: '/eska-vcs', mutationsAvailable: mutations, branchesAvailable: true, safeSwitchAvailable: safeSwitch }; } };
    return require(name);
  }, module, module.exports);
  const owner = new module.exports.GitRepositories(pendingFormPaths);
  owner.configureScm({ workspaceState: { get: (key, fallback) => storage.get(key) ?? fallback, update: async (key, value) => { storage.set(key, value); } } }, key => key, () => {});
  const settled = async () => { for (let i = 0; i < 25; i++) await new Promise(resolve => setImmediate(resolve)); };
  return { owner, calls, repositories, setGenerate(value) { generate = value; }, setReadIndex(value) { readIndex = value; }, setWarning(value) { warning = value; }, settled, EskaRepository, Uri, commands, notices, picks, vscode, reader: root => resolveReader(root), setPick(value) { pick = value; }, providerOptions: () => providerOptions, discoveryCount: () => discoveries, openNative: root => native.openRepository(Uri.file(root)), duplicateNative: root => open.fire(repo(root)), setOldCli: value => { oldCli = value; }, setFailure: value => { fail = value; }, failMonitor(root) { monitor.snapshots.delete(root); monitor.changed(root); }, readyMonitor(root) { monitor.snapshots.set(root, {}); monitor.changed(root); }, contains: module.exports.containsScmRoot };
}
test('takes ownership only after valid status and restores draft on mode change', async () => {
  const { owner, calls, repositories, settled, EskaRepository } = setup();
  repositories[0].inputBox.value = 'draft'; await settled();
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.deepEqual(calls, [['git.close', '/repo']]);
  assert.ok(owner.repositories[0] instanceof EskaRepository); assert.equal(owner.repositories[0].inputBox.value, 'draft');
  owner.repositories[0].inputBox.value = 'edited';
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'vscode' }]); await settled();
  assert.equal(repositories[0].inputBox.value, 'edited'); assert.equal(owner.repositories[0], repositories[0]);
  await owner.releaseScm(); owner.dispose();
});
test('mixed checkout ownership retains native and nested repository routing', async () => {
  const { owner, calls, settled, Uri } = setup({ folders: ['/repo/one', '/repo/ordinary'], nativeRoots: ['/repo', '/repo/nested'] });
  await settled(); owner.setScmProjects([{ root: '/repo/one', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.equal(owner.modeFor('/repo'), 'both'); assert.ok(!calls.some(call => call[0] === 'git.close'));
  assert.equal(owner.api.getRepository(Uri.file('/repo/nested/file')).rootUri.fsPath, '/repo/nested');
  await owner.releaseScm(); owner.dispose();
});
test('failed snapshot, missing mutations and explicit Git opt outs never close native', async () => {
  for (const options of [{ fail: true }, { mutations: false }, { gitEnabled: false }, { ignored: ['/repo'] }]) {
    const { owner, calls, settled } = setup(options); await settled();
    owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
    assert.ok(!calls.some(call => call[0] === 'git.close')); assert.equal(owner.repositories.length, 1);
    await owner.releaseScm(); owner.dispose();
  }
});
test('provides independent SCM and branch switching in both mode without the native extension', async () => {
  const { owner, calls, commands, setPick, settled, EskaRepository, Uri } = setup({ nativeAvailable: false });
  const projects = [{ root: '/repo', projectExecutable: '/project', mode: 'both' }];
  owner.setScmProjects(projects); await settled(); owner.setScmProjects(projects); await settled();
  assert.ok(owner.repositories[0] instanceof EskaRepository); assert.equal(calls.filter(call => call[0] === 'status').length, 0);
  assert.equal(owner.api.toGitUri(Uri.file('/repo/file'), 'HEAD').scheme, 'eska-scm');
  assert.equal(owner.repositories[0].branchStatusEnabled, true);
  setPick('feature');
  await commands.get('eska.explorer.scm.checkout')('/repo');
  assert.deepEqual(calls.at(-1), ['checkout', '/repo', 'feature']);
  await owner.releaseScm(); owner.dispose();
});

test('a backend without clean-only switch is blocked before offering a checkout', async () => {
  const { owner, calls, commands, settled, notices, picks } = setup({ nativeAvailable: false, safeSwitch: false });
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]);
  await settled();
  await commands.get('eska.explorer.scm.checkout')('/repo');
  assert.deepEqual(notices, ['scmBranchUpdateRequired']);
  assert.equal(picks.length, 0);
  assert.equal(calls.length, 0);
  await owner.releaseScm(); owner.dispose();
});
test('manually closed native roots still have ESKA SCM and are never reopened', async () => {
  const { owner, calls, settled } = setup({ nativeRoots: [] }); await settled();
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.equal(owner.repositories.length, 1); assert.equal(calls.length, 0); await owner.releaseScm(); owner.dispose();
});

test('resident monitor failure restores only the checkout closed by ESKA', async () => {
  const { owner, calls, settled, failMonitor } = setup({ folders: ['/repo', '/ordinary'], nativeRoots: ['/repo', '/ordinary'] });
  await settled(); owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  failMonitor('/repo'); await settled();
  assert.deepEqual(calls, [['git.close', '/repo'], ['open', '/repo']]);
  assert.equal(owner.repositories.length, 2); await owner.releaseScm(); owner.dispose();
});
test('reload recovery restores stored draft and shutdown does not reopen unrelated roots', async () => {
  const { owner, calls, repositories, settled } = setup({ nativeRoots: ['/ordinary'], recovery: [{ root: '/repo', draft: 'saved draft' }] });
  await settled(); assert.equal(repositories.some(repo => repo.rootUri.fsPath === '/repo'), false);
  owner.setScmProjects([]); await settled(); assert.equal(repositories.find(repo => repo.rootUri.fsPath === '/repo').inputBox.value, 'saved draft');
  await owner.releaseScm(); owner.dispose(); assert.deepEqual(calls, [['open', '/repo']]);
});

test('untrusted workspace never starts autonomous SCM or closes native Git', async () => {
  const { owner, calls, settled } = setup({ trusted: false }); await settled();
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.equal(owner.repositories.length, 1); assert.equal(calls.length, 0); await owner.releaseScm(); owner.dispose();
});
test('native-only selection needs no backend and mode transitions reuse discovery', async () => {
  const { owner, settled, discoveryCount, openNative } = setup(); await settled();
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/missing-cli', mode: 'vscode' }]); await settled();
  assert.equal(discoveryCount(), 0); assert.equal(owner.modeFor('/repo'), 'vscode');
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.equal(discoveryCount(), 1);
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'vscode' }]); await settled();
  assert.equal(discoveryCount(), 1);
  await openNative('/other'); await settled(); assert.equal(discoveryCount(), 1);
  assert.equal(owner.modeFor('/other'), undefined); await owner.releaseScm(); owner.dispose();
});
test('old CLI associates only the native owner and retains native mixed checkout', async () => {
  const { owner, settled, calls, discoveryCount, openNative } = setup({ oldCli: true, folders: ['/repo/marked', '/repo/plain'], nativeRoots: ['/repo', '/repo/nested'] });
  await settled(); owner.setScmProjects([{ root: '/repo/marked', projectExecutable: '/old-project', mode: 'eska' }]); await settled();
  assert.equal(owner.modeFor('/repo'), 'both'); assert.equal(owner.modeFor('/repo/nested'), undefined);
  assert.equal(owner.repositories.length, 2); assert.equal(discoveryCount(), 1);
  await openNative('/other'); await settled(); assert.equal(discoveryCount(), 1);
  assert.ok(!calls.some(call => call[0] === 'git.close')); await owner.releaseScm(); owner.dispose();
});
test('native opt-outs do not disable independent ESKA SCM', async () => {
  for (const options of [{ gitEnabled: false }, { ignored: ['/repo'] }]) {
    for (const mode of ['eska', 'both']) {
      const { owner, settled, EskaRepository, calls } = setup({ ...options, nativeRoots: [] }); await settled();
      owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode }]); await settled();
      assert.ok(owner.repositories[0] instanceof EskaRepository); assert.equal(calls.length, 0);
      await owner.releaseScm(); owner.dispose(); assert.equal(calls.length, 0);
    }
  }
});
test('reload retains its closed checkout until known manifests choose ownership', async () => {
  const { owner, settled, calls, EskaRepository } = setup({ nativeRoots: [], recovery: [{ root: '/repo', draft: 'saved draft' }] });
  await settled(); assert.equal(calls.length, 0);
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.ok(owner.repositories[0] instanceof EskaRepository); assert.equal(owner.repositories[0].inputBox.value, 'saved draft');
  assert.equal(calls.length, 0); await owner.releaseScm(); owner.dispose(); assert.deepEqual(calls, [['open', '/repo']]);
});

test('ordinary nested checkout does not make the parent checkout shared', async () => {
  const { owner, settled, calls, EskaRepository, Uri } = setup({ folders: ['/repo', '/repo/nested'], nativeRoots: ['/repo', '/repo/nested'] });
  await settled(); owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.equal(owner.modeFor('/repo'), 'eska'); assert.equal(owner.modeFor('/repo/nested'), undefined);
  assert.ok(owner.api.getRepository(Uri.file('/repo/file')) instanceof EskaRepository);
  assert.equal(owner.api.getRepository(Uri.file('/repo/nested/file')).rootUri.fsPath, '/repo/nested');
  assert.deepEqual(calls, [['git.close', '/repo']]); await owner.releaseScm(); owner.dispose();
});
test('explicit retry refreshes an unchanged CLI path and retries terminal monitors', async () => {
  const { owner, settled, setOldCli, setFailure, failMonitor, discoveryCount, EskaRepository } = setup({ oldCli: true });
  owner.retryScm(); await settled(); assert.equal(discoveryCount(), 0);
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/same-path', mode: 'eska' }]); await settled();
  assert.equal(discoveryCount(), 1); setOldCli(false); owner.retryScm(); await settled();
  assert.ok(owner.repositories[0] instanceof EskaRepository); assert.equal(discoveryCount(), 2);
  setFailure(true); failMonitor('/repo'); await settled(); assert.ok(!(owner.repositories[0] instanceof EskaRepository));
  setFailure(false); owner.retryScm(); await settled(); assert.ok(owner.repositories[0] instanceof EskaRepository);
  await owner.releaseScm(); owner.dispose();
});
test('removed projects prune discovery and duplicate native events keep their original handle', async () => {
  const { owner, settled, duplicateNative, discoveryCount } = setup({ oldCli: true }); await settled();
  const projects = [{ root: '/repo', projectExecutable: '/project', mode: 'both' }];
  owner.setScmProjects(projects); await settled(); const original = owner.repositories[0];
  duplicateNative('/repo'); await settled(); assert.equal(owner.repositories[0], original); assert.equal(discoveryCount(), 1);
  owner.setScmProjects([]); await settled(); owner.setScmProjects(projects); await settled(); assert.equal(discoveryCount(), 2);
  await owner.releaseScm(); owner.dispose();
});
test('new native repository retries a negative probe after git init', async () => {
  const { owner, settled, discoveryCount, openNative, setOldCli, EskaRepository } = setup({ oldCli: true, nativeRoots: [] });
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.equal(discoveryCount(), 1); assert.equal(owner.repositories.length, 0);
  setOldCli(false); await openNative('/repo'); await settled();
  assert.equal(discoveryCount(), 2); assert.ok(owner.repositories[0] instanceof EskaRepository);
  await owner.releaseScm(); owner.dispose();
});

test('VS Code 1.109 reopens only ESKA-closed root using the targeted path command', async () => {
  const { owner, settled, calls, repositories } = setup({ apiKeepsClosed: true, nativeRoots: ['/repo', '/ordinary'] });
  await settled(); owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  owner.repositories.find(repo => repo.rootUri.fsPath === '/repo').inputBox.value = 'preserved draft';
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'vscode' }]); await settled();
  assert.deepEqual(calls, [['git.close', '/repo'], ['open', '/repo'], ['git.openRepository', '/repo']]);
  assert.equal(repositories.find(repo => repo.rootUri.fsPath === '/repo').inputBox.value, 'preserved draft');
  await owner.releaseScm(); owner.dispose();
});
test('state updates name their repository while membership changes emit undefined', async () => {
  const { owner, settled, openNative, providerOptions } = setup(); await settled();
  const events = []; owner.onDidChange(repository => events.push(repository));
  owner.repositories[0].emitState(); assert.equal(events.pop(), owner.repositories[0]);
  await openNative('/other'); await settled(); assert.ok(events.includes(undefined));
  assert.equal(providerOptions().isCaseSensitive, process.platform !== 'win32');
  await owner.releaseScm(); owner.dispose();
});


test('branch picker is bound to its live ESKA root and rejects stale ownership and dirty editors', async () => {
  const forms = [];
  const { owner, commands, calls, picks, setPick, settled, vscode, Uri, EskaRepository } = setup({ pendingFormPaths: () => forms });
  await settled(); owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  const repository = owner.repositories[0]; assert.ok(repository instanceof EskaRepository); assert.equal(repository.branchStatusEnabled, true);
  const checkout = commands.get('eska.explorer.scm.checkout'); setPick('feature');
  await checkout('/other'); assert.equal(picks.length, 0);
  await checkout('/repo'); assert.deepEqual(calls.at(-1), ['checkout', '/repo', 'feature']);
  assert.match(picks[0].options.title, /\/repo/);
  const writes = () => calls.filter(call => call[0] === 'checkout').length;
  forms.push('/repo/config/Form.xml');
  await checkout('/repo'); assert.equal(writes(), 1);
  forms.splice(0, 1, '/another-repo/Form.xml');
  vscode.workspace.textDocuments = [{ isDirty: true, uri: Uri.file('/repo/file') }];
  await checkout('/repo'); assert.equal(writes(), 1);
  vscode.workspace.textDocuments = [];
  vscode.window.tabGroups = { all: [{ tabs: [{ isDirty: true, input: { uri: Uri.file('/repo/notebook') } }] }] };
  await checkout('/repo'); assert.equal(writes(), 1);
  vscode.window.tabGroups = { all: [] };
  vscode.workspace.textDocuments = [{ isDirty: true, uri: { scheme: 'untitled', fsPath: '/repo/new-file' } }];
  await checkout('/repo'); assert.equal(writes(), 1);
  vscode.workspace.textDocuments = [];
  setPick(async items => { owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'both' }]); await settled(); return items[1]; });
  await checkout('/repo'); assert.equal(writes(), 1); assert.equal(repository.branchStatusEnabled, false);
  await checkout('/repo'); assert.equal(writes(), 1);
  await owner.releaseScm(); owner.dispose();
});


test('restored SCM readers wait for project authority and work in native-only mode without status', async () => {
  const { owner, reader, calls, settled, EskaRepository } = setup({ nativeRoots: [] });
  await settled(); let completed = false;
  const pending = reader('/repo').then(value => { completed = true; return value; });
  await settled(); assert.equal(completed, false);
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'vscode' }]);
  const restored = await pending; assert.ok(restored instanceof EskaRepository);
  assert.equal(restored.rootUri.fsPath, '/repo'); assert.equal(restored.mutationsAvailable, false); assert.equal(restored.cacheBlobs, false);
  assert.equal(await reader('/repo'), restored); assert.equal(await reader('/outside'), undefined);
  assert.equal(calls.filter(call => call[0] === 'status').length, 0);
  owner.setScmProjects([]); await settled(); assert.equal(await reader('/repo'), undefined);
  await owner.releaseScm(); owner.dispose();
});

test('untrusted workspace cannot authorize restored blob readers', async () => {
  const { owner, reader, settled, discoveryCount } = setup({ trusted: false });
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'vscode' }]); await settled();
  assert.equal(await reader('/repo'), undefined); assert.equal(discoveryCount(), 0);
  await owner.releaseScm(); owner.dispose();
});

test('restored readers reuse the ready monitored owner and fall back across mode changes without rediscovery', async () => {
  const { owner, reader, settled, discoveryCount } = setup({ nativeRoots: [] });
  await settled(); owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  const monitored = owner.repositories[0], count = discoveryCount();
  assert.equal(await reader('/repo'), monitored); assert.equal(await reader('/repo'), monitored);
  assert.equal(discoveryCount(), count);
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'vscode' }]); await settled();
  const fallback = await reader('/repo'); assert.notEqual(fallback, monitored); assert.equal(fallback.cacheBlobs, false);
  assert.equal(discoveryCount(), count);
  owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await settled();
  assert.equal(await reader('/repo'), owner.repositories[0]); assert.notEqual(await reader('/repo'), fallback);
  assert.equal(await reader('/outside'), undefined); assert.equal(discoveryCount(), count);
  await owner.releaseScm(); owner.dispose();
});


test('GigaCode generates a draft for exactly the borrowed ESKA repository and closes it afterward', async t => {
  const h = setup({ nativeRoots: ['/other', '/repo'], apiKeepsClosed: true, wrapNativeRepository: true });
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await h.settled();
  const target = h.owner.api.getRepository(h.Uri.file('/repo'));
  assert.ok(target instanceof h.EskaRepository);
  target.inputBox.value = 'draft';
  h.repositories[0].inputBox.value = 'other';
  h.setGenerate(native => {
    assert.equal(native.inputBox.value, 'draft');
    assert.equal(native.state.indexChanges.length, 1);
    assert.equal(h.owner.api.getRepository(h.Uri.file('/repo')), target);
    native.inputBox.value = 'GigaCode draft';
  });
  await h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage');
  await h.settled();
  assert.deepEqual(h.calls.slice(-3), [['git.openRepository', '/repo'], ['gigacode.new.generateCommitMessage', '/repo'], ['git.close', '/repo']]);
  assert.equal(h.owner.api.getRepository(h.Uri.file('/repo')), target);
  assert.equal(target.inputBox.value, 'GigaCode draft');
  assert.equal(h.repositories[0].inputBox.value, 'other');
  assert.equal(h.repositories.length, 1);
});

test('a failed generator leaves an ESKA draft intact and releases the temporary repository', async t => {
  const h = setup({ apiKeepsClosed: true });
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await h.settled();
  const target = h.owner.repositories[0];
  target.inputBox.value = 'draft';
  h.setGenerate(native => { native.inputBox.value = 'incomplete generation'; throw new Error('generator failed'); });
  await assert.rejects(h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage'), /generator failed/);
  assert.equal(target.inputBox.value, 'draft');
  assert.equal(h.repositories.length, 0);
  assert.equal(h.owner.repositories[0], target);
});

for (const mode of ['both', 'eska']) {
  test(`GigaCode skips an empty index in ${mode} mode`, async t => {
    const h = setup();
    t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
    h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode }]); await h.settled();
    const target = h.owner.repositories[0];
    target.inputBox.value = 'draft';
    h.setReadIndex(() => []);
    await assert.rejects(h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage'), /scmGenerationNothingStaged/);
    assert.ok(!h.calls.some(([id]) => id === 'gigacode.new.generateCommitMessage'));
    assert.equal(target.inputBox.value, 'draft');
    assert.equal(h.repositories.length, mode === 'eska' ? 0 : 1);
  });

  test(`GigaCode returning without updating the field is visible in ${mode} mode`, async t => {
    const h = setup();
    t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
    h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode }]); await h.settled();
    const target = h.owner.repositories[0];
    h.setGenerate(() => {});
    await assert.rejects(h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage'), /scmGenerationEmpty/);
    target.inputBox.value = 'existing draft';
    await h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage');
    assert.equal(h.notices.at(-1), 'scmGenerationUnchanged');
    assert.equal(target.inputBox.value, 'existing draft');
  });
}

test('a blank GigaCode response cannot replace an ESKA draft', async t => {
  const h = setup();
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await h.settled();
  const target = h.owner.repositories[0];
  target.inputBox.value = 'existing draft';
  h.setGenerate(native => { native.inputBox.value = '  '; });
  await assert.rejects(h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage'), /scmGenerationEmpty/);
  assert.equal(target.inputBox.value, 'existing draft');
  assert.equal(h.repositories.length, 0);
});

test('an edit during generation wins over the generated draft', async t => {
  const h = setup({ apiKeepsClosed: true });
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await h.settled();
  const target = h.owner.repositories[0];
  target.inputBox.value = 'original';
  h.setGenerate(native => {
    target.inputBox.value = 'edited during generation';
    native.inputBox.value = 'generated';
  });
  await h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage');
  await h.settled();
  assert.equal(target.inputBox.value, 'edited during generation');
  assert.equal(h.repositories.length, 0);
});

test('a failed generation keeps the changed shared draft until restoration is requested', async t => {
  const h = setup();
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'both' }]); await h.settled();
  const target = h.owner.repositories[0];
  target.inputBox.value = 'existing draft';
  h.setGenerate(native => { native.inputBox.value = 'partial'; throw new Error('failed'); });
  await h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage');
  assert.equal(target.inputBox.value, 'partial');
  assert.equal(h.notices.at(-1), 'scmGenerationFailedDraftChanged');
  assert.equal(h.repositories.length, 1);
});

test('restoring the original shared draft is optional and checks for later edits', async t => {
  const h = setup();
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'both' }]); await h.settled();
  const target = h.owner.repositories[0];
  h.setGenerate(native => { native.inputBox.value = 'partial'; throw new Error('failed'); });
  target.inputBox.value = 'original';
  h.setWarning(action => action);
  await h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage');
  await h.settled();
  assert.equal(target.inputBox.value, 'original');
  let answer;
  h.setWarning(() => new Promise(resolve => { answer = resolve; }));
  await h.owner.runNativeToolbarCommand(target, 'gigacode.new.generateCommitMessage');
  assert.equal(target.inputBox.value, 'partial');
  target.inputBox.value = 'later user edit';
  answer('scmRestoreCommitDraft');
  await h.settled();
  assert.equal(target.inputBox.value, 'later user edit');
});

test('ESKA retains the native repository kind for worktree menus', async t => {
  const h = setup();
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.repositories[0].kind = 'worktree';
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'eska' }]); await h.settled();
  assert.equal(h.owner.repositories[0].kind, 'worktree');
});

test('both panels choose one independent source in each mode', async t => {
  const h = setup();
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  for (const mode of ['eska', 'both', 'vscode', 'eska']) {
    h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode }]);
    await h.settled();
    const [source] = h.owner.scmPanelSources;
    assert.equal(source.state, 'ready');
    assert.equal(source.mode, mode);
    assert.equal(source.repository, h.owner.repositories[0]);
    assert.equal(source.data instanceof h.EskaRepository, mode !== 'vscode');
    if (mode === 'vscode') assert.notEqual(source.history, source.data);
    else assert.equal(source.history, source.data);
    assert.equal(h.repositories.length, mode === 'eska' ? 0 : 1);
  }
});

test('both stays on ESKA for loading and terminal failures, without affecting a separate native project', async t => {
  const h = setup({ delayMonitor: true, folders: ['/repo', '/other'], nativeRoots: ['/repo', '/other'] });
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  const targets = [{ root: '/repo', projectExecutable: '/project', mode: 'both' },
    { root: '/other', projectExecutable: '/missing', mode: 'vscode' }];
  h.owner.setScmProjects(targets);
  await h.settled();
  assert.equal(h.owner.scmPanelSource('/repo').state, 'loading');
  assert.equal(h.owner.scmPanelSource('/repo').data, undefined);
  assert.equal(h.owner.scmPanelSource('/other').state, 'ready');
  assert.equal(h.owner.scmPanelSource('/other').data, h.repositories.find(repo => repo.rootUri.fsPath === '/other'));
  h.failMonitor('/repo'); await h.settled();
  assert.equal(h.owner.scmPanelSource('/repo').state, 'unavailable');
  assert.equal(h.owner.scmPanelSource('/repo').data, undefined);
  h.owner.retryScm(); await h.settled();
  assert.equal(h.owner.scmPanelSource('/repo').state, 'loading');
  h.readyMonitor('/repo'); await h.settled();
  assert.ok(h.owner.scmPanelSource('/repo').data instanceof h.EskaRepository);
  h.owner.setScmProjects(targets.map(target => ({ ...target, mode: 'vscode' }))); await h.settled();
  assert.equal(h.owner.scmPanelSource('/repo').data, h.repositories.find(repo => repo.rootUri.fsPath === '/repo'));
  assert.equal(h.repositories.length, 2);
});

test('startup recovery does not overwrite a newer native draft', async t => {
  const h = setup({ recovery: [{ root: '/repo', draft: 'previous ESKA draft' }] });
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.repositories[0].inputBox.value = 'new native draft';
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/missing', mode: 'vscode' }]);
  await h.settled();
  assert.equal(h.repositories[0].inputBox.value, 'new native draft');
});

test('vscode mode never starts ESKA on explicit Git disablement', async t => {
  const h = setup({ gitEnabled: false });
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo', projectExecutable: '/project', mode: 'vscode' }]);
  await h.settled();
  assert.equal(h.owner.scmPanelSource('/repo').state, 'unavailable');
  assert.equal(h.owner.scmPanelSource('/repo').history, undefined);
  assert.equal(h.discoveryCount(), 0);
  assert.deepEqual(h.calls, []);
});

test('one shared checkout uses both with vscode listed first and no native repository', async t => {
  const h = setup({ nativeRoots: [], folders: ['/repo/one', '/repo/two'] });
  t.after(async () => { await h.owner.releaseScm(); h.owner.dispose(); });
  h.owner.setScmProjects([{ root: '/repo/one', projectExecutable: '/old', mode: 'vscode' },
    { root: '/repo/two', projectExecutable: '/project', mode: 'eska' }]);
  await h.settled();
  assert.equal(h.owner.scmPanelSources.length, 1);
  assert.equal(h.owner.scmPanelSource('/repo').mode, 'both');
  assert.ok(h.owner.scmPanelSource('/repo').data instanceof h.EskaRepository);
  assert.equal(h.discoveryCount(), 1);
});
