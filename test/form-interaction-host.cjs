const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const run = require('node:util').promisify(require('node:child_process').execFile);
const {frame,until} = require('./webview-host.cjs');

async function point(ui, selector) {
  return ui.evaluate(`(() => {
    for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
      const r=el.getBoundingClientRect(),x=r.x+Math.min(35,r.width/2),y=r.y+r.height/2;
      if(r.height>0 && el.contains(document.elementFromPoint(x,y))) return {x,y};
    }
  })()`);
}
async function screenPoint(ui, point) {
  await ui.evaluate("document.addEventListener('mousemove',e=>{window.screenProbe={x:e.screenX,y:e.screenY}},{once:true})");
  await ui.mouse('mouseMoved',point);
  const estimate = await ui.evaluate("window.screenProbe");
  await ui.evaluate("window.clientProbe=null;document.addEventListener('mousemove',e=>window.clientProbe={x:e.clientX,y:e.clientY},{once:true})");
  await run('python3',[path.join(__dirname,'drag-native-workbench.py'),
    process.env.VSCODE_PID,JSON.stringify(estimate),JSON.stringify(estimate),'locate']);
  const actual = await ui.evaluate("window.clientProbe");
  return actual ? {x:estimate.x+point.x-actual.x,y:estimate.y+point.y-actual.y} : estimate;
}
async function drag(ui, start, dest, destination=ui) {
  const first = await screenPoint(ui,start), last = await screenPoint(destination,dest);
  await run('python3',[path.join(__dirname,'drag-native-workbench.py'),
    process.env.VSCODE_PID,JSON.stringify(first),JSON.stringify(last)]);
}
exports.run = async () => {
  const fixture=JSON.parse(process.env.ESKA_HOST_FIXTURE),file=fixture.form.path;
  if(process.env.ESKA_ACCEPT_FORM) await fs.copyFile(process.env.ESKA_ACCEPT_FORM,file);
  const original=await fs.readFile(file,'utf8');
  await fs.mkdir(path.join(fixture.source,'Ext'),{recursive:true});
  await fs.writeFile(path.join(fixture.source,'Ext','ParentConfigurations.bin'),'{6,0,0,0,0,0}');
  const explorer=await vscode.extensions.all.find(e=>e.packageJSON.name==='eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('eska.explorer.previewForm',vscode.Uri.file(file));
  const service=explorer.formPreview;
  await until(()=>[...service.views.values()][0]?.editor?.schema?.writable,'editable fixture');
  const view=[...service.views.values()][0],main=view.frames.get('main');
  const ui=await frame({state:{title:main.panel.title}});
  try {
    const source='[data-form-attribute][draggable=true]';
    const target='.taxi-element[data-kind=UsualGroup] .taxi-element[data-element] .taxi-input';
    await until(()=>point(ui,source),'visible attribute');
    await until(()=>point(ui,target),'visible input');
    await ui.evaluate("window.gestureTypes=[]; for(const type of ['dragstart','dragover','drop','dragend']) document.addEventListener(type,e=>{if(!gestureTypes.includes(type))gestureTypes.push(type);window.lastHit=type==='dragover'?{cls:e.target.className,tree:!!e.target.closest('.form-tree'),preview:!!e.target.closest('.taxi-preview'),mark:document.querySelector('[data-form-drop]')?.dataset.formDrop,types:[...e.dataTransfer.types]}:window.lastHit},true)");
    const trace=[];
    const receive=service.receive.bind(service);
    service.receive=(view,frame,value)=>{if(['attributeGesture','placeAttribute','formDraft','editSelectedTitle','returnPreviewFocus'].includes(value.type))trace.push([frame.role,value.type,!!value.key]);return receive(view,frame,value)};
    for (const mode of ['embedded','detached']) {
    let preview = ui;
    if (mode==='detached') {
      await vscode.commands.executeCommand('workbench.action.closeSidebar');
      await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
      await service.receive(view,main,{type:'detach'});
      await until(()=>view.frames.get('preview')?.ready,'detached');
      preview=await frame({detached:true,state:{title:view.frames.get('preview').panel.title}});
      await preview.nativeWindow({detached:true});
      await run('python3',[path.join(__dirname,'drag-native-workbench.py'),process.env.VSCODE_PID,'arrange']);
    }
    if(mode==='detached'){
      // Zoom is presentation state. The gesture below always uses the OS pointer.
      await preview.evaluate("const zoom=document.querySelector('.form-zoom select');zoom.value='125';zoom.dispatchEvent(new Event('change',{bubbles:true}))");
      await until(()=>preview.evaluate("Number(document.querySelector('.taxi-preview').style.zoom)===1.25"),'125% preview');
    }
    await preview.evaluate(`document.addEventListener('drop',()=>{
      const marked=document.querySelector('[data-form-drop]'),parent=document.querySelector('[data-form-drop-parent]');
      window.dropMark={position:marked?.dataset.formDrop,element:marked?.dataset.element?.split(':').at(-1),
        parent:parent?.dataset.element?.split(':').at(-1)};
    },true)`);
    await preview.evaluate("window.previewDrag=[];for(const t of ['dragenter','dragover','drop'])document.addEventListener(t,e=>{window.previewDrag=[t,e.target.className,document.querySelector('[data-form-drop]')?.dataset.formDrop,e.defaultPrevented]},false)");
    await until(()=>point(preview,target),'target in '+mode);
    const start=await point(ui,source),dest=await point(preview,target);
    const binding=await ui.evaluate(`document.elementFromPoint(${start.x},${start.y}).closest('[data-form-attribute]').dataset.formDataPath`);
    await drag(ui,start,dest,preview);
    try { await until(async ()=>(await fs.readFile(file,'utf8'))!==original,'mouse drop writes'); }
    catch(error){throw Error(error.message+' '+mode+' '+JSON.stringify(trace.slice(-8))+' '+JSON.stringify(await preview.evaluate('window.previewDrag'))+' '+JSON.stringify(await ui.evaluate("({events:gestureTypes,last:window.lastHit,status:document.querySelector('.form-status')?.textContent,dialog:!!document.querySelector('dialog[open]')})")));}
    const saved=await fs.readFile(file,'utf8');
    assert.ok(saved.split('<DataPath>'+binding+'</DataPath>').length>original.split('<DataPath>'+binding+'</DataPath>').length);
    await until(()=>ui.evaluate("document.activeElement?.closest('[data-edit-field=Title]')!==null && document.activeElement?.tagName==='INPUT'"),'new field title focus');
    const mark=await preview.evaluate('window.dropMark');
    const newId=view.selected.key.value;
    const placed=await ui.evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(saved)},'application/xml');
      const field=[...xml.querySelectorAll('ChildItems > [id]')].find(el=>el.getAttribute('id')===${JSON.stringify(newId)});
      return {parent:field?.parentElement.parentElement.getAttribute('id'),previous:field?.previousElementSibling?.getAttribute('id'),
        next:field?.nextElementSibling?.getAttribute('id'),binding:field?.querySelector(':scope > DataPath')?.textContent};
    })()`);
    assert.equal(placed.binding,binding);
    assert.equal(placed.parent,mark.parent);
    if(mark.position.startsWith('after')) assert.equal(placed.previous,mark.element);
    if(mark.position.startsWith('before')) assert.equal(placed.next,mark.element);
    async function replay(action,expected) {
      const selector='[data-edit-action='+action+']:not(:disabled)';
      await until(()=>point(ui,selector),'history button');
      await ui.pointer(selector,true);
      await until(async ()=>(await fs.readFile(file,'utf8'))===expected,'exact '+action);
    }
    if(mode==='detached'){
      await ui.typeText('Test');
      await ui.evaluate("document.querySelector('.form-shell').style.width='380px'");
      assert.ok(await ui.evaluate("document.activeElement.matches('[data-edit-field=Title] input') && document.activeElement.value.includes('Test')"));
      await until(async()=>(await fs.readFile(file,'utf8')).includes('Test')&&!view.editor.status.saving,'typed at narrow width');
      await ui.evaluate("document.querySelector('.form-shell').style.removeProperty('width')");
      await replay('undo',saved);
    }
    await replay('undo',original);await replay('redo',saved);await replay('undo',original);
    if(mode==='embedded'){
      await until(()=>point(ui,source),'attribute after undo');
      const invalid='.form-pane--properties .form-pane-heading';
      await until(()=>point(ui,invalid),'inspector heading');
      await drag(ui,await point(ui,source),await point(ui,invalid));
      assert.equal(await fs.readFile(file,'utf8'),original);
      await drag(ui,await point(ui,source),await point(ui,'.form-tree-row'));
      await until(()=>ui.evaluate("!!document.querySelector('.form-data-field-choice')"),'tree drop retains field picker');
      await ui.pointer('.form-edit-secondary',true);
      assert.equal(await fs.readFile(file,'utf8'),original);
    }
    if(preview!==ui) {
      await until(()=>preview.evaluate(`![...document.querySelectorAll('[data-element]')].some(el=>el.dataset.element.split(':').at(-1)===${JSON.stringify(newId)})`),'detached preview renders final undo');
      await preview.focusWorkbench();
      const location=await point(preview,target);
      const chosen=await preview.evaluate(`document.elementFromPoint(${location.x},${location.y}).closest('[data-element]').dataset.element.split(':').at(-1)`);
      await preview.mouse('mousePressed',location,true);await preview.mouse('mouseReleased',location);
      await until(()=>view.selected?.key.value===chosen && view.palette?.identity.key.value===chosen,'clicked field selected');
      await until(()=>ui.evaluate("!!document.querySelector('[data-edit-field=Title] input')"),'selected title ready');
      await preview.key('F2','F2',113);
      await until(()=>ui.evaluate("document.activeElement?.matches('[data-edit-field=Title] input')"),'floating F2 focuses title in main window');
      await ui.key('Escape','Escape',27);
      await until(()=>preview.evaluate("document.activeElement?.matches('.form-preview-surface')"),'Escape focuses floating preview');
      preview.close();
    }
    }
    if(process.env.ESKA_ACCEPT_PAGED_FORM) {
      await service.receive(view,main,{type:'dock'});
      const paged=await fs.readFile(process.env.ESKA_ACCEPT_PAGED_FORM,'utf8');
      await fs.writeFile(file,paged);
      const tabs='.taxi-tabs [role=tab]';
      await until(()=>ui.evaluate(`document.querySelectorAll('${tabs}').length>1`),'paged form refreshed');
      const second=await ui.evaluate(`document.querySelectorAll('${tabs}')[1].getAttribute('aria-controls')`);
      const tab=tabs+'[aria-controls="'+second+'"]';
      await ui.evaluate(`document.querySelector('${tab}').scrollIntoView({block:'nearest'})`);
      await ui.pointer(tab,true);
      await until(()=>ui.evaluate(`document.querySelector('${tab}').ariaSelected==='true'`),'second page active');
      await service.receive(view,main,{type:'detach'});
      await until(()=>view.frames.get('preview')?.ready,'detach paged form');
      const floating=await frame({detached:true,state:{title:view.frames.get('preview').panel.title}});
      try {await until(()=>floating.evaluate(`document.querySelector('${tab}')?.ariaSelected==='true'`),'page retained');}
      finally {floating.close();}
      assert.equal(await fs.readFile(file,'utf8'),paged);
    }
  } finally {ui.close();await explorer.shutdown();}
  await fs.writeFile(path.join(fixture.root,'host-result.json'),JSON.stringify({passed:true}));
};
