import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm, realpath, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
function load(real = false, content = Buffer.from([255, 254, 65, 0]).toString("base64"), handler, overrides = {}) {
  const url = process.env.ESKA_SCM_TEST_OUT_DIR ? pathToFileURL(resolve(process.env.ESKA_SCM_TEST_OUT_DIR, "scm-repository.js")) : new URL('../out/scm-repository.js', import.meta.url), module = { exports: {} }, require = createRequire(url);
  const calls = [], controls = [];
  class Uri {
    constructor(fsPath, scheme = 'file', query = '', fragment = '') { Object.assign(this, { fsPath, scheme, query, fragment }); }
    static file(path) { return new Uri(path); }
    with(update) { return Object.assign(new Uri(this.fsPath, this.scheme, this.query, this.fragment), update); }
  }
  class EventEmitter { listeners = new Set(); event = fn => { this.listeners.add(fn); return { dispose: () => this.listeners.delete(fn) }; }; fire(value) { for (const fn of this.listeners) fn(value); } dispose() { this.listeners.clear(); } }
  const vscode = { scm: { createSourceControl(id, label, rootUri) { const control = { id, label, rootUri, inputBox: {}, disposed: false, dispose() { this.disposed = true; } }; controls.push(control); return control; } }, Uri, EventEmitter, workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) }, Disposable: class { constructor(fn) { this.dispose = fn; } }, FileType: { File: 1 }, FilePermission: { Readonly: 1 }, FileChangeType: { Changed: 1, Deleted: 3 }, FileSystemError: { NoPermissions: () => new Error('readonly'), FileNotFound: () => new Error('missing') } };
  runInNewContext('(function(require,module,exports){' + readFileSync(url, 'utf8') + '\n})', { process, Buffer, AbortController, AbortSignal, Uint8Array })(name => {
    if (name in overrides) return overrides[name];
    if (name === 'vscode') return vscode;
    if (name === './scm-monitor.js') {
      if (!real) return { parseScmSnapshot: data => data };
      const nested = { exports: {} }, childUrl = new URL('./scm-monitor.js', url);
      runInNewContext('(function(require,module,exports){' + readFileSync(childUrl, 'utf8') + '\n})', { process, Buffer, TextDecoder, setTimeout, clearTimeout, setInterval, clearInterval })(name => name === 'vscode' ? vscode : require(name), nested, nested.exports);
      return nested.exports;
    }
    if (name === './runtime-tools.js' && !real) return { runtimeJson: async (exe, args, options) => { calls.push(args); calls.inputs ??= []; calls.inputs.push(options.input); const data = handler ? await handler(args, options, calls.length) : args[3] === 'scm-blob' ? { content } : {}; return args[2] === 'switch' || data?.operation ? data : { schema_version: 1, operation: args[3].replaceAll('-', '_'), error: null, data }; } };
    return require(name);
  }, module, module.exports);
  return { ...module.exports, vscode, calls, controls };
}
test('maps HEAD/index and all conflict stages without silently accepting revisions', () => {
  const { revisionForRef } = load();
  for (const [ref, revision] of [['HEAD', 'head'], ['', 'index'], ['~', 'index'], ['~1', 'base'], ['~2', 'ours'], ['~3', 'theirs']]) assert.equal(revisionForRef(ref), revision);
  assert.throws(() => revisionForRef('main'));
});
test('read-only provider retains raw BOM bytes and rejects foreign roots and paths', async () => {
  const { EskaRepository, EskaScmFileSystemProvider, vscode, calls } = load();
  const root = resolve('repo'), repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  const provider = new EskaScmFileSystemProvider(value => value === root ? repo : undefined);
  const uri = repo.toGitUri(vscode.Uri.file(resolve(root, 'file.bsl')), '~2');
  assert.deepEqual(Buffer.from(await provider.readFile(uri)), Buffer.from([255, 254, 65, 0]));
  assert.deepEqual(Array.from(calls[0]), ['--project-dir', root, '__bridge', 'scm-blob', '--revision', 'ours', '--', 'file.bsl']);
  assert.throws(() => repo.toGitUri(vscode.Uri.file(resolve(root, '../outside')), 'HEAD'));
  await assert.rejects(provider.readFile(uri.with({ query: JSON.stringify({ root: resolve('other'), revision: 'head' }) })));
  assert.throws(() => provider.writeFile(uri, Buffer.alloc(0)));
  repo.dispose(); await assert.rejects(provider.readFile(uri));
});
test('accept publishes resident arrays without invoking status commands', () => {
  const { EskaRepository, calls } = load(), repo = new EskaRepository(resolve('repo'), '/bin/eska-vcs', key => key);
  const snapshot = { branch: 'main', commit: 'a'.repeat(40), indexChanges: [], workingTreeChanges: [], mergeChanges: [], untrackedChanges: [] };
  repo.accept(snapshot); assert.equal(repo.state.indexChanges, snapshot.indexChanges); assert.equal(repo.state.HEAD.commit, snapshot.commit); assert.equal(calls.length, 0);
  repo.dispose();
});

