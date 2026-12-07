const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const {frame,until} = require('./webview-host.cjs');

exports.run = async () => {
  const fixture=JSON.parse(process.env.ESKA_HOST_FIXTURE),file=fixture.form.path;
  const original=await fs.readFile(process.env.ESKA_ACCEPT_FORM,'utf8');
  await fs.writeFile(file,original);
  await fs.mkdir(path.join(fixture.source,'Ext'),{recursive:true});
  await fs.writeFile(path.join(fixture.source,'Ext','ParentConfigurations.bin'),'{6,0,0,0,0,0}');
  const explorer=await vscode.extensions.all.find(e=>e.packageJSON.name==='eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('eska.explorer.previewForm',vscode.Uri.file(file));
  const view=[...explorer.formPreview.views.values()][0];
  await until(()=>view?.frames.get('main')?.ready && view.editor?.schema?.writable,'main ready');
  const ui=await frame({state:{title:view.frames.get('main').panel.title}});
  let floating;
  try {
    if(process.env.ESKA_ACCEPT_TABLE_COLUMN) {
      await verifyColumn(ui,view,original);
    } else {
      floating=await verifyField(ui,view,original);
    }
    assert.equal(await fs.readFile(file,'utf8'),original);
  } finally {floating?.close();ui.close();await explorer.shutdown();}
  await fs.writeFile(path.join(fixture.root,'host-result.json'),JSON.stringify({passed:true}));
};

async function verifyField(ui,view,original) {
    const item=await ui.evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(original)},'application/xml');
      for(const page of xml.querySelectorAll('Pages > ChildItems > Page:not(:first-child)'))
        for(const field of page.querySelectorAll('UsualGroup InputField')) {
          const name=field.getAttribute('name'),title=field.querySelector(':scope > Title content')?.textContent;
          if(!field.closest('Table') && title && title!==name && field.querySelector(':scope > Visible')?.textContent!=='false')return {id:field.id,name,title,page:page.id,other:[...page.parentElement.children].find(p=>p!==page)?.id};
        }
    })()`);
    assert.ok(item,'nested field with a distinct title on a secondary page');
    const input='.form-global-search input', list='#form-search-results';
    const result=list+' [data-result-key$=":current:'+item.id+'"]:not([data-result-property])';
    const tree='.form-tree-row[aria-selected=true][id$=":current:'+item.id+'"]';
    const visual='.taxi-element[data-element$=":current:'+item.id+'"]';
    const visible=async (frame,selector)=>frame.evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`);
    async function search(term) {
      await ui.pointer(input,true);await ui.key('a','KeyA',65,2);await ui.typeText(term);
      await until(()=>visible(ui,result),'element in search results');
    }
    await until(()=>visible(ui,'.taxi-tabs [role=tab]'),'preview pages visible');
    const otherTab='[role=tab][aria-controls$=":current:'+item.other+'"]';
    const targetTab='[role=tab][aria-controls$=":current:'+item.page+'"]';
    if(await visible(ui,targetTab+'[aria-selected=true]')) await ui.pointer(otherTab,true);
    await until(()=>visible(ui,targetTab+'[aria-selected=false]'),'initially on another page');
    await search(item.name);await ui.pointer(result,true);
    await until(()=>view.palette?.identity.key.value===item.id,'inspector selected');
    await until(()=>visible(ui,tree),'nested selection in tree');
    await until(()=>visible(ui,targetTab+'[aria-selected=true]'),'search opens the containing page');
    await until(()=>visible(ui,visual+'.taxi-selected'),'preview selection');
    await ui.pointer('[data-edit-action=detachPreview]',true);
    await until(()=>view.frames.get('preview')?.ready,'detached ready');
    const floating=await frame({detached:true,state:{title:view.frames.get('preview').panel.title}});
    await until(()=>visible(floating,visual+'.taxi-selected'),'detached keeps selected field');
    await floating.pointer(otherTab,true);
    await until(()=>visible(floating,targetTab+'[aria-selected=false]'),'switch away in detached preview');
    const previous=view.selected.key.value;
    await search(item.title);await ui.key('Escape','Escape',27);
    assert.equal(await visible(ui,list),false);
    assert.equal(view.selected.key.value,previous);
    await search(item.title);await ui.pointer(result,true);
    await until(()=>visible(floating,visual+'.taxi-selected'),'title selects field in detached preview');
    await until(()=>visible(floating,targetTab+'[aria-selected=true]'),'title reopens detached page');
    await floating.pointer(visual,true);
    await until(()=>visible(ui,tree),'preview selection in tree');
    assert.equal(view.palette.identity.key.value,item.id);
    return floating;
}

