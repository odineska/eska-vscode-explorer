const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const vscode = require('vscode');
const { connectWorkbench } = require('./query-constructor-dom.cjs');
async function until(condition, label, timeout = 30000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(label);
}

exports.run = async () => {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const projectPath = process.env.ESKA_PERF_PROJECT;
  assert.ok(projectPath, 'Set an explicit read-only test project');
  const ownerName = process.env.ESKA_RESOURCE_OWNER;
  const file = path.join(projectPath, 'src', 'InformationRegisters', ownerName + '.xml');
  const checksum = async () => crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
  const before = await checksum();
  const app = await vscode.extensions.getExtension('1c-tooling.eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await until(()=>app.connection.state.kind==='ready' && !app.support.loading,'connected',120000);
  const [project]=(await app.getChildren()).filter(e=>e.node);
  const group=(await app.getChildren(project)).find(e=>e.node?.id.collection?.metadataKind==='information-register');
  const owner=(await app.getChildren(group)).find(e=>e.node?.id.objectId==='information-register:'+ownerName);
  assert.ok(owner);
  const resources=(await app.getChildren(owner)).find(e=>e.node?.id.collection?.metadataKind==='resource');
  assert.ok(resources);
  const client=await connectWorkbench(until);
  const labels=()=>client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].filter(row=>row.getClientRects().length).map(row=>row.innerText)");
  const title=()=>client.evaluate("document.activeElement?.matches('.quick-input-widget input') && document.querySelector('.quick-input-title')?.textContent");
  const rounds=[];
  try {
    await client.focus();
    await vscode.commands.executeCommand('eska.explorer.projects.focus');
    const revealStart=performance.now();
    await app.view.reveal(resources,{select:true,focus:true});
    const revealMs=performance.now()-revealStart;
    const queries=[['catalog',process.env.ESKA_PERF_CATALOG,/Справочник|Catalog/i]];
    if (process.env.ESKA_CREATE_MODE!=='baseline') queries.push(['enum',process.env.ESKA_PERF_ENUM,/Перечисление|Enum/i]);
    for (const [kind,query,category] of queries) {
      assert.ok(query);
      const start=performance.now();
      const pending=vscode.commands.executeCommand('eska.explorer.createObject',resources);
      let progressObserved=false;
      await until(async()=>{
        progressObserved ||= await client.evaluate("[...document.querySelectorAll('.monaco-progress-container.active')].some(x=>x.getClientRects().length>0)");
        return /Имя|Name/.test(await title());
      },'name prompt',30000);
      const addToNameMs=performance.now()-start;
      const nameStart=performance.now();
      await client.submitInput('ESKAPerformanceProbe');
      await until(async()=> /Тип|Type/.test(await title()) && (await labels()).some(x=>/Число|Number/i.test(x)),'type prompt',30000);
      const nameToPickerMs=performance.now()-nameStart;
      const filterStart=performance.now();
      await client.typeText(query);
      const hasMatch=async()=> (await labels()).some(x=>x.includes(query)&&category.test(x));
      await until(hasMatch,'filtered exact choice',30000);
      const filterMs=performance.now()-filterStart;
      assert.ok(await hasMatch());
      await client.key('Escape','Escape',27);
      await pending;
      assert.equal(await checksum(),before);
      rounds.push({kind,addToNameMs,nameToPickerMs,filterMs,progressObserved});
    }
    const receipt={passed:true,revealMs,rounds,ownerName,sourceUnchanged:true};
    await fs.writeFile(path.join(fixture.root,'host-result.json'),JSON.stringify(receipt));
    console.log(JSON.stringify(receipt));
  } finally {client.close();}
};