test('mutations use one bounded stdin batch and capability rejects writes', async () => {
  const { EskaRepository, calls } = load(), root = resolve('repo');
  const repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  await repo.add([resolve(root, 'a'), resolve(root, 'a'), resolve(root, 'b')]);
  assert.deepEqual(Array.from(calls[0]), ['--project-dir', root, '__bridge', 'scm-files', 'stage', '--paths-stdin']);
  assert.deepEqual(Array.from(calls.inputs[0]), ['a', 'b']);
  await repo.add(Array.from({ length: 2049 }, (_, n) => resolve(root, String(n))));
  const writes = calls.filter(args => args[3] === "scm-files");
  assert.equal(writes.length, 3);
  const count = calls.length;
  const readonly = new EskaRepository(root, '/bin/eska-vcs', key => key, false);
  await assert.rejects(readonly.clean([resolve(root, 'a')]));
  assert.equal(calls.length, count);
  repo.dispose(); readonly.dispose();
});

async function fixtureRoot(prefix) {
  const playground = resolve(process.env.ESKA_TEST_ROOT ?? '../eska-playground');
  await mkdir(playground, { recursive: true });
  return mkdtemp(join(await realpath(playground), prefix));
}
test('workspace aliases discover only their own root and snapshots retain the alias paths', async () => {
  const sandbox = await fixtureRoot('explorer-scm-alias-');
  try {
    const root = join(sandbox, 'repository'), alias = join(sandbox, 'alias'), foreign = join(sandbox, 'foreign');
    await mkdir(root); await mkdir(foreign); await symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
    let reportedRoot = root, cleanSwitch = false;
    const { discoverScmRoot } = load(false, '', () => ({ root: reportedRoot, root_encoding: 'utf-8', safe_switch_available: true, clean_switch_available: cleanSwitch }), {
      './tooling/inspect.js': { findTool: async () => '/bin/eska-vcs' },
    });
    const target = await discoverScmRoot(alias, '/bin/eska-project');
    assert.equal(target.root, alias);
    assert.equal(target.safeSwitchAvailable, false);
    cleanSwitch = true;
    assert.equal((await discoverScmRoot(alias, '/bin/eska-project')).safeSwitchAvailable, true);
    reportedRoot = foreign;
    assert.equal(await discoverScmRoot(alias, '/bin/eska-project'), undefined);
    const url = process.env.ESKA_SCM_TEST_OUT_DIR ? pathToFileURL(resolve(process.env.ESKA_SCM_TEST_OUT_DIR, 'scm-monitor.js')) : new URL('../out/scm-monitor.js', import.meta.url), require = createRequire(url), module = { exports: {} };
    const { vscode } = load();
    runInNewContext('(function(require,module,exports){' + readFileSync(url, 'utf8') + '\n})',
      { process, Buffer, TextDecoder, setTimeout, clearTimeout, setInterval, clearInterval })(name => name === 'vscode' ? vscode : require(name), module, module.exports);
    const value = { schema_version: 1, kind: 'snapshot', repository: { root, root_encoding: 'utf-8',
      head: 'attached', branch: 'main', branch_encoding: 'utf-8', commit: 'a'.repeat(40) },
      changes: [{ path: 'file.bsl', path_encoding: 'utf-8', index: null, worktree: 'modified' }] };
    const snapshot = module.exports.parseScmSnapshot(value, alias);
    assert.equal(snapshot.workingTreeChanges[0].uri.fsPath, join(alias, 'file.bsl'));
    assert.throws(() => module.exports.parseScmSnapshot({ ...value, repository: { ...value.repository, root: foreign } }, alias));
  } finally { await rm(sandbox, { recursive: true, force: true }); }
});