async function verifyColumn(ui,view,original) {
  const tabs='.taxi-tabs [role=tab]';
  await until(()=>ui.evaluate(`document.querySelectorAll('${tabs}').length>1`),'multiple pages');
  const pages=await ui.evaluate(`Array.from(document.querySelectorAll('${tabs}'),tab=>tab.getAttribute('aria-controls'))`);
  let target;
  for(const page of pages.slice(1)){
    await ui.pointer('[aria-controls="'+page+'"]',true);
    target=await ui.evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(original)},'application/xml');
      for(const header of [...document.querySelectorAll('[role=columnheader][data-column]')].reverse()){
        const area=header.closest('.taxi-table-content'),r=header.getBoundingClientRect(),bounds=area.getBoundingClientRect();
        if(r.width<5 || r.left<bounds.right || r.top<0 || area.scrollWidth<=area.clientWidth)continue;
        const id=header.dataset.column.split(':').at(-1),field=xml.querySelector('Table InputField[id="'+id+'"]');
        if(field && field.closest('Page')?.id===${JSON.stringify(page)}.split(':').at(-1))return {id,name:field.getAttribute('name'),page:${JSON.stringify(page)}};
      }
    })()`);
    if(target)break;
  }
  assert.ok(target,'offscreen column on a secondary page');
  await ui.pointer('[aria-controls="'+pages[0]+'"]',true);
  const selector='[role=columnheader][data-column$=":current:'+target.id+'"]';
  await ui.pointer('.form-global-search input',true);await ui.typeText(target.name);
  const result='[data-result-key$=":current:'+target.id+'"]:not([data-result-property])';
  await until(()=>ui.evaluate(`!!document.querySelector('${result}')`),'column result');await ui.pointer(result,true);
  await until(()=>view.palette?.identity.key.value===target.id,'column properties');
  await until(()=>ui.evaluate(`(() => {
    const h=document.querySelector('${selector}'),a=h?.closest('.taxi-table-content');
    if(!h || !h.classList.contains('selected'))return false;
    const r=h.getBoundingClientRect(),b=a.getBoundingClientRect();
    return r.left<b.right && r.right>b.left && a.scrollLeft>0 && a.querySelectorAll('[data-column].selected').length===1;
  })()`),'exact selected column scrolled into view');
  const adjacent=await ui.evaluate(`(() => {
    const h=document.querySelector('${selector}'),a=h.closest('.taxi-table-content'),b=a.getBoundingClientRect();
    const sibling=[...a.querySelectorAll('[role=columnheader][data-column]')].find(el=>{
      const r=el.getBoundingClientRect();return el!==h && r.width>0 && r.left>=b.left && r.right<=b.right;
    });return {key:sibling.dataset.column,scroll:a.scrollLeft};
  })()`);
  const neighbor='[role=columnheader][data-column="'+adjacent.key+'"]';
  await ui.pointer(neighbor,true);
  await until(()=>view.palette?.identity.key.value===adjacent.key.split(':').at(-1),'header click updates properties');
  assert.ok(await ui.evaluate(`document.querySelector('${neighbor}').classList.contains('selected') && !document.querySelector('${selector}').classList.contains('selected') && document.querySelector('${neighbor}').closest('.taxi-table-content').scrollLeft===${adjacent.scroll}`));
  await until(()=>ui.evaluate(`!!document.querySelector('.form-tree-row[aria-selected=true][id$=":current:${adjacent.key.split(':').at(-1)}"]')`),'header click reveals tree selection');
  const tree='[data-form-tree-node$=":current:'+target.id+'"]';
  await ui.evaluate(`document.querySelector('${tree}').scrollIntoView({block:'nearest'})`);
  await ui.pointer(tree,true);
  await until(()=>view.palette?.identity.key.value===target.id,'tree selects original column');
  assert.ok(await ui.evaluate(`document.querySelector('${selector}').classList.contains('selected') && !document.querySelector('${neighbor}').classList.contains('selected')`));

}
