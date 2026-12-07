import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

test('form schema patches retain only an explicitly shared catalog and a fresh frame takes the full catalog', async () => {
  const bundle = await build({ entryPoints:[fileURLToPath(new URL('../webview/forms/controller.js',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'cjs',conditions:['browser','production'] });
  const listeners = new Map(), module = { exports:{} };
  const context = createContext({ module,exports:module.exports,console,queueMicrotask,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},
    window:{addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k)} });
  runInContext(bundle.outputFiles[0].text,context);
  const c = module.exports.controller({getState:()=>undefined,setState:()=>{},postMessage:()=>{}});
  const receive = message => listeners.get('message')({data:runInContext('('+JSON.stringify(message)+')',context)});
  receive({type:'state',sequence:1,editSchema:{nodes:[1],typeOptions:{choices:['a']}}});
  receive({type:'state',sequence:2,editSchema:{nodes:[2]},reuseTypeOptions:true});
  assert.equal(c.state.editSchema.typeOptions.choices[0],'a');
  assert.equal(c.state.editSchema.nodes[0],2);
  receive({type:'state',sequence:3,editSchema:{nodes:[3],typeOptions:{choices:['b']}}});
  assert.equal(c.state.editSchema.typeOptions.choices[0],'b');
  receive({type:'state',sequence:4,editSchema:null});
  assert.equal(c.state.editSchema,null);
  receive({type:'state',sequence:5,editSchema:{nodes:[4]}});
  assert.equal(c.state.editSchema.typeOptions,undefined);
  c.dispose();
});

test('browser controller unwraps Solid store proxies before selection and navigation messages', async () => {
  const bundle = await build({ entryPoints:[fileURLToPath(new URL('../webview/forms/controller.js',import.meta.url))],
    bundle:true, write:false, platform:'browser', format:'cjs', conditions:['browser','production'], define:{'process.env.NODE_ENV':'"production"'} });
  const listeners = new Map(), messages = [], module = {exports:{}};
  const context = createContext({module,exports:module.exports,console,queueMicrotask,
    requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},
    window:{addEventListener:(name,callback)=>listeners.set(name,callback),removeEventListener:name=>listeners.delete(name)} });
  runInContext(bundle.outputFiles[0].text,context);
  const controller = module.exports.controller({getState:()=>undefined,setState:()=>{},postMessage:value=>messages.push(structuredClone(value))});
  const identity = {source:'own',part:'current',key:{kind:'xml',value:'-9223372036854775808'}};
  const property = {key:{namespace:'form',name:'Title'},value:{kind:'text',text:'Own title'}};
  const incoming = {type:'state',sequence:1,model:{root:{identity,properties:[property],children:[],auxiliary:[]}}};
  // Browser JSON inputs and controller values must share their Object prototype.
  listeners.get('message')({data:runInContext(`(${JSON.stringify(incoming)})`,context)});
  const node = controller.state.model.root;
  assert.throws(()=>structuredClone(node.identity),{name:'DataCloneError'},'the browser build must expose the real Solid proxy');
  context.formController=controller;
  runInContext("formController.select(formController.state.model.root);formController.post({type:'locate',target:{kind:'property',identity:formController.state.model.root.identity,property:formController.state.model.root.properties[0].key}})",context);
  assert.deepEqual(messages,[{type:'ready'},{type:'select',identity},{type:'locate',target:{kind:'property',identity,property:property.key}}]);
  assert.equal(controller.state.selected,'own:current:-9223372036854775808');
  const oldProperty = node.properties[0];
  const changed = structuredClone(incoming);changed.sequence=2;changed.model.root.properties[0].value.text='Updated title';
  listeners.get('message')({data:runInContext(`(${JSON.stringify(changed)})`,context)});
  assert.equal(controller.state.model.root.properties[0],oldProperty,'property records retain their DOM owner across new JSON key objects');
  assert.equal(oldProperty.value.text,'Updated title');
  assert.deepEqual(structuredClone(messages[2].target.property),property.key,'domain property keys remain unchanged');
  controller.dispose();assert.equal(listeners.size,0);
});