const backend = process.env.ESKA_VCS_TEST_BINARY ?? resolve('../eska/target/debug/eska-vcs');
test('real ESKA adapter stages, unstages and reads bytes through a workspace alias without vscode.git', { skip: !existsSync(backend) }, async () => {
  const sandbox = await fixtureRoot('explorer-scm-adapter-');
  const canonicalRoot = join(sandbox, 'repository'), root = join(sandbox, 'alias');
  await mkdir(canonicalRoot); await symlink(canonicalRoot, root, process.platform === 'win32' ? 'junction' : 'dir');
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  const { EskaRepository, EskaScmFileSystemProvider, vscode } = load(true);
  const repo = new EskaRepository(root, backend, key => key);
  const provider = new EskaScmFileSystemProvider(value => value === root ? repo : undefined);
  try {
    git('init', '-q'); git('config', 'user.name', 'ESKA Test'); git('config', 'user.email', 'test@example.invalid');
    const path = resolve(root, 'bom.bsl'), uri = vscode.Uri.file(path), first = Buffer.from([255, 254, 65, 0, 0, 255]), second = Buffer.from([255, 254, 66, 0, 0, 254]);
    await writeFile(path, first); git('add', '--', 'bom.bsl'); git('commit', '-qm', 'fixture');
    await writeFile(path, second); await repo.status();
    assert.equal(repo.state.workingTreeChanges.length, 1);
    const head = repo.toGitUri(uri, 'HEAD'), index = repo.toGitUri(uri, '');
    assert.deepEqual(Buffer.from(await provider.readFile(head)), first);
    await repo.add([path]); assert.equal(repo.state.indexChanges.length, 1); assert.equal(repo.state.workingTreeChanges.length, 0);
    assert.deepEqual(Buffer.from(await provider.readFile(index)), second);
    assert.equal((await provider.stat(index)).size, second.length);
    await repo.revert([path]); assert.equal(repo.state.indexChanges.length, 0); assert.equal(repo.state.workingTreeChanges.length, 1);
    assert.deepEqual(Buffer.from(await provider.readFile(index)), first);
    assert.deepEqual(Buffer.from(await provider.readFile(head)), first);
  } finally { provider.dispose(); repo.dispose(); await rm(sandbox, { recursive: true, force: true }); }
});

test('stat reuses blob reads and snapshot publication refreshes cached diff URIs', async () => {
  const { EskaRepository, EskaScmFileSystemProvider, vscode, calls } = load();
  const root = resolve('repo'), repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  const provider = new EskaScmFileSystemProvider(() => repo), uri = repo.toGitUri(vscode.Uri.file(resolve(root, 'a')), '');
  const events = []; provider.onDidChangeFile(event => events.push(event));
  const before = await provider.stat(uri); await provider.readFile(uri); assert.equal(calls.length, 1);
  repo.accept({ branch: 'main', commit: 'a'.repeat(40), indexChanges: [], workingTreeChanges: [], mergeChanges: [], untrackedChanges: [] });
  const after = await provider.stat(uri); assert.equal(calls.length, 2); assert.ok(after.mtime > before.mtime); assert.equal(events.length, 1);
  provider.dispose(); repo.dispose();
});
test('maximum backend binary payload decodes without regexp stack growth', async () => {
  const bytes = Buffer.alloc(32 * 1024 * 1024, 255);
  const { EskaRepository, vscode } = load(false, bytes.toString('base64'));
  const root = resolve('repo'), repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  const result = await repo.readBlob(vscode.Uri.file(resolve(root, 'binary')), 'head');
  assert.equal(result.length, bytes.length); assert.equal(Buffer.compare(result, bytes), 0); repo.dispose();
});

