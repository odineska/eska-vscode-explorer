const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const {frame,until} = require('./webview-host.cjs');

exports.run = async () => {
  const fixture=JSON.parse(process.env.ESKA_HOST_FIXTURE),file=fixture.form.path;
  const original=process.env.ESKA_ACCEPT_FORM ? await fs.readFile(process.env.ESKA_ACCEPT_FORM,'utf8')
    : fixture.form.text.replace('<Button name="Action"', '<InputField name="OtherField" id="23"><ReadOnly>true</ReadOnly></InputField><Button name="Action"');
  await fs.writeFile(file,original);
  await fs.mkdir(path.join(fixture.source,'Ext'),{recursive:true});
  await fs.writeFile(path.join(fixture.source,'Ext','ParentConfigurations.bin'),'{6,0,0,0,0,0}');
  const explorer=await vscode.extensions.all.find(e=>e.packageJSON.name==='eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('eska.explorer.previewForm',vscode.Uri.file(file));
  const service=explorer.formPreview;
  await until(()=>[...service.views.values()][0]?.editor?.schema?.writable,'editable fixture');
  const view=[...service.views.values()][0];
  const ui=await frame({state:{title:view.frames.get('main').panel.title}});
  try {
    const pair=await ui.evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(original)},'application/xml');
      for(const parent of xml.querySelectorAll('ChildItems')) {
        const fields=[...parent.children];
        for(let i=1;i<fields.length;i++) {
          const a=fields[i-1],b=fields[i];
          if(a.localName==='InputField' && b.localName==='InputField' && !a.querySelector(':scope > ReadOnly')
            && b.querySelector(':scope > ReadOnly')?.textContent==='true') return [a,b].map(el=>({name:el.getAttribute('name'),id:el.getAttribute('id')}));
        }
      }
    })()`);
    assert.ok(pair,'adjacent fields with different read-only settings');
    const row = item => '.form-tree-row[id$=":current:'+item.id+'"]';
    async function reveal(item) {
      await ui.pointer('.form-global-search input',true);
      await ui.typeText(item.name);
      const result='#form-search-results [data-result-key$=":current:'+item.id+'"]:not([data-result-property])';
      await until(()=>ui.evaluate(`!!document.querySelector('${result}')`),'matching element');
      await ui.pointer(result,true);
      await until(()=>view.selected?.key.value===item.id,'search selection');
      await ui.pointer('.form-inspector-search button',true);
    }
    await reveal(pair[0]);
    async function clickRow(item,modifiers=0) {
      const point=await ui.evaluate(`(() => { const el=document.querySelector('${row(item)}');
        el.scrollIntoView({block:'nearest'}); const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await ui.mouse('mousePressed',point,true,modifiers);await ui.mouse('mouseReleased',point,false,modifiers);
    }
    await clickRow(pair[0]);
    await ui.key('F2','F2',113);
    const titleFocused = "document.activeElement?.matches('[data-edit-field=Title] input')";
    await until(()=>ui.evaluate(titleFocused),'F2 enters title');
    await ui.key('a','KeyA',65,2);
    assert.ok(await ui.evaluate("document.activeElement.selectionStart===0 && document.activeElement.selectionEnd===document.activeElement.value.length"));
    await ui.key('Escape','Escape',27);
    await until(()=>ui.evaluate("document.activeElement?.matches('.form-tree')"),'Escape returns to tree');
    await ui.key('F10','F10',121,8);
    await until(()=>ui.evaluate("!!document.activeElement.closest('[role=menu]')"),'context menu keyboard focus');
    await ui.key('Escape','Escape',27);
    await until(()=>ui.evaluate("document.activeElement?.matches('.form-tree')"),'menu restores tree focus');
    await clickRow(pair[0]);await clickRow(pair[1],2);
    await until(()=>view.identities?.length===2,'two elements selected');
    const field='[data-edit-field=ReadOnly] input';
    await until(()=>ui.evaluate(`document.querySelector('${field}')?.indeterminate===true`),'mixed checkbox');
    await ui.evaluate(`document.querySelector('${field}').scrollIntoView({block:'nearest'})`);
    await ui.pointer(field,true);
    let saved;
    await until(async()=>{saved=await fs.readFile(file,'utf8');return saved!==original && !view.editor.status.saving},'batch saved');
    assert.equal(view.identities.length,2,'both fields remain selected after saving');
    assert.ok(await ui.evaluate(`document.activeElement.matches('${field}')`),'saved checkbox retains keyboard focus');
    assert.ok(await ui.evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(saved)},'application/xml');
      return ${JSON.stringify(pair)}.every(({id})=>xml.querySelector('InputField[id="'+id+'"] > ReadOnly')?.textContent==='true')
    })()`));
    async function replay(action,expected) {
      const selector='[data-edit-action='+action+']:not(:disabled)';
      await until(()=>ui.evaluate(`!!document.querySelector('${selector}')`),'available '+action);
      await ui.pointer(selector,true);
      await until(async()=>(await fs.readFile(file,'utf8'))===expected,'exact '+action);
    }
    await replay('undo',original);await replay('redo',saved);await replay('undo',original);
    await reveal(pair[0]);await clickRow(pair[0]);await clickRow(pair[1],2);
    await until(()=>view.identities?.length===2,'reselect both fields');
    await ui.key('F10','F10',121,8);
    const groupAction='[role=menuitem][data-edit-action=group]';
    await until(()=>ui.evaluate(`!!document.querySelector('${groupAction}')`),'group command');
    await ui.pointer(groupAction,true);
    const groupName='#form-edit-draft input[maxlength="80"]';
    await until(()=>ui.evaluate(`!!document.querySelector('${groupName}')`),'group dialog');
    const proposed=await ui.evaluate(`document.querySelector('${groupName}').value`);
    assert.ok(proposed);
    await ui.pointer(groupName,true);await ui.key('a','KeyA',65,2);await ui.typeText(pair[0].name);
    assert.equal(await ui.evaluate(`document.querySelector('${groupName}').checkValidity()`),false);
    await ui.key('a','KeyA',65,2);await ui.typeText(proposed);
    await ui.pointer('button[type=submit][form=form-edit-draft]',true);
    let grouped;
    await until(async()=>{grouped=await fs.readFile(file,'utf8');return grouped!==original && !view.editor.status.saving},'group created');
    const members=await ui.evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(grouped)},'application/xml');
      const group=[...xml.querySelectorAll('UsualGroup')].find(el=>el.getAttribute('name')===${JSON.stringify(proposed)});
      return [...group.querySelector(':scope > ChildItems').children].map(el=>el.getAttribute('id'));
    })()`);
    assert.deepEqual(members,pair.map(item=>item.id));
    await replay('undo',original);await replay('redo',grouped);await replay('undo',original);
    await reveal(pair[0]);
    await clickRow(pair[0]);
    await ui.key('F10','F10',121,8);
    const copyCommand='[role=menuitem][data-edit-action=copy]';
    await until(()=>ui.evaluate(`!!document.querySelector('${copyCommand}')`),'copy command');
    await ui.pointer(copyCommand,true);
    const copyName='#form-edit-draft input[required]';
    await until(()=>ui.evaluate(`!!document.querySelector('${copyName}')`),'copy dialog');
    const proposedCopy=await ui.evaluate(`document.querySelector('${copyName}').value`);
    assert.equal(await ui.evaluate("document.querySelector('#form-edit-draft label:last-child select').value"),pair[1].id,'copy immediately follows source by default');
    await ui.pointer('button[type=submit][form=form-edit-draft]',true);
    let copied;
    await until(async()=>{copied=await fs.readFile(file,'utf8');return copied!==original && !view.editor.status.saving},'copy saved');
    assert.ok(await ui.evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(copied)},'application/xml');
      const a=xml.querySelector('InputField[id="'+${JSON.stringify(pair[0].id)}+'"]'), b=a.nextElementSibling;
      const path=el=>el.querySelector(':scope > DataPath')?.textContent;
      return b.localName===a.localName && b.nextElementSibling.id===${JSON.stringify(pair[1].id)}
        && path(a) && path(b)===path(a) && a.id!==b.id && a.getAttribute('name')!==b.getAttribute('name');
    })()`));
    await replay('undo',original);await replay('redo',copied);await replay('undo',original);
    await reveal(pair[0]);await clickRow(pair[0]);
    await until(()=>ui.evaluate(`![...document.querySelectorAll('.form-tree-row .form-truncate')].some(label=>label.textContent===${JSON.stringify(proposedCopy)})`),'tree renders removal of duplicate');
    await ui.pointer(row(pair[0])+' [data-edit-action=moveDown]',true);
    let moved;
    await until(async()=>{moved=await fs.readFile(file,'utf8');return moved!==original && !view.editor.status.saving},'moved field down');
    const order=xml=>ui.evaluate(`(() => {
      const field = [...new DOMParser().parseFromString(${JSON.stringify(xml)},'application/xml').querySelectorAll('InputField')].find(el=>el.getAttribute('name')===${JSON.stringify(pair[0].name)});
      return [...field.parentElement.children].map(el=>el.getAttribute('id'));
    })()`);
    const expected=await order(original), at=expected.indexOf(pair[0].id);
    [expected[at],expected[at+1]]=[expected[at+1],expected[at]];
    assert.deepEqual(await order(moved),expected,'move down changes one sibling position');
    await clickRow(pair[0]);
    await ui.pointer(row(pair[0])+' [data-edit-action=moveUp]',true);
    await until(async()=>JSON.stringify(await order(await fs.readFile(file,'utf8')))===JSON.stringify(await order(original)),'move up restores original sibling order');
    await replay('undo',moved);await replay('undo',original);
    if(process.env.ESKA_ACCEPT_MENU_FORM) {
      const dense=await fs.readFile(process.env.ESKA_ACCEPT_MENU_FORM,'utf8');
      const revision=view.snapshot.revision;
      await fs.writeFile(file,dense);
      await until(()=>view.phase==='ready' && view.snapshot.revision!==revision,'dense menu form refreshed');
      const trigger='.taxi-popup[data-root-menu] > button';
      await until(()=>ui.evaluate(`!!document.querySelector('${trigger}')`),'menu on dense form');
      await ui.evaluate(`document.querySelector('${trigger}').scrollIntoView({block:'nearest',inline:'nearest'})`);
      await ui.pointer(trigger,true);
      await until(()=>ui.evaluate("document.activeElement.getAttribute('role')==='menuitem'"),'native menu keyboard focus');
      const first=await ui.evaluate("document.activeElement.dataset.menuIndex");
      await ui.key('End','End',35);
      const last=await ui.evaluate("document.activeElement.dataset.menuIndex");
      assert.notEqual(last,first);
      await ui.key('Home','Home',36);
      assert.equal(await ui.evaluate("document.activeElement.dataset.menuIndex"),first);
      await ui.key('Escape','Escape',27);
      assert.ok(await ui.evaluate(`document.activeElement.matches('${trigger}')`));
      assert.equal(await fs.readFile(file,'utf8'),dense);
    }
  } finally {ui.close();await explorer.shutdown();}
  await fs.writeFile(path.join(fixture.root,'host-result.json'),JSON.stringify({passed:true}));
};