test('persisted selection identity survives loading before the restored model arrives', async () => {
  const bundle = await build({ entryPoints:[fileURLToPath(new URL('../webview/forms/controller.js',import.meta.url))],
    bundle:true, write:false, platform:'browser', format:'cjs', conditions:['browser','production'], define:{'process.env.NODE_ENV':'"production"'} });
  const listeners = new Map(), module = {exports:{}};
  let frame, saved;
  const context = createContext({module,exports:module.exports,console,queueMicrotask,
    requestAnimationFrame:callback=>{frame=callback;return 1;},cancelAnimationFrame:()=>{},
    window:{addEventListener:(name,callback)=>listeners.set(name,callback),removeEventListener:name=>listeners.delete(name)} });
  runInContext(bundle.outputFiles[0].text,context);
  const identity = {source:'own',part:'current',key:{kind:'xml',value:'9223372036854775807'}};
  const previous = {schemaVersion:1,path:'/source/Form.xml',role:'preview',selection:identity,ui:{zoom:150,selected:'own:current:9223372036854775807'}};
  const controller = module.exports.controller({getState:()=>runInContext(`(${JSON.stringify(previous)})`,context),
    setState:value=>{saved=structuredClone(value);},postMessage:()=>{}});
  const loading = {type:'state',sequence:1,phase:'loading',restore:{path:'/source/Form.xml',role:'preview'}};
  listeners.get('message')({data:runInContext(`(${JSON.stringify(loading)})`,context)});frame();
  assert.deepEqual(saved.selection,identity,'loading must not overwrite the serialized identity with null');
  assert.equal(saved.ui.zoom,150);assert.equal(saved.model,undefined);
  const ready = {type:'state',sequence:2,selection:identity,model:{root:{identity,properties:[],children:[],auxiliary:[]}}};
  listeners.get('message')({data:runInContext(`(${JSON.stringify(ready)})`,context)});frame();
  assert.deepEqual(saved.selection,identity);assert.equal(saved.ui.selected,previous.ui.selected);
  controller.dispose();
});


