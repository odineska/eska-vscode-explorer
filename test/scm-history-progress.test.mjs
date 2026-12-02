import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

class EventEmitter {
  callbacks = new Set();
  event = callback => { this.callbacks.add(callback); return { dispose: () => this.callbacks.delete(callback) }; };
  fire(value) { for (const callback of this.callbacks) callback(value); }
}
const pause = () => new Promise(resolve => setTimeout(resolve, 185));
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function setup() {
  const received = new EventEmitter(), visibility = new EventEmitter(), disposed = new EventEmitter(), changed = new EventEmitter();
  const messages = [], progress = [];
  const provider = { repositories: () => [{ id: '/repo', label: 'repo' }], onDidChange: changed.event,
    history: async () => ({ commits: [{ id: 'commit' }], next_cursor: null }), commitMessage: async () => 'message' };
  const vscode = { Uri: { joinPath: (...parts) => parts.join('/') }, window: { withProgress(options, task) {
    const state = { options, finished: false }; progress.push(state);
    return Promise.resolve().then(task).finally(() => { state.finished = true; });
  } } };
  const url = new URL('../out/scm-history-view.js', import.meta.url), require = createRequire(url), module = { exports: {} };
  runInNewContext('(function(require,module,exports){'+readFileSync(url, 'utf8')+'\n})', { AbortController, Error, setTimeout, clearTimeout })(
    name => name === 'vscode' ? vscode : require(name), module, module.exports);
  const view = new module.exports.ScmHistoryView('/extension', provider, {});
  const panel = { visible: true, onDidChangeVisibility: visibility.event, onDidDispose: disposed.event,
    webview: { asWebviewUri: value => value, cspSource: 'test', onDidReceiveMessage: received.event,
      postMessage: async value => { messages.push(value); return true; } } };
  view.resolveWebviewView(panel);
  return { view, provider, panel, progress, messages, received, visibility, disposed };
}

test('history initial load and publication share the native history-view indicator', async t => {
  const h = setup(); t.after(() => h.view.dispose());
  const page = deferred(), posted = deferred();
  h.provider.history = () => page.promise;
  const post = h.panel.webview.postMessage;
  h.panel.webview.postMessage = async value => { await post(value); if (!value.busy) await posted.promise; return true; };
  h.received.fire({ type: 'ready' }); await pause();
  assert.equal(h.progress.length, 1);
  assert.equal(h.progress[0].options.location.viewId, 'eska.explorer.scmHistory');
  page.resolve({ commits: [{ id: 'commit' }], next_cursor: null }); await flush();
  assert.equal(h.progress[0].finished, false);
  posted.resolve(); await flush(); assert.equal(h.progress[0].finished, true);
});

test('closing details aborts progress without waiting for a late provider reply', async t => {
  const h = setup(); t.after(() => h.view.dispose());
  h.received.fire({ type: 'ready' }); await flush(); await flush();
  const details = deferred(); h.provider.commitMessage = () => details.promise;
  h.received.fire({ type: 'commit', commit: 'commit', sequence: 1 }); await pause();
  assert.equal(h.progress.at(-1).finished, false);
  h.received.fire({ type: 'commit', commit: null }); await flush();
  assert.equal(h.progress.at(-1).finished, true);
  details.resolve('stale detail'); await flush();
  assert.equal(h.messages.some(message => message.type === 'commitMessage'), false);
});

test('history errors and hidden panels always end native progress', async t => {
  const h = setup(); t.after(() => h.view.dispose());
  const page = deferred(); h.provider.history = async () => { await page.promise; throw new Error('history failed'); };
  h.received.fire({ type: 'ready' }); await pause(); page.resolve(); await flush();
  assert.equal(h.progress.at(-1).finished, true);
  assert.equal(h.messages.at(-1).error, 'history failed');
  const next = deferred(); h.provider.history = () => next.promise;
  h.received.fire({ type: 'refresh' }); await pause();
  h.panel.visible = false; h.visibility.fire(); await flush();
  assert.equal(h.progress.at(-1).finished, true);
  next.resolve({ commits: [], next_cursor: null }); await flush();
});