const snapshot = commit => ({ branch: 'main', commit: commit.repeat(40), indexChanges: [], workingTreeChanges: [], mergeChanges: [], untrackedChanges: [] });
const until = async predicate => { for (let n = 0; n < 30; n++) { if (predicate()) return; await new Promise(resolve => setImmediate(resolve)); } throw new Error('No progress'); };
test('large selections obey both JSON limits, preserve selection and keep rename endpoints together', async () => {
  const { EskaRepository, calls, vscode } = load(), root = resolve('repo');
  const repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  const state = snapshot('a');
  state.indexChanges = [{ uri: vscode.Uri.file(resolve(root, 'new')), originalUri: vscode.Uri.file(resolve(root, 'old')), status: 3 }];
  repo.accept(state);
  const selected = [...Array.from({ length: 2047 }, (_, n) => String(n)), 'old', ...Array.from({ length: 1300 }, (_, n) => 'ю'.repeat(120) + String(n)), 'new'];
  await repo.revert(selected.map(path => resolve(root, path)));
  const batches = calls.flatMap((args, n) => args[3] === 'scm-files' ? [calls.inputs[n]] : []);
  assert.ok(batches.length >= 3);
  for (const batch of batches) { assert.ok(batch.length <= 2048); assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 262144); }
  assert.deepEqual(batches.flat().sort(), selected.toSorted());
  const renameBatch = batches.find(batch => batch.includes('old')); assert.ok(renameBatch.includes('new'));
  repo.dispose();
});
test('later batch failure reports localized partial completion and refreshes once', async () => {
  let writes = 0;
  const { EskaRepository, calls } = load(false, '', async args => {
    if (args[3] === 'scm-files' && ++writes === 2) throw new Error('backend failure');
    return snapshot('b');
  });
  const root = resolve('repo'), repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  await assert.rejects(repo.clean(Array.from({ length: 3000 }, (_, n) => resolve(root, String(n)))), { message: 'scmPartialFiles' });
  assert.equal(writes, 2); assert.equal(calls.filter(args => args[3] === 'scm-status').length, 1); assert.equal(repo.state.HEAD.commit, 'b'.repeat(40));
  repo.dispose();
});
test('confirmed unstage invalidates only the selected index URI before full status completes', async () => {
  let release, indexed = 'before';
  const { EskaRepository, EskaScmFileSystemProvider, vscode, calls } = load(false, '', async args => {
    if (args[3] === 'scm-unstage-modified') { indexed = 'after'; return { applied: true }; }
    if (args[3] === 'scm-status') return new Promise(resolve => { release = resolve; });
    return { content: Buffer.from(indexed).toString('base64') };
  });
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key);
  const provider = new EskaScmFileSystemProvider(() => repo);
  repo.exactUnstageAvailable = true;
  const uri = vscode.Uri.file(resolve(root, 'selected')), other = vscode.Uri.file(resolve(root, 'neighbor'));
  const target = repo.toGitUri(uri, '~'), neighbor = repo.toGitUri(other, '~'), head = repo.toGitUri(uri, 'HEAD');
  for (const file of [target, neighbor, head]) await provider.readFile(file);
  const events = []; provider.onDidChangeFile(list => events.push(...list.map(e => e.uri)));
  const pending = repo.unstageModified(uri, { head:'a'.repeat(40), headRef:'refs/heads/main', id:'b'.repeat(40), mode:0o100644 }, () => {});
  await until(() => release);
  assert.equal(events.length, 1); assert.equal(events[0], target);
  assert.equal(Buffer.from(await provider.readFile(target)).toString(), 'after');
  assert.equal(Buffer.from(await provider.readFile(neighbor)).toString(), 'before');
  assert.equal(Buffer.from(await provider.readFile(head)).toString(), 'before');
  release(snapshot('a')); assert.equal(await pending, true);
  assert.equal(calls.filter(args => args[3] === 'scm-status').length, 1);
  repo.dispose(); provider.dispose();
});
test('a synchronous Unstage refusal leaves the repository ready for another action', async () => {
  const { EskaRepository, vscode, calls } = load(false, '', args => args[3] === 'scm-unstage-modified'
    ? { applied: true } : snapshot('a'));
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key);
  repo.exactUnstageAvailable = true;
  const uri = vscode.Uri.file(resolve(root, 'selected')), version = { head: 'a'.repeat(40), headRef:'refs/heads/main', id: 'b'.repeat(40), mode: 0o100644 };
  try {
    await assert.rejects(repo.unstageModified(uri, version, () => { throw Error('stale'); }), /stale/);
    assert.equal(calls.length, 0);
    await repo.status();
    assert.equal(await repo.unstageModified(uri, version, () => {}), true);
    assert.equal(calls.filter(a => a[3] === 'scm-unstage-modified').length, 1);
  } finally { repo.dispose(); }
});
test('matching resident and explicit status publish once and refresh same-status index bytes', async () => {
  const reads = [];
  let content = 'before';
  const { EskaRepository, vscode, calls } = load(false, '', args => args[3] === 'scm-blob'
    ? { content: Buffer.from(content).toString('base64') }
    : new Promise(resolve => reads.push(resolve)));
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key);
  const state = () => {
    const uri = vscode.Uri.file(resolve(root, 'file'));
    return { ...snapshot('a'), indexChanges: [{ uri, originalUri: uri, status: 0 }] };
  };
  repo.accept(state());
  assert.equal(Buffer.from(await repo.readBlob(vscode.Uri.file(resolve(root, 'file')), 'index')).toString(), 'before');
  let events = 0;
  repo.state.onDidChange(() => events++);
  content = 'after';
  const pending = repo.status();
  repo.accept(state());
  reads.shift()(state());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads.length, 0);
  await pending;
  assert.equal(events, 1);
  assert.equal(calls.filter(args => args[3] === 'scm-status').length, 1);
  assert.equal(Buffer.from(await repo.readBlob(vscode.Uri.file(resolve(root, 'file')), 'index')).toString(), 'after');
  repo.dispose();
});