test('shared preview navigation is restored before rendering without sharing layout or echoing updates', async () => {
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../webview/forms/controller.js',import.meta.url))],bundle:true,write:false,platform:'browser',format:'cjs',conditions:['browser','production'],define:{'process.env.NODE_ENV':'"production"'}});
  const listeners=new Map(),messages=[],module={exports:{}};
  let callback,saved;
  const context=createContext({module,exports:module.exports,console,queueMicrotask,requestAnimationFrame:value=>{callback=value;return 1;},cancelAnimationFrame:()=>{},window:{addEventListener:(name,value)=>listeners.set(name,value),removeEventListener:name=>listeners.delete(name)}});
  runInContext(bundle.outputFiles[0].text,context);
  const initial={ui:{pages:{'own:current:1':'own:current:2'},collapsed:{'own:current:10':true},zoom:150}};
  const controller=module.exports.controller({getState:()=>runInContext(`(${JSON.stringify(initial)})`,context),setState:value=>{saved=structuredClone(value);},postMessage:value=>messages.push(structuredClone(value))});
  assert.deepEqual(messages[0],{type:'ready',previewNavigation:{pages:initial.ui.pages,collapsed:initial.ui.collapsed}});
  const node=(kind,id,children=[])=>({kind,identity:{source:'own',part:'current',key:{kind:'xml',value:String(id)}},properties:[],children,auxiliary:[]});
  const root=node('Form',0,[node('Pages',1,[node('Page',2),node('Page',3)])]);
  const incoming={type:'state',sequence:1,selection:root.identity,model:{root},previewNavigation:{pages:{'own:current:1':'own:current:3'},collapsed:{}}};
  const receive=value=>listeners.get('message')({data:runInContext(`(${JSON.stringify(value)})`,context)});
  receive(incoming);callback();
  assert.equal(controller.state.ui.pages['own:current:1'],'own:current:3','root selection preserves the initialized page');
  assert.equal(controller.state.ui.collapsed['own:current:10'],undefined,'remote state replaces the old collapsed map');
  assert.equal(controller.state.ui.zoom,150);assert.equal(messages.length,1,'received navigation must not echo');
  context.formController=controller;
  runInContext("formController.ui('zoom',150);formController.ui('upper',320)",context);
  assert.equal(messages.length,1,'layout waits until the animation frame');
  runInContext("formController.ui('collapsed',{'own:current:10':true})",context);
  assert.deepEqual(messages.at(-1),{type:'previewNavigation',previewNavigation:{pages:{'own:current:1':'own:current:3'},collapsed:{'own:current:10':true}}});
  const count=messages.length;receive({type:'previewNavigation',previewNavigation:{pages:{'own:current:1':'own:current:2'},collapsed:{}}});callback();
  assert.equal(controller.state.ui.pages['own:current:1'],'own:current:2');
  assert.equal(controller.state.ui.zoom,150);
  assert.equal(controller.state.ui.upper,320);
  assert.equal(messages.length,count+1);
  assert.equal(messages[count].type,'inspectorState');
  assert.equal(messages[count].ui.upper,320);
  assert.equal(messages[count].ui.pages,undefined,'window preferences carry no shared page state');
  receive({type:'previewNavigation',previewNavigation:{pages:{'own:current:1':'own:current:2'},collapsed:{}}});callback();
  assert.equal(messages.length,count+1,'remote navigation does not echo');
  assert.equal(saved.ui.pages['own:current:1'],'own:current:2');assert.equal(saved.ui.collapsed['own:current:10'],undefined);
  receive({type:'previewNavigation',previewNavigation:{pages:{invalid:2},collapsed:{}}});assert.equal(controller.state.ui.pages['own:current:1'],'own:current:2');
  controller.dispose();
});

