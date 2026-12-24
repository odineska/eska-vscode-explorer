const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');
const { connectWorkbench } = require('./query-constructor-dom.cjs');

exports.run = async () => {
  const { source, root } = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const catalog = process.env.ESKA_SPECIAL_OWNER === 'catalog';
  const column = process.env.ESKA_SPECIAL_COLUMN === '1';
  const mode = process.env.ESKA_CREATE_MODE ?? 'apply';
  const uuid = process.env.ESKA_DIRECT_REF === 'uuid';
  const kind = catalog ? 'catalog' : 'document', ownerName = catalog ? 'Клиенты' : 'Заявка';
  const ownerId = kind + ':' + ownerName;
  const name = uuid ? 'NewUUID' : 'NewStorage';
  const file = path.join(source, catalog ? 'Catalogs' : 'Documents', ownerName + '.xml');
  const original = await fs.readFile(file,'utf8');
  const app = await vscode.extensions.getExtension('1c-tooling.eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await until(()=>app.connection.state.kind==='ready' && !app.support.loading,'connected');
  const [project]=(await app.getChildren()).filter(e=>e.node);
  const group=(await app.getChildren(project)).find(e=>e.node?.id.collection?.metadataKind===kind);
  let parent=(await app.getChildren(group)).find(e=>e.node?.id.objectId===ownerId);
  if (column) {
    const parts=(await app.getChildren(parent)).find(e=>e.node?.id.collection?.metadataKind==='tabular-section');
    parent=(await app.getChildren(parts)).find(e=>e.node?.id.objectId===ownerId+'/tabular-section:Строки');
  }
  assert.ok(parent);
  const attributes=(await app.getChildren(parent)).find(e=>e.node?.id.collection?.metadataKind==='attribute')??parent;
  const client=await connectWorkbench(until);
  let pending, review;
  const label=uuid?/Уникальный идентификатор|UUID/i:/Хранилище значения|Value storage/i;
  const shot=async n=>{if(process.env.ESKA_SCREENSHOT_DIR){await new Promise(r=>setTimeout(r,350));await client.screenshot(path.join(process.env.ESKA_SCREENSHOT_DIR,n+'.png'));}};
  const title=()=>client.evaluate("document.activeElement?.matches('.quick-input-widget input') && document.querySelector('.quick-input-title')?.textContent");
  const labels=()=>client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].filter(row=>row.getClientRects().length).map(row=>row.innerText)");
  const choose=async pattern=>{
    const choice=(await labels()).find(x=>pattern.test(x));
    assert.ok(choice, (await labels()).join(' / '));
    const rect=await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(row=>row.getClientRects().length && row.innerText===${JSON.stringify(choice)}).querySelector('.monaco-checkbox').getBoundingClientRect().toJSON()`);
    await client.click(rect.x+rect.width/2,rect.y+rect.height/2);
  };
  const ok=async()=>{
    const rect=await client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-button')].find(b=>b.getClientRects().length && /^(OK|ОК)$/i.test(b.textContent.trim())).getBoundingClientRect().toJSON()");
    await client.click(rect.x+rect.width/2,rect.y+rect.height/2);
  };
  try {
    await client.focus();await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');await vscode.commands.executeCommand('eska.explorer.projects.focus');await app.view.reveal(attributes,{select:true,focus:true});
    pending=vscode.commands.executeCommand('eska.explorer.createObject',attributes);
    await until(async()=>/Имя|Name/.test(await title()),'name');
    await client.submitInput(name);
    await until(async()=>/Тип|Type/.test(await title()),'type');
    assert.equal(await fs.readFile(file,'utf8'),original);
    await shot('types');
    if(mode==='baseline'){
      assert.ok(!(await labels()).some(x=>/Уникальный идентификатор|UUID|Хранилище значения|Value storage/i.test(x)));
      await client.key('Escape','Escape',27);
    } else {
      await choose(label);
      if(mode==='mixed'){
        await choose(/Булево|Boolean/i);await ok();
        await until(async()=>/Тип|Type/.test(await title()) && (await labels()).some(x=>label.test(x)),'selection reopens on invalid mix');
        assert.equal(await fs.readFile(file,'utf8'),original);
        await choose(label);
      }
      await shot('selected');await ok();
      await until(async()=>/Синоним|Synonym/.test(await title()),'synonym');await client.key('Enter','Enter',13);
      await until(async()=>/Комментарий|Comment/.test(await title()),'comment');await client.key('Enter','Enter',13);
      review=await frame({selector:'#source:not([hidden])',state:{}});
      assert.match(await review.evaluate("document.getElementById('changes').textContent"),label);
      assert.equal(await fs.readFile(file,'utf8'),original);
      await review.evaluate("document.getElementById("+JSON.stringify(mode==='cancel'?'cancel':'accept')+").focus()");
      await review.key(' ','Space',32);
    }
    await pending;pending=undefined;
    const after=await fs.readFile(file,'utf8');
    if(mode==='baseline'||mode==='cancel')assert.equal(after,original);
    else {
      const frag=after.split('<Name>'+name+'</Name>')[1].split('</Attribute>')[0];
      assert.ok(frag.includes('<v8:Type>v8:'+(uuid?'UUID':'ValueStorage')+'</v8:Type>'));
      assert.ok(frag.includes('<FillChecking>DontCheck</FillChecking>'));
    }
    const receipt={passed:true,catalog,column,mode,uuid,locale:vscode.env.language};
    await fs.writeFile(path.join(root,'host-result.json'),JSON.stringify(receipt));console.log(JSON.stringify(receipt));
  } finally {review?.close();client.close();}
};