test('same rename destination with a different source still reconciles', async () => {
  const reads = [];
  const { EskaRepository, vscode } = load(false, '', () => new Promise(resolve => reads.push(resolve)));
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key);
  const uri = vscode.Uri.file(resolve(root, 'dest'));
  const state = source => ({ ...snapshot('a'), indexChanges: [{ uri, originalUri: vscode.Uri.file(resolve(root, source)), renameUri: uri, status: 3 }] });
  const pending = repo.status();
  repo.accept(state('first'));
  reads.shift()(state('second'));
  await until(() => reads.length === 1);
  reads.shift()(state('final'));
  await pending;
  assert.equal(repo.state.indexChanges[0].originalUri.fsPath, resolve(root, 'final'));
  repo.dispose();
});
test('monitor events during status reconcile once and continuous updates never loop', async () => {
  const releases = [];
  const { EskaRepository, calls } = load(false, '', args => new Promise(resolve => releases.push(resolve)));
  const repo = new EskaRepository(resolve('repo'), '/bin/eska-vcs', key => key), events = [];
  repo.state.onDidChange(() => events.push(repo.state.HEAD.commit));
  const status = repo.status(); repo.accept(snapshot('b')); releases.shift()(snapshot('a'));
  await until(() => releases.length === 1);
  repo.accept(snapshot('d')); releases.shift()(snapshot('c'));
  await status;
  assert.equal(repo.state.HEAD.commit, 'd'.repeat(40)); assert.equal(events.length, 1); assert.equal(calls.length, 2);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(calls.length, 2);
  repo.dispose();
});
test('resident event during writes is superseded by post-write status and not lost on failure', async () => {
  let release;
  const { EskaRepository } = load(false, '', args => args[3] === 'scm-files' ? new Promise((resolve, reject) => { release = reject; }) : snapshot('c'));
  const root = resolve('repo'), repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  const write = repo.add([resolve(root, 'a')]); repo.accept(snapshot('b')); release(new Error('failed'));
  await assert.rejects(write); assert.equal(repo.state.HEAD.commit, 'c'.repeat(40)); repo.dispose();
});

test('branch status follows resident HEAD, uses exact root and disposes without any status requests', () => {
  const { EskaRepository, SCM_CHECKOUT, controls, calls } = load();
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key);
  repo.accept({ ...snapshot('a'), head: 'attached' }); repo.setBranchStatus(true);
  const control = controls[0];
  assert.equal(control.rootUri.fsPath, root); assert.equal(control.inputBox.visible, false);
  assert.equal(control.statusBarCommands[0].title, '$(git-branch) main');
  assert.equal(control.statusBarCommands[0].command, SCM_CHECKOUT);
  assert.deepEqual(Array.from(control.statusBarCommands[0].arguments), [root]);
  repo.accept({ ...snapshot('b'), head: 'detached', branch: undefined });
  assert.equal(control.statusBarCommands[0].title, '$(git-commit) bbbbbbb');
  repo.accept({ ...snapshot('a'), head: 'unborn', branch: 'new', commit: undefined });
  assert.equal(control.statusBarCommands[0].title, '$(git-branch) new');
  repo.setBranchStatus(false); assert.equal(control.disposed, true); assert.equal(repo.branchStatusEnabled, false);
  repo.setBranchStatus(true); assert.equal(controls.length, 2);
  repo.dispose(); assert.equal(controls[1].disposed, true); assert.equal(calls.length, 0);
});

test('selecting a local ref runs the public literal switch with an empty shelf result and refreshes once', async () => {
  const { EskaRepository, calls } = load(false, '', (args, options) => {
    if (args[2] === 'switch') {
      assert.equal(options.timeout, 0);
      assert.equal(options.signal, undefined);
      return { schema_version: 1, operation: 'switch', dry_run: false, branch: args.at(-1), saved: null, restored: null };
    }
    if (args[3] === 'scm-branches') return { branches: [{ name: 'main', name_encoding: 'utf-8' }, { name: 'feature/кириллица', name_encoding: 'utf-8' }, { name: '%FF', name_encoding: 'percent' }] };
    return snapshot('b');
  });
  const root = resolve('repo'), old = new EskaRepository(root, '/eska-vcs', key => key, true, true);
  await assert.rejects(old.checkout('main'), { message: 'scmBranchUpdateRequired' });
  assert.equal(calls.length, 0); old.dispose();
  const repo = new EskaRepository(root, '/eska-vcs', key => key, true, true, true, false, true, true);
  assert.deepEqual(Array.from(await repo.branches()), ['main', 'feature/кириллица']);
  const result = await repo.branchAction({ target: { kind: 'local', name: 'feature/кириллица' } });
  assert.equal(result.saved, false);
  assert.equal(result.restored, false);
  assert.deepEqual(Array.from(calls[1]), ['--project-dir', root, 'switch', '--format', 'json', '--', 'feature/кириллица']);
  assert.equal(calls.filter(args => args[3] === 'scm-status').length, 1);
  assert.equal(repo.state.HEAD.commit, 'b'.repeat(40)); repo.dispose();
});

test('verified checkout publishes before the fallback read and preserves a later external HEAD', async () => {
  let finishRead;
  const commit = 'b'.repeat(40);
  const { EskaRepository } = load(false, '', args => args[2] === 'switch'
    ? { schema_version: 1, operation: 'switch', dry_run: false, branch: 'feature', saved: null, restored: null, verified_commit: commit }
    : new Promise(resolve => { finishRead = resolve; }));
  const repo = new EskaRepository(resolve('repo'), '/eska-vcs', key => key, true, true, true, false, true, true);
  repo.accept(snapshot('a'));
  const switching = repo.checkout('feature');
  await new Promise(setImmediate);
  assert.equal(repo.state.HEAD.name, 'feature');
  assert.equal(repo.state.HEAD.commit, commit);
  finishRead(snapshot('c'));
  await switching;
  assert.equal(repo.state.HEAD.commit, 'c'.repeat(40));
  repo.dispose();
});