test('each incoming message publishes one coherent reactive snapshot', async () => {
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const bundle = await build({
    stdin: {
      contents: `export { controller } from './webview/forms/controller.js';
        export { createRoot, createEffect, flush } from 'solid-js';`,
      resolveDir: repository,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'cjs',
    conditions: ['browser', 'production'],
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const listeners = new Map();
  const snapshots = [], paints = [];
  const module = { exports: {} };
  const context = createContext({
    module,
    exports: module.exports,
    console,
    queueMicrotask,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    observe: value => { snapshots.push(structuredClone(value)); },
    paint: sequence => { paints.push(sequence); },
    window: {
      addEventListener: (name, callback) => listeners.set(name, callback),
      removeEventListener: name => listeners.delete(name),
    },
  });
  runInContext(bundle.outputFiles[0].text, context);
  context.formController = module.exports.controller({
    getState: () => undefined,
    setState: () => {},
    postMessage: () => {},
  });
  const receive = value => listeners.get('message')({
    data: runInContext(`(${JSON.stringify(value)})`, context),
  });
  const node = (kind, id, children = []) => ({
    kind,
    identity: { source: 'own', part: 'current', key: { kind: 'xml', value: String(id) } },
    properties: [],
    children,
    auxiliary: [],
  });
  const root = node('Form', 0, [node('Pages', 1, [node('Page', 2), node('Page', 3)]), node('UsualGroup', 10)]);
  root.properties.push({ key: { namespace: 'form', name: 'Width' }, value: { kind: 'text', text: '10' } });
  receive({ type: 'state', sequence: 1, formSessionId: 'first', revision: '1', culture: 'en-US', model: { root } });
  runInContext(`module.exports.createRoot(dispose => {
    globalThis.stopObserving = dispose;
    module.exports.createEffect(() => formController.state.modelSequence, paint);
    module.exports.createEffect(() => ({
      sequence: formController.state.sequence,
      culture: formController.state.culture,
      width: formController.state.model.root.properties[0].value.text,
      selected: formController.state.selected,
      page: formController.state.ui.pages['own:current:1'],
      collapsed: formController.state.ui.collapsed['own:current:10']
    }), observe);
  }); module.exports.flush();`, context);
  snapshots.length = 0;

  const changed = structuredClone(root);
  changed.properties[0].value.text = '20';
  receive({
    type: 'state',
    sequence: 2,
    formSessionId: 'first',
    revision: '2',
    culture: 'ru-RU',
    model: { root: changed },
    selection: changed.children[0].children[1].identity,
    previewNavigation: { pages: { 'own:current:1': 'own:current:3' }, collapsed: { 'own:current:10': true } },
  });
  const expected = {
    sequence: 2, culture: 'ru-RU', width: '20', selected: 'own:current:3',
    page: 'own:current:3', collapsed: true,
  };
  assert.deepEqual(snapshots, [expected], 'effects must never observe a new revision with old model or navigation');

  snapshots.length = 0;
  receive({ type: 'state', sequence: 3, phase: 'updating' });
  assert.deepEqual(snapshots, [{ ...expected, sequence: 3 }]);
  assert.deepEqual(paints, [1, 2], 'a status message leaves model-dependent effects idle');
  snapshots.length = 0;
  receive({ type: 'state', sequence: 1, culture: 'en-US', model: { root } });
  assert.deepEqual(snapshots, [], 'an older message cannot partially replace the current state');

  receive({
    type: 'previewNavigation',
    previewNavigation: { pages: { 'own:current:1': 'own:current:2' }, collapsed: { 'own:current:10': false } },
  });
  assert.deepEqual(snapshots, [{ ...expected, sequence: 3, page: 'own:current:2', collapsed: false }]);
  // A detached frame handshake can resend the current snapshot to the main frame.
  receive({ type: 'state', sequence: 4, formSessionId: 'first', revision: '2', model: { root: changed } });
  assert.deepEqual(paints, [1, 2], 'the same session revision leaves model-dependent effects idle');
  receive({ type: 'state', sequence: 5, formSessionId: 'second', revision: '2', model: { root } });
  assert.deepEqual(paints, [1, 2, 5], 'the same revision number in a new session installs a new model');
  assert.equal(snapshots.at(-1).width, '10');
  runInContext('stopObserving(); formController.dispose();', context);
  assert.equal(listeners.size, 0);
});


test('form actions stay unavailable until Undo/Redo acknowledges the already rendered snapshot', async () => {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL('../webview/forms/controller.js', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'cjs', conditions: ['browser', 'production'],
    define: { 'process.env.NODE_ENV': '"production"' } });
  const listeners = new Map(), messages = [], module = { exports: {} };
  const context = createContext({ module, exports: module.exports, console, queueMicrotask,
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    window: { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) } });
  runInContext(bundle.outputFiles[0].text, context);
  const controller = module.exports.controller({ getState: () => undefined, setState: () => {},
    postMessage: value => messages.push(structuredClone(value)) });
  const receive = value => listeners.get('message')({ data: runInContext(`(${JSON.stringify(value)})`, context) });
  let sequence = 0;
  for (const action of ['undo', 'redo']) {
    receive({ type: 'state', sequence: ++sequence, authoring: true, draftStatus: { undo: true, redo: true, dirty: true } });
    const replay = controller.replayForm(action);
    const request = messages.at(-1);
    assert.equal(request.action, action);
    // The preview refresh may reach the webview before the command response.
    receive({ type: 'state', sequence: ++sequence, draftStatus: { undo: true, redo: true, dirty: true } });
    assert.equal(controller.writable(), false, 'controls must not advertise actions which openEditor ignores');
    controller.openEditor('addDefinition');
    assert.equal(controller.edit(), null);
    controller.save();
    assert.equal(messages.at(-1), request, 'Save must also wait for the pending history action');
    receive({ type: 'formDraftResult', id: request.id });
    await replay;
    assert.equal(controller.writable(), true);
    controller.openEditor('addDefinition');
    assert.equal(controller.edit()?.intent, 'addDefinition');
    controller.closeEditor();
  }
  controller.dispose();
});


test('handler creation waits for automatic form writes and only binds after success', async () => {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL('../webview/forms/controller.js', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'cjs', conditions: ['browser', 'production'],
    define: { 'process.env.NODE_ENV': '"production"' } });
  const listeners = new Map(), messages = [], module = { exports: {} };
  const context = createContext({ module, exports: module.exports, console, queueMicrotask,
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    window: { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) } });
  runInContext(bundle.outputFiles[0].text, context);
  const c = module.exports.controller({ getState: () => undefined, setState: () => {},
    postMessage: value => messages.push(structuredClone(value)) });
  const receive = value => listeners.get('message')({ data: runInContext(`(${JSON.stringify(value)})`, context) });
  receive({ type: 'state', sequence: 1, authoring: true, handlerAuthoring: true, formSessionId: 'form', draftStatus: { saving: true, undo: true, redo: true, dirty: true } });
  assert.equal(c.writable(), true, 'typing remains available while the previous change saves');
  const change = c.change([{ kind: 'addElement' }]), write = messages.at(-1);
  const open = c.editHandler({ kind: 'element', id: 10 }, 'OnChange');
  assert.equal(c.handlerBusy(), true); assert.equal(c.writable(), false);
  await c.replayForm('undo'); await c.replayForm('redo'); c.save();
  assert.equal(messages.at(-1), write, 'code generation cannot overtake pending XML changes');
  receive({ type: 'formDraftResult', id: write.id });
  await change; await new Promise(resolve => setImmediate(resolve));
  const handler = messages.at(-1); assert.equal(handler.type, 'handlerEdit');
  receive({ type: 'formHandlerResult', id: handler.id, name: 'FieldOnChange', bound: false });
  await new Promise(resolve => setImmediate(resolve));
  const bind = messages.at(-1); assert.equal(bind.type, 'formDraft');
  assert.deepEqual(bind.operations, [{ kind: 'setEvent', target: { kind: 'element', id: 10 }, event: 'OnChange', handler: 'FieldOnChange' }]);
  receive({ type: 'formDraftResult', id: bind.id }); await open;
  assert.equal(c.handlerBusy(), false); assert.equal(c.writable(), true);

  for (const reply of [{ message: 'editDirty' }, { name: 'FieldOnChange', bound: true }]) {
    const next = c.editHandler({ kind: 'element', id: 10 }, 'OnChange');
    await new Promise(resolve => setImmediate(resolve));
    const request = messages.at(-1); assert.equal(request.type, 'handlerEdit');
    receive({ type: 'formHandlerResult', id: request.id, ...reply }); await next;
    assert.equal(messages.at(-1), request, 'failure or an existing binding never writes XML');
  }
  c.dispose();
});

