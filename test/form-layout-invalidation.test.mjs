import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

test('profile changes remeasure retained geometry even when the model stays identical', async () => {
  const bundle = await build({
    stdin: { contents: `export { createFormLayout } from './webview/forms/responsive-layout.js';
      export { createRoot, createStore, flush } from 'solid-js';`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
    bundle: true, write: false, platform: 'browser', format: 'cjs',
    conditions: ['browser', 'production'], define: { 'process.env.NODE_ENV': '"production"' },
  });
  const callbacks = new Map(), module = { exports: {} };
  let nextFrame = 0;
  const context = createContext({ module, exports: module.exports, console, queueMicrotask,
    requestAnimationFrame: callback => { callbacks.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: id => callbacks.delete(id),
    ResizeObserver: class { observe() {} disconnect() {} }, document: {} });
  runInContext(bundle.outputFiles[0].text, context);
  runInContext(`
    var dispose, set;
    module.exports.createRoot(cleanup => {
      dispose = cleanup;
      var [state, update] = module.exports.createStore({
        profile: 'taxi-8.3.27', os: 'linux', locale: 'ru-RU', culture: 'ru-RU',
        ui: { zoom: 100, collapsed: {} },
        model: { root: { key: 'root', kind: 'Form', properties: [], presentation: {}, children: [], auxiliary: [] } }
      });
      set = update;
      module.exports.createFormLayout({ state }, () => ({}), () => ({}), () => ({}), () => 'Top');
    });
    module.exports.flush();
  `, context);
  assert.equal(callbacks.size, 1);
  const drain = () => { const frames = [...callbacks.values()]; callbacks.clear(); for (const callback of frames) callback(); };
  // A hidden webview retains its last measurements, but must schedule a fresh read on profile change.
  drain();
  for (const profile of ['version-8.5', 'taxi-8.3.27']) {
    runInContext(`set(draft => { draft.profile = '${profile}'; }); module.exports.flush();`, context);
    assert.equal(callbacks.size, 1, profile);
    drain();
  }
  runInContext(`set(draft => { draft.selected = 'another'; }); module.exports.flush();`, context);
  assert.equal(callbacks.size, 0, 'selection does not affect geometry');
  runInContext('dispose()', context);
});

test('received snapshots invalidate retained layout only when geometry inputs change', async () => {
  const bundle = await build({
    stdin: { contents: `export { controller } from './webview/forms/controller.js';
      export { createFormLayout } from './webview/forms/responsive-layout.js';
      export { createRoot, flush } from 'solid-js';`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
    bundle: true, write: false, platform: 'browser', format: 'cjs',
    conditions: ['browser', 'production'], define: { 'process.env.NODE_ENV': '"production"' },
  });
  const callbacks = new Map(), module = { exports: {} };
  let nextFrame = 0, disconnected = 0;
  const context = createContext({ module, exports: module.exports, console, queueMicrotask,
    requestAnimationFrame: callback => { callbacks.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: id => callbacks.delete(id),
    ResizeObserver: class { observe() {} disconnect() { disconnected++; } },
    window: { removeEventListener() {} }, document: {} });
  runInContext(bundle.outputFiles[0].text, context);
  const api = module.exports;
  const c = api.controller({ getState() {}, setState() {}, postMessage() {} }, false);
  const node = (id, children = [], auxiliary = []) => ({
    kind: id === 'root' ? 'Form' : 'InputField', properties: [], presentation: {}, children, auxiliary,
    identity: { source: 'own', part: 'current', key: id === 'root' ? { kind: 'root' } : { kind: 'xml', value: id } },
  });
  const field = (name, value) => ({ key: { namespace: 'http://v8.1c.ru/8.3/xcf/logform', name }, value });
  const model = { scriptVariant: 'russian', root: node('root', [node('a'), node('b')], [node('aux-a'), node('aux-b')]) };
  model.root.children[0].properties = [field('Settings', { kind: 'record', fields: [
    field('Title', { kind: 'text', text: 'initial' }),
  ] })];
  let sequence = 0, revision = 0;
  // Every delivery is parsed independently, as it is across the real webview message boundary.
  const receive = (extra = {}, withModel = true) => c.receive({ data: runInContext(
    `(${JSON.stringify({ type: 'state', sequence: ++sequence, revision: String(++revision),
      formSessionId: 'retained-session', ...(withModel ? { model } : {}), ...extra })})`, context) });
  const measures = () => [...callbacks.values()].filter(callback => callback.name === 'measure').length;
  const drain = () => {
    const frames = [...callbacks.values()]; callbacks.clear();
    for (const callback of frames) callback();
    api.flush();
  };
  receive({ profile: 'taxi-8.3.27', os: 'linux', locale: 'ru-RU', culture: 'ru-RU' });
  let dispose;
  api.createRoot(cleanup => {
    dispose = cleanup;
    // Hidden views preserve geometry while still exercising invalidation and RAF scheduling.
    api.createFormLayout(c, () => ({ isConnected: true, clientWidth: 0, clientHeight: 0 }),
      () => ({ isConnected: true }), () => ({ isConnected: true }), () => 'Top');
  });
  api.flush();
  assert.equal(measures(), 1, 'initial layout');
  drain();
  const retained = c.state.model.root.children[0];
  const retainedRecord = retained.properties[0].value.fields[0];
  receive();
  assert.equal(c.state.model.root.children[0], retained, 'equal snapshots retain keyed nodes');
  assert.equal(c.state.model.root.children[0].properties[0].value.fields[0], retainedRecord,
    'equal snapshots retain nested record fields');
  assert.equal(measures(), 0, 'equal fresh snapshots do not measure');
  drain();
  const change = (label, mutate, extra) => {
    mutate?.(); receive(extra);
    assert.equal(measures(), 1, label);
    drain();
    receive();
    assert.equal(measures(), 0, `${label}: equal fresh snapshot`);
    drain();
  };
  change('nested record value', () => { model.root.children[0].properties[0].value.fields[0].value.text = 'changed'; });
  assert.equal(c.state.model.root.children[0], retained, 'changed snapshots retain the same keyed node');
  assert.equal(c.state.model.root.children[0].properties[0].value.fields[0], retainedRecord,
    'changed snapshots retain the same keyed record field');
  change('property insertion', () => model.root.children[0].properties.push(field('Width', { kind: 'text', text: '20' })));
  change('nested presentation', () => { model.root.children[0].presentation.caption = { kind: 'name', text: 'caption' }; });
  change('nested presentation update', () => { model.root.children[0].presentation.caption.text = 'long caption'; });
  change('child insertion', () => model.root.children.push(node('c')));
  change('child reorder', () => model.root.children.reverse());
  change('auxiliary insertion', () => model.root.auxiliary.push(node('aux-c')));
  change('auxiliary reorder', () => model.root.auxiliary.reverse());
  change('kind', () => { model.root.children[0].kind = 'Button'; });
  change('key', () => { model.root.children[0].identity.key.value = 'replacement'; });
  change('script variant', () => { model.scriptVariant = 'english'; });
  for (const collapsed of [{ 'own:current:a': true }, { 'own:current:a': false }, {}]) {
    change('collapsed add/toggle/remove', undefined, { previewNavigation: { pages: {}, collapsed } });
  }
  for (const [name, value] of [['culture', 'en-US'], ['locale', 'en-US'], ['os', 'win32'], ['profile', 'version-8.5']]) {
    change(name, undefined, { [name]: value });
  }
  receive({ selection: model.root.children[1].identity }, false);
  assert.equal(measures(), 0, 'selection does not measure');
  drain();
  receive({ phase: 'ready', notice: 'status update', draftStatus: { saving: false } }, false);
  assert.equal(measures(), 0, 'status does not measure');
  drain();
  model.root.children[0].presentation.displayed = false;
  receive();
  model.root.children[1].presentation.displayed = false;
  receive();
  assert.equal(measures(), 1, 'multiple deliveries coalesce into one measure');
  dispose();
  assert.equal(measures(), 0, 'disposal cancels the pending measure');
  assert.equal(disconnected, 1, 'disposal disconnects the resize observer');
  model.root.children[0].kind = 'LabelDecoration';
  receive();
  assert.equal(measures(), 0, 'disposed layout does not schedule new measures');
  c.dispose();
});