test('only a matching complete monitor snapshot can replace the fallback status after checkout', async () => {
  for (const externalWrite of [false, true]) {
    const root = resolve('repo'), clean = { ...snapshot('b'), head: 'attached' };
    const { EskaRepository, vscode, calls } = load(false, '', args => {
      if (args[2] !== 'switch') return changed;
      repo.accept(externalWrite ? changed : clean);
      return { schema_version: 1, operation: 'switch', dry_run: false, branch: 'main', saved: null,
        restored: null, verified_commit: clean.commit };
    });
    const uri = vscode.Uri.file(resolve(root, 'late.xml'));
    const changed = { ...clean, workingTreeChanges: [{ uri, originalUri: uri, status: 5 }] };
    const repo = new EskaRepository(root, '/eska-vcs', key => key, true, true, true, false, true, true);
    await repo.checkout('main');
    assert.equal(calls.filter(args => args[3] === 'scm-status').length, Number(externalWrite));
    assert.equal(repo.state.workingTreeChanges.length, Number(externalWrite));
    repo.dispose();
  }
});

test('a late monitor confirmation cancels only the verified checkout read and reconciles a subsequent write', async () => {
  for (const order of ['match', 'match-then-write', 'write-then-match']) {
    let started, finish, signal;
    const reading = new Promise(resolve => { started = resolve; });
    const root = resolve('repo'), clean = { ...snapshot('b'), head: 'attached' };
    const { EskaRepository, vscode, calls } = load(false, '', (args, options) => {
      if (args[2] === 'switch') return { schema_version: 1, operation: 'switch', dry_run: false, branch: 'main',
        saved: null, restored: null, verified_commit: clean.commit };
      if (signal) return dirty;
      signal = options.signal;
      started();
      return new Promise((resolve, reject) => {
        finish = resolve;
        signal.addEventListener('abort', () => reject(new Error('status cancelled')), { once: true });
      });
    });
    const repo = new EskaRepository(root, '/eska-vcs', key => key, true, true, true, false, true, true);
    const uri = vscode.Uri.file(resolve(root, 'external.xml'));
    const dirty = { ...clean, workingTreeChanges: [{ uri, originalUri: uri, status: 5 }] };
    const switching = repo.checkout('main');
    await reading;
    if (order === 'write-then-match') repo.accept(dirty);
    repo.accept(clean);
    if (order === 'match-then-write') repo.accept(dirty);
    assert.equal(signal.aborted, order !== 'write-then-match');
    finish(dirty);
    await switching;
    assert.equal(repo.state.workingTreeChanges.length, Number(order !== 'match'));
    assert.equal(calls.filter(args => args[3] === 'scm-status').length, order === 'match' ? 1 : 2);
    repo.dispose();
  }
});

test('checkout domain failures retain localized explanations and refresh the previous state', async () => {
  for (const [code, message] of [['command', 'scmBranchCheckoutFailed'], ['branch-missing', 'scmBranchMissing'],
    ['target-checked-out', 'scmBranchOccupied'], ['dirty', 'scmBranchPending'], ['source-changed', 'scmBranchChanged'], ['switch-needs-review', 'scmBranchReview'], ['command-after-switch', 'scmBranchCommandAfterSwitch HEAD — main.']]) {
    const { EskaRepository, calls } = load(false, '', args => args[2] === 'switch'
      ? { schema_version: 1, status: 'error', error: { code } } : snapshot('a'));
    const repo = new EskaRepository(resolve('repo'), '/eska-vcs', key => key, true, true, true, false, false, true);
    await assert.rejects(repo.checkout('feature'), { message });
    assert.equal(calls.filter(args => args[3] === 'scm-status').length, 1); repo.dispose();
  }
});

test('restored provider waits for an asynchronous owner and keeps URI alive across owner disposal', async () => {
  const { EskaRepository, EskaScmFileSystemProvider, vscode } = load();
  const root = resolve('repo'), first = new EskaRepository(root, '/eska-vcs', key => key);
  const second = new EskaRepository(root, '/eska-vcs', key => key);
  let ready, owner = new Promise(resolve => { ready = resolve; });
  const provider = new EskaScmFileSystemProvider(() => owner);
  const uri = first.toGitUri(vscode.Uri.file(resolve(root, 'module.bsl')), '');
  const read = provider.readFile(uri); let completed = false; read.then(() => { completed = true; });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(completed, false);
  ready(first); await read;
  const events = []; provider.onDidChangeFile(event => events.push(...event));
  owner = second; first.dispose(); assert.equal(events.length, 1);
  assert.equal(events[0].type, vscode.FileChangeType.Changed);
  assert.ok((await provider.readFile(uri)).length > 0);
  const foreign = uri.with({ query: JSON.stringify({ root: resolve('other'), revision: 'head' }) });
  await assert.rejects(provider.readFile(foreign));
  provider.dispose(); second.dispose();
});