test('F2 edits the selected title only from the structure or preview without stealing input keys', async () => {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL('../webview/forms/controller.js', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'cjs', conditions: ['browser', 'production'], define: { 'process.env.NODE_ENV': '"production"' } });
  const listeners = new Map(), module = { exports: {} };
  const context = createContext({ module, exports: module.exports, console, queueMicrotask,
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    window: { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) } });
  runInContext(bundle.outputFiles[0].text, context);
  const c = module.exports.controller({ getState: () => undefined, setState: () => {}, postMessage: () => {} });
  listeners.get('message')({ data: runInContext('({type:"state",sequence:1,authoring:true})', context) });
  let calls = 0, prevented = 0;
  const unregister = c.registerTitleEditor(() => { calls++; return true; });
  const key = (scope, input = false, extra = {}) => ({ key: 'F2', target: { closest: selector => selector.startsWith('input:') ? input : scope },
    preventDefault: () => prevented++, stopPropagation: () => {}, ...extra });
  c.historyKey(key(true));
  assert.equal(calls, 1); assert.equal(prevented, 1);
  c.historyKey(key(false)); c.historyKey(key(true, true)); c.historyKey(key(true, false, { ctrlKey: true }));
  assert.equal(calls, 1);
  unregister(); c.historyKey(key(true)); assert.equal(prevented, 1);
  c.registerTitleEditor(() => false); c.historyKey(key(true)); assert.equal(prevented, 1);
  c.dispose();
});


