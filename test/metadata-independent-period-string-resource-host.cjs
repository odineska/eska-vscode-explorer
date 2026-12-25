const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');
const { connectWorkbench } = require('./query-constructor-dom.cjs');

exports.run = async () => {
  const { source, root } = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const ownerName = process.env.ESKA_RESOURCE_OWNER ?? 'F_Probe63';
  const mode = process.env.ESKA_CREATE_MODE ?? 'apply';
  const length = process.env.ESKA_STRING_LENGTH ?? '0';
  const id = 'information-register:'+ownerName;
  const file = path.join(source,'InformationRegisters',ownerName+'.xml');
  const original = await fs.readFile(file,'utf8');
  const app = await vscode.extensions.getExtension('1c-tooling.eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await until(()=>app.connection.state.kind==='ready' && !app.support.loading,'connected');
  const [project]=(await app.getChildren()).filter(e=>e.node);
  const group=(await app.getChildren(project)).find(e=>e.node?.id.collection?.metadataKind==='information-register');
  const owner=(await app.getChildren(group)).find(e=>e.node?.id.objectId===id);
  const resources=(await app.getChildren(owner)).find(e=>e.node?.id.collection?.metadataKind==='resource');
  assert.ok(resources);
  const client=await connectWorkbench(until);
  let pending, review;
  const labels=()=>client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].filter(row=>row.getClientRects().length).map(row=>row.innerText)");
  const title=()=>client.evaluate("document.activeElement?.matches('.quick-input-widget input') && document.querySelector('.quick-input-title')?.textContent");
  const shot=async n=>{if(process.env.ESKA_SCREENSHOT_DIR){await new Promise(r=>setTimeout(r,350));await client.screenshot(path.join(process.env.ESKA_SCREENSHOT_DIR,n+'.png'));}};
  const choose=async pattern=>{
    const choice=(await labels()).find(x=>pattern.test(x));assert.ok(choice,(await labels()).join(' / '));
    const rect=await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(row=>row.getClientRects().length && row.innerText===${JSON.stringify(choice)}).getBoundingClientRect().toJSON()`);
    await client.click(rect.x+rect.width/2,rect.y+rect.height/2);
  };
  try {
    await client.focus();await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');await vscode.commands.executeCommand('eska.explorer.projects.focus');await app.view.reveal(resources,{select:true,focus:true});
    pending=vscode.commands.executeCommand('eska.explorer.createObject',resources);
    if(mode==='baseline'){
      await until(async()=>/Имя|Name/.test(await title()),'name');await client.submitInput('НовоеПоле');
      await until(async()=>/Тип|Type/.test(await title()) && (await labels()).some(x=>/Булево|Boolean/i.test(x)),'old primitive types');
      assert.ok(!(await labels()).some(x=>/^Строка$|^String$/i.test(x)));
      await shot('before');await client.key('Escape','Escape',27);
    } else {
      await until(async()=>/Имя|Name/.test(await title()),'name');
      await client.submitInput('НовоеПоле');
      await until(async()=>/Тип|Type/.test(await title()) && (await labels()).some(x=>/^Строка$|^String$/i.test(x)),'string type');
      const available=await labels();
      assert.ok(!available.some(x=>/Дата|Date|Хранилище|Value storage|Документ|Document/i.test(x)));
      if(ownerName==='F_Probe63')assert.ok(available.some(x=>/Определяем|Defined/i.test(x)));
      assert.ok(available.some(x=>/Булево|Boolean/i.test(x)));
      assert.ok(available.some(x=>/Число|Number/i.test(x)));
      assert.ok(available.some(x=>/Справочник|Catalog/i.test(x)));
      await shot('types');await choose(/^Строка$|^String$/i);
      await until(async()=>(await labels()).some(x=>/Переменная|Variable/i.test(x)),'variable length mode');
      const modes=await labels();
      assert.equal(modes.length,1);
      assert.ok(!modes.some(x=>/Фиксированная|Fixed/i.test(x)));
      await shot('length-mode');await choose(/Переменная|Variable/i);
      await until(async()=>/Длина|Length/i.test(await title()),'length');
      await client.submitInput(length);
      await until(async()=>/Синоним|Synonym/.test(await title()),'synonym');await client.key('Enter','Enter',13);
      await until(async()=>/Комментарий|Comment/.test(await title()),'comment');await client.key('Enter','Enter',13);
      review=await frame({selector:'#source:not([hidden])',state:{}});
      assert.match(await review.evaluate("document.getElementById('changes').textContent"),/Строка|String/i);
      assert.equal(await fs.readFile(file,'utf8'),original);await shot('review');
      await review.evaluate("document.getElementById("+JSON.stringify(mode==='cancel'?'cancel':'accept')+").focus()");await review.key(' ','Space',32);
    }
    await pending;pending=undefined;
    const after=await fs.readFile(file,'utf8');
    if(mode==='baseline'||mode==='cancel')assert.equal(after,original);
    else {
      const frag=after.split('<Name>НовоеПоле</Name>')[1].split('</Resource>')[0];
      for(const marker of ['<v8:Type>xs:string</v8:Type>', '<v8:AllowedLength>Variable</v8:AllowedLength>', `<v8:Length>${length}</v8:Length>`, '<Indexing>DontIndex</Indexing>'])assert.ok(frag.includes(marker),frag);
      assert.ok(!frag.includes('TypeSet'));
    }
    const receipt={passed:true,ownerName,mode,length,locale:vscode.env.language};
    await fs.writeFile(path.join(root,'host-result.json'),JSON.stringify(receipt));console.log(JSON.stringify(receipt));
  } finally {review?.close();client.close();}
};