test('read-only fallback never caches mutable HEAD or index blobs without a monitor', async () => {
  let reads = 0;
  const { EskaRepository, vscode, calls } = load(false, '', () => ({ content: Buffer.from(String(++reads)).toString('base64') }));
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key, false, false, false);
  const file = vscode.Uri.file(resolve(root, 'a'));
  assert.equal(Buffer.from(await repo.readBlob(file, 'index')).toString(), '1');
  assert.equal(Buffer.from(await repo.readBlob(file, 'index')).toString(), '2');
  assert.equal(Buffer.from(await repo.readBlob(file, 'head')).toString(), '3');
  assert.equal(calls.filter(args => args[3] === 'scm-status').length, 0); repo.dispose();
});

test('stat and read retain the monitored cache and use uncached content after ownership changes', async () => {
  const { EskaRepository, EskaScmFileSystemProvider, vscode, calls } = load();
  const root = resolve('repo'), monitored = new EskaRepository(root, '/eska-vcs', key => key);
  let owner = monitored;
  const fallback = new EskaRepository(root, '/eska-vcs', key => key, false, false, false);
  const provider = new EskaScmFileSystemProvider(() => owner), uri = monitored.toGitUri(vscode.Uri.file(resolve(root, 'a')), '');
  monitored.accept(snapshot('a'));
  await provider.stat(uri); await provider.readFile(uri); await provider.stat(uri);
  assert.equal(calls.length, 1);
  monitored.accept(snapshot('b')); await provider.stat(uri); await provider.readFile(uri);
  assert.equal(calls.length, 2);
  owner = fallback; monitored.dispose(); await provider.stat(uri); await provider.readFile(uri);
  assert.equal(calls.length, 4);
  const before = calls.length;
  await assert.rejects(provider.readFile(uri.with({ query: JSON.stringify({ root: resolve('outside'), revision: 'index' }) })));
  assert.equal(calls.length, before); provider.dispose(); fallback.dispose();
});

test('cacheless readers coalesce concurrent blobs but release completed values', async () => {
  let release;
  const { EskaRepository, EskaScmFileSystemProvider, vscode, calls } = load(false, '', () => new Promise(resolve => { release = resolve; }));
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key, false, false, false);
  const provider = new EskaScmFileSystemProvider(() => repo), uri = repo.toGitUri(vscode.Uri.file(resolve(root, 'a')), '');
  const stat = provider.stat(uri), read = provider.readFile(uri);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(calls.length, 1);
  release({ content: 'YQ==' }); await Promise.all([stat, read]);
  const next = provider.readFile(uri); await new Promise(resolve => setImmediate(resolve)); assert.equal(calls.length, 2);
  release({ content: 'Yg==' }); assert.equal(Buffer.from(await next).toString(), 'b');
  provider.dispose(); repo.dispose();
});

test('a multi-diff coalesces concurrent stat and read above the completed cache limit', async () => {
  const waiting = [];
  const { EskaRepository, EskaScmFileSystemProvider, vscode } = load(false, '', args =>
    new Promise(done => waiting.push({ path: args.at(-1), done })));
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key);
  const provider = new EskaScmFileSystemProvider(() => repo);
  const uris = Array.from({ length: 128 }, (_, i) => repo.toGitUri(vscode.Uri.file(resolve(root, 'file-' + i)), ''));
  try {
    const stats = uris.map(uri => provider.stat(uri)), reads = uris.map(uri => provider.readFile(uri));
    await new Promise(done => setImmediate(done));
    const count = waiting.length;
    for (const job of waiting) job.done({ content: Buffer.from(job.path).toString('base64') });
    const [sizes, contents] = await Promise.all([Promise.all(stats), Promise.all(reads)]);
    for (const [i, bytes] of contents.entries()) {
      assert.equal(Buffer.from(bytes).toString(), 'file-' + i);
      assert.equal(sizes[i].size, bytes.length);
    }
    assert.equal(count, uris.length);
  } finally { provider.dispose(); repo.dispose(); }
});

test('an invalidated index read completing late returns the newer bytes', async () => {
  const responses = [];
  const { EskaRepository, vscode, calls } = load(false, '', () => new Promise(done => responses.push(done)));
  const root = resolve('repo'), repo = new EskaRepository(root, '/eska-vcs', key => key);
  const uri = vscode.Uri.file(resolve(root, 'selected'));
  try {
    const first = repo.readBlob(uri, 'index');
    repo.invalidateContent();
    const later = repo.readBlob(uri, 'index');
    await until(() => responses.length === 2);
    responses[1]({ content: Buffer.from('fresh').toString('base64') });
    assert.equal(Buffer.from(await later).toString(), 'fresh');
    responses[0]({ content: Buffer.from('old').toString('base64') });
    assert.equal(Buffer.from(await first).toString(), 'fresh');
    assert.equal(Buffer.from(await repo.readBlob(uri, 'index')).toString(), 'fresh');
    assert.equal(calls.length, 2);
  } finally { repo.dispose(); }
});