test('form selection toggles with Ctrl and selects ranges with Shift across the shared controller', async () => {
  const bundle = await build({entryPoints:[fileURLToPath(new URL('../webview/forms/controller.js',import.meta.url))],bundle:true,write:false,platform:'browser',format:'cjs',conditions:['browser','production']});
  const listeners=new Map(), messages=[], module={exports:{}};
  const context=createContext({module,exports:module.exports,console,queueMicrotask,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},window:{addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)}});
  runInContext(bundle.outputFiles[0].text,context);
  const c=module.exports.controller({getState:()=>undefined,setState:()=>{},postMessage:value=>messages.push(structuredClone(value))});
  const identity=id=>({source:'own',part:'current',key:{kind:'xml',value:String(id)}});
  const node=id=>({identity:identity(id),properties:[],children:[],auxiliary:[]});
  const model={root:{...node(0),children:[node(1),node(2),node(3)]}};
  listeners.get('message')({data:runInContext(`(${JSON.stringify({type:'state',sequence:1,model})})`,context)});
  const nodes=c.state.model.root.children;
  c.select(nodes[0]); c.select(nodes[2],false,{ctrlKey:true});
  assert.equal(c.selectedNodes().length,2);
  assert.deepEqual(messages.at(-1).identities,[identity(1),identity(3)]);
  c.select(nodes[0],false,{shiftKey:true},nodes);
  assert.equal(c.selectedNodes().length,3);
  listeners.get('message')({data:runInContext(`(${JSON.stringify({type:'selection',identity:identity(2),identities:[identity(1),identity(2)]})})`,context)});
  assert.equal(c.selectedNodes().length,2);
  c.select(nodes[1], false, { ctrlKey: true });
  assert.equal(c.selectedNodes().length, 1);
  assert.deepEqual(messages.at(-1).identity, identity(1));
  assert.equal(messages.at(-1).identities, undefined);
  c.dispose();
});

