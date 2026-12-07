const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const {frame,until} = require('./webview-host.cjs');

// The caller supplies Designer XML. All writes go to the host's disposable project.
exports.run = async () => {
  const fixture=JSON.parse(process.env.ESKA_HOST_FIXTURE), file=fixture.form.path;
  assert.ok(process.env.ESKA_ACCEPT_FORM,'Set ESKA_ACCEPT_FORM to a Designer XML with two differently bound table fields and an OnChange handler');
  const original=await fs.readFile(process.env.ESKA_ACCEPT_FORM,'utf8');
  const read=()=>fs.readFile(file,'utf8');
  await fs.writeFile(file,original);
  await fs.mkdir(path.join(fixture.source,'Ext'),{recursive:true});
  await fs.writeFile(path.join(fixture.source,'Ext','ParentConfigurations.bin'),'{6,0,0,0,0,0}');
  const explorer=await vscode.extensions.all.find(e=>e.packageJSON.name==='eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('eska.explorer.previewForm',vscode.Uri.file(file));
  const service=explorer.formPreview;
  await until(()=>[...service.views.values()][0]?.editor?.schema?.writable,'editable form');
  const view=[...service.views.values()][0],main=view.frames.get('main');
  const ui=await frame({state:{title:main.panel.title}});
  const action=name=>'[data-edit-action="'+name+'"]';
  async function pointer(selector) {
    await until(()=>ui.evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el || el.disabled)return false;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return r.height>0 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`),'visible '+selector);
    await ui.pointer(selector,true);
  }
  async function replay(name,expected) {
    await pointer(action(name));
    await until(async()=>await read()===expected&&!view.editor.status.saving,'exact '+name);
    await until(()=>ui.evaluate(`!document.querySelector('${action(name==='undo'?'redo':'undo')}').disabled`),'history acknowledged');
  }
  const fields=await ui.evaluate(`(() => {
    const doc=new DOMParser().parseFromString(${JSON.stringify(original)},'application/xml');
    const column=doc.querySelector('Table ChildItems InputField:has(> DataPath)');
    const other=[...column.closest('Table').querySelectorAll('InputField > DataPath')].find(el=>el.textContent!==column.querySelector(':scope > DataPath').textContent);
    const event=doc.querySelector('InputField > Events > Event[name=OnChange]');
    const link=doc.querySelector('Table InputField > TypeLink > DataPath');
    return [...(link?[[link.parentElement.parentElement,'TypeLink',link.textContent,other.textContent]]:[]),[column,'DataPath',column.querySelector(':scope > DataPath').textContent,other.textContent],
      [event.parentElement.parentElement,'OnChange',event.textContent,event.textContent+'Test']].map(([el,property,value,next])=>({name:el.getAttribute('name'),id:el.id,property,value,next}));
  })()`);
  async function editField(item) {
    await pointer('.form-global-search input');await ui.typeText(item.name);
    await pointer('#form-search-results [data-result-key$=":current:'+item.id+'"]:not([data-result-property])');
    await until(()=>view.palette?.identity.key.value===item.id,'selected palette');
    await pointer('.form-inspector-search button');
    const selector='[data-edit-property="'+item.property+'"] input';
    await until(()=>ui.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`),'resolved property '+item.property);
    const section=await ui.evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)}),details=el?.closest('details:not([open])');return details?[...document.querySelectorAll('.form-property-section')].indexOf(details):-1})()`);
    if(section>=0) {
      await ui.evaluate(`document.querySelectorAll('.form-property-section')[${section}].querySelector('summary').scrollIntoView({block:'center'})`);
      await ui.evaluate(`document.querySelectorAll('.form-property-section')[${section}].querySelector('summary').click()`);
    }
    await pointer(selector);
    assert.equal(await ui.evaluate('document.activeElement.value'),item.value);
    await ui.evaluate('window.testCompoundInput=document.activeElement');
    await ui.key('a','KeyA',65,2);await ui.typeText(item.next);
    let saved;
    await until(async()=>{saved=await read();return saved!==original&&!view.editor.status.saving&&saved.includes(item.next)},'saved '+item.property);
    assert.equal(await ui.evaluate(`(() => {
      const doc=new DOMParser().parseFromString(${JSON.stringify(saved)},'application/xml');
      const field=doc.querySelector('InputField[id="'+${JSON.stringify(item.id)}+'"]');
      return field.querySelector(${JSON.stringify(item.property==='OnChange'?':scope > Events > Event[name=OnChange]':item.property==='TypeLink'?':scope > TypeLink > DataPath':':scope > DataPath')}).textContent;
    })()`),item.next);
    assert.equal(await ui.evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`),true,'saved focus '+item.property+' '+JSON.stringify(await ui.evaluate(`[document.activeElement.tagName,document.activeElement.className,window.testCompoundInput.isConnected,document.querySelector(${JSON.stringify(selector)})?.closest('details')?.open]`)));
    await replay('undo',original);await replay('redo',saved);await replay('undo',original);
  }
  try {
    for(const detached of [false,true]) {
      if(detached){await pointer(action('detachPreview'));await until(()=>view.frames.get('preview')?.ready,'preview detached');main.panel.reveal();await ui.focusWorkbench();}
      for(const item of fields) await editField(item);
      await pointer(action('formMenu'));await pointer(action('appearance'));
      await pointer('.form-edit-appearance .form-edit-actions button');
      await pointer('.form-edit-settings select');
      await ui.key('Home','Home',36);await ui.key('ArrowDown','ArrowDown',40);await ui.key('Enter','Enter',13);
      assert.equal(await ui.evaluate("document.querySelector('.form-edit-settings select').value"),'background');
      await pointer('.form-edit-settings button');
      const color='[data-format="background"] input[type=text]';
      await pointer(color);await ui.key('a','KeyA',65,2);await ui.typeText('#AABBCC');
      await pointer('button[type=submit][form=form-edit-draft]');
      let saved;
      await until(async()=>{saved=await read();return saved.includes('#AABBCC')&&!view.editor.status.saving},'saved appearance');
      await until(()=>ui.evaluate("!document.querySelector('dialog[open]')"),'appearance dialog closed');
      assert.ok(await ui.evaluate("document.activeElement.matches('[data-edit-action=formMenu]')"),'focus returns to form menu');
      await replay('undo',original);await replay('redo',saved);
      await pointer(action('formMenu'));await pointer(action('appearance'));
      const rule='.form-edit-appearance > label > select:not([data-form-edit-scope])';
      await pointer(rule);await ui.key('End','End',35);await ui.key('Enter','Enter',13);
      await until(()=>ui.evaluate(`document.querySelector('${color}')?.value.toUpperCase()==='#AABBCC'`),'saved rule value visible on reopen');
      await ui.key('Escape','Escape',27);
      await replay('undo',original);
    }
  } finally {ui.close();await explorer.shutdown();}
  await fs.writeFile(path.join(fixture.root,'host-result.json'),JSON.stringify({passed:true}));
};