test('blob reads retry against the restored owner when a mode transition disposes the monitored owner', async () => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const { EskaRepository, EskaScmFileSystemProvider, vscode, calls } = load(false, '', (_args, options, count) => {
    if (count > 1) return { content: 'YQ==' };
    started(); return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('owner closed')), { once: true }));
  });
  const root = resolve('repo'), monitored = new EskaRepository(root, '/eska-vcs', key => key);
  const fallback = new EskaRepository(root, '/eska-vcs', key => key, false, false, false);
  let owner = monitored;
  const provider = new EskaScmFileSystemProvider(() => owner), uri = monitored.toGitUri(vscode.Uri.file(resolve(root, 'a')), '');
  const read = provider.readFile(uri); await ready;
  owner = fallback; monitored.dispose();
  assert.equal(Buffer.from(await read).toString(), 'a'); assert.equal(calls.length, 2);
  provider.dispose(); fallback.dispose();
});
test('extended branch bridge is capability gated and uses typed literal arguments', async () => {
  const { EskaRepository, calls } = load(false, undefined, args => args[3] === 'scm-refs'
    ? { refs: [{ name: 'origin/topic', kind: 'remote' }] } : { saved: true, restored: false });
  const root = resolve('repo');
  const old = new EskaRepository(root, '/bin/eska-vcs', key => key, true, true);
  await assert.rejects(old.branchRefs(), /scmBranchUpdateRequired/);
  await assert.rejects(old.branchAction({ target: { name: 'HEAD', kind: 'head' }, branch: 'new' }), /scmBranchUpdateRequired/);
  assert.equal(calls.length, 0);
  const repo = new EskaRepository(root, '/bin/eska-vcs', key => key, true, true, true, false, true, true);
  assert.equal((await repo.branchRefs())[0].kind, 'remote');
  const result = await repo.branchAction({ target: { name: 'origin/topic', kind: 'remote' }, branch: 'new/ветка' });
  assert.equal(result.saved, true);
  assert.deepEqual(Array.from(calls[1]), ['--project-dir', root, '__bridge', 'scm-switch', '--kind', 'remote', '--branch', 'new/ветка', '--', 'origin/topic']);
  assert.equal(calls[2][3], 'scm-status');
});

test('history keeps old backends usable and distinguishes a stale cursor from a damaged reply', async t => {
  const { EskaRepository, calls } = load(false, '', async args => {
    if (args.includes('stale')) return { schema_version: 1, operation: 'scm_history', error: 'stale_cursor', data: null };
    if (args.includes('bad')) return { commits: [{ id: 1 }], next_cursor: null };
    return { commits: [], next_cursor: null };
  });
  const root = resolve('history project');
  const repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  t.after(() => repo.dispose());
  const signal = new AbortController().signal;
  await assert.rejects(repo.history(undefined, signal), { message: 'scmHistoryUpdateRequired' });
  assert.equal(calls.length, 0);
  repo.historyAvailable = true;
  assert.equal((await repo.history(undefined, signal)).commits.length, 0);
  await assert.rejects(repo.history('stale', signal), { code: 'stale_cursor' });
  assert.deepEqual(Array.from(calls.at(-1)), ['--project-dir', root, '__bridge', 'scm-history', '--cursor', 'stale']);
  await assert.rejects(repo.history('bad', signal), { message: 'scmHistoryFailed' });
});

test('commit messages are fetched by ID and preserve UTF-8 and declared Git encodings', async t => {
  const id = 'a'.repeat(40);
  const message = 'Заголовок\n\n    Строка.\n\nRefs: #42\n';
  const { EskaRepository, calls } = load(false, '', async args => {
    if (args.includes(id)) return { message, message_encoding: 'utf-8', git_encoding: null };
    return { message: '%63%61%66%E9%0A', message_encoding: 'percent', git_encoding: 'ISO-8859-1' };
  });
  const root = resolve('history project');
  const repo = new EskaRepository(root, '/bin/eska-vcs', key => key);
  t.after(() => repo.dispose());
  const signal = new AbortController().signal;
  await assert.rejects(repo.commitMessage(id, signal), { message: 'scmHistoryMessageUpdateRequired' });
  assert.equal(calls.length, 0);
  repo.historyMessageAvailable = true;
  assert.equal(await repo.commitMessage(id, signal), message);
  assert.deepEqual(Array.from(calls[0]), ['--project-dir', root, '__bridge', 'scm-commit-message', '--', id]);
  assert.equal(await repo.commitMessage('b'.repeat(40), signal), 'café\n');
});