test('command bar and table context menu expose movable children while retaining their fixed containers', async () => {
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const bundle = await build({
    stdin: {
      contents: `export { controller } from './webview/forms/controller.js';
        export { formAddPlacement, formMoveSelection } from './webview/forms/form-drag.mjs';
        export { indexInspector } from './webview/forms/inspector-model.mjs';`,
      resolveDir: repository,
    },
    bundle: true, write: false, platform: 'browser', format: 'cjs', conditions: ['browser', 'production'],
  });
  const listeners = new Map(), module = { exports: {} };
  const context = createContext({
    module, exports: module.exports, console, queueMicrotask,
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    window: { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) },
  });
  runInContext(bundle.outputFiles[0].text, context);
  const { controller, formAddPlacement, formMoveSelection, indexInspector } = module.exports;
  const c = controller({ getState: () => undefined, setState: () => {}, postMessage: () => {} });
  const node = (kind, id, children = [], auxiliary = []) => ({
    kind, name: kind + id, properties: [], children, auxiliary,
    identity: { source: 'own', part: 'current', key: id === 0 ? { kind: 'root' } : { kind: 'xml', value: String(id) } },
  });
  const receive = root => listeners.get('message')({ data: runInContext(`(${JSON.stringify({ type: 'state', sequence: 1, model: { root } })})`, context) });
  const catalog = { Form: ['Table'], Table: ['Button'], AutoCommandBar: ['Button'], ContextMenu: ['Button'] };
  receive(node('Form', 0, [], [node('AutoCommandBar', -1)]));
  let root = c.state.model.root, index = indexInspector(c.state.model, 'en-US', { form: 'Form' });
  const emptyBar = root.auxiliary[0];
  assert.ok(index.nodes.has(emptyBar.key), 'an empty command bar is reachable before its first button');
  assert.deepEqual(structuredClone(formAddPlacement(index.nodes, root, catalog, index.nodes.get(emptyBar.key))), {
    inside: true, parent: { kind: 'element', id: -1 }, before: null, fixed: true,
  });

  const bar = node('AutoCommandBar', -1, [node('Button', 1), node('Button', 2)]);
  const menu = node('ContextMenu', 4, [node('Button', 5), node('Button', 6)]);
  receive(node('Form', 0, [node('Table', 3, [], [menu])], [bar]));
  root = c.state.model.root;
  index = indexInspector(c.state.model, 'en-US', { form: 'Form' });
  for (const container of [root.auxiliary[0], root.children[0].auxiliary[0]]) {
    const [first, second] = container.children;
    c.select(first);
    assert.deepEqual(Array.from(c.selectedNodes(true), value => value.key), [first.key]);
    const moved = formMoveSelection(index.nodes, root, catalog, c.selectedNodes(true).map(value => index.nodes.get(value.key)), index.nodes.get(second.key), 'after');
    assert.deepEqual(structuredClone(moved), {
      kind: 'moveElements', targets: [{ kind: 'element', id: Number(first.identity.key.value) }],
      parent: { kind: 'element', id: Number(container.identity.key.value) }, before: null,
    });
    c.select(container);
    assert.equal(c.selectedNodes(true).length, 0, 'the auxiliary container itself cannot be moved');
    assert.equal(formMoveSelection(index.nodes, root, catalog, [index.nodes.get(container.key)], index.nodes.get(first.key), 'after'), undefined);
  }
  c.dispose();
});

test('form progress follows actual backend work, not unflushed typing or terminal failures', async () => {
  const bundle = await build({ entryPoints:[fileURLToPath(new URL('../webview/forms/controller.js',import.meta.url))],
    bundle:true, write:false, platform:'browser', format:'cjs', conditions:['browser','production'], define:{'process.env.NODE_ENV':'"production"'} });
  const listeners = new Map(), messages = [], module = {exports:{}};
  const context = createContext({module,exports:module.exports,console,queueMicrotask,setTimeout,clearTimeout,
    requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},
    window:{addEventListener:(name,callback)=>listeners.set(name,callback),removeEventListener:name=>listeners.delete(name)} });
  runInContext(bundle.outputFiles[0].text,context);
  const c = module.exports.controller({getState:()=>undefined,setState:()=>{},postMessage:value=>messages.push(value)});
  const receive = value => listeners.get('message')({data:runInContext(`(${JSON.stringify(value)})`,context)});
  assert.equal(c.busy(),true,'initial model load is pending');
  receive({type:'state',sequence:1,phase:'ready'});
  assert.equal(c.busy(),false);
  c.scheduleField('typing',()=>{},60_000);
  assert.equal(c.busy(),false,'debounced typing has not started backend work');
  c.discardField('typing');
  const change = c.change([]);
  await Promise.resolve();
  assert.equal(c.busy(),true,'a submitted change is pending');
  receive({type:'formDraftResult',id:messages.at(-1).id,message:'editUnavailable'});
  await change;
  assert.equal(c.busy(),false,'rejected changes finish progress');
  receive({type:'state',sequence:2,phase:'ready',draftStatus:{saving:true}});
  assert.equal(c.busy(),true);
  receive({type:'state',sequence:3,phase:'ready',draftStatus:{saving:false}});
  assert.equal(c.busy(),false);
  const interrupted = c.change([]);
  receive({type:'state',sequence:4,phase:'disconnected'});
  assert.equal(c.busy(),false,'a disconnected editor never leaves a perpetual indicator');
  c.dispose();
  await interrupted;
});
