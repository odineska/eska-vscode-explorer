const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const vscode = require('vscode');
const { until, frame } = require('./webview-host.cjs');

exports.run = async () => {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE), file = fixture.form.path;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)));
  const git = (...args) => execFileSync('git', args, {cwd:fixture.root,env});
  await fs.mkdir(path.join(fixture.source,'Ext'),{recursive:true});
  await fs.writeFile(path.join(fixture.source,'Ext','ParentConfigurations.bin'),'{6,0,0,0,0,0}');
  const original = (await fs.readFile(file,'utf8')).replaceAll('><','>\n<');
  const version = label => original.replace('Other page',label);
  const write = label => fs.writeFile(file,version(label));
  git('init','-b','develop');git('config','user.name','Fixture');git('config','user.email','test@example.invalid');
  await write('Version B');git('add','--',file);git('commit','-qm','base');
  git('switch','-qc','feature');await write('Version A');git('commit','-qam','feature form');
  const explorer = await vscode.extensions.all.find(e => e.packageJSON.name === 'eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('eska.explorer.previewForm',vscode.Uri.file(file));
  const service=explorer.formPreview;
  await until(()=>[...service.views.values()][0]?.editor?.schema?.writable,'editable form');
  const view=[...service.views.values()][0], main=view.frames.get('main');
  const id = name => [...view.nodes.values()].find(n=>n.name===name).identity;
  const key = id => [id.source,id.part,id.key.value].join(':');
  const selection=id('SecondLabel'), navigation={pages:{[key(id('Pages'))]:key(id('Other'))},collapsed:{}};
  const embedded = await frame({state:{title:main.panel.title}});
  await until(()=>embedded.evaluate("!!document.querySelectorAll('.taxi-tabs button')[1]"),'embedded preview ready');
  await embedded.evaluate("document.querySelectorAll('.taxi-tabs button')[1].click();true");
  await until(()=>embedded.evaluate("!!document.querySelector('[data-element$=\":8\"]')"),'second page rendered');
  await embedded.evaluate("document.querySelector('[data-element$=\":8\"]').click();true");
  await until(()=>view.selected?.key.value==='8' && view.previewNavigation?.pages[key(id('Pages'))]===key(id('Other')),'selection and page acknowledged');
  let preview = embedded;
  async function ready(label) {
    await until(()=>view.phase==='ready' && JSON.stringify(view.snapshot.model).includes(label)
      && JSON.stringify(view.editor.schema).includes(label),'form + editable schema: '+label);
    assert.deepEqual(view.selected,selection);assert.deepEqual(view.previewNavigation,navigation);
    if (label !== 'Rebased page') await until(()=>preview.evaluate(
      "document.querySelector('[data-element$=\":8\"] .taxi-label')?.getAttribute('aria-label') === " + JSON.stringify(label)
      + " && document.querySelector('.taxi-tabs [aria-selected=true]')?.textContent==='Other'"),'rendered second page: '+label);
  }
  await ready('Version A');
  git('switch','-q','develop');await ready('Version B');
  await service.receive(view,main,{type:'detach'});
  await until(()=>view.frames.get('preview')?.ready,'detached consumer');
  preview = await frame({detached:true,state:{title:view.frames.get('preview').panel.title}});
  // Exclude the recursive workspace feed before the return checkout: Git rewrites may
  // also be coalesced on network mounts. The open document must track its own input.
  const files = vscode.workspace.getConfiguration('files');
  await files.update('watcherExclude',{...files.get('watcherExclude'), '**/CommonForms/**':true},vscode.ConfigurationTarget.Workspace);
  git('switch','-q','feature');await ready('Version A');
  await write('External edit');await ready('External edit');
  git('restore','--',file);await ready('Version A');
  // A non-conflicting rebase changes this same XML through the new base.
  git('switch','-q','develop');await fs.writeFile(file,version('Version B').replace('First page','Rebased page'));
  git('commit','-qam','upstream form');git('switch','-q','feature');git('rebase','develop');
  await ready('Rebased page');await ready('Version A');
  for(const branch of ['develop','feature','develop','feature','develop']) git('switch','-q',branch);
  await ready('Version B');
  // An otherwise identical checkout should not publish a new model.
  await until(()=>!view.running && !view.timer,'last checkout settled');
  const revision=view.snapshot.revision;
  git('switch','-qc','same-form');
  await fs.utimes(file,new Date(),new Date());
  await new Promise(resolve=>setTimeout(resolve,1400));
  assert.equal(view.snapshot.revision,revision);

  // Checkout after the draft was prepared but before its automatic save reaches the backend.
  const rebasePending = process.env.ESKA_ACCEPT_DIRTY_REBASE === '1';
  if (rebasePending) {
    await fs.writeFile(path.join(fixture.root,'marker.txt'),'unrelated commit');
    git('add','--','marker.txt');git('commit','-qm','unrelated feature');
  }
  const tree=view.tree, request=tree.request.bind(tree);
  let resume, response;
  tree.request=async (...args)=>{
    if (args[1]==='metadata/applyFormEdit') await new Promise(resolve=>{resume=resolve;});
    return request(...args);
  };
  const change=view.editor.receive({action:'change',id:301,operations:[{kind:'setProperty',target:{kind:'root'},
    property:{key:{namespace:'http://v8.1c.ru/8.3/xcf/logform',name:'Width'},qualifiers:[],value:{Text:'73'}}}]},value=>{response=value;});
  await until(()=>{ if(response) throw Error('save preflight: '+JSON.stringify(response)); return resume; },'unsaved form edit prepared');
  const draft=view.editor.overlay.text;
  assert.ok(service.pendingWritePaths().includes(view.path), 'detached editor exposes its in-flight write to this window');
  if (rebasePending) git('rebase','feature');
  else git('switch','-q','feature');
  resume();await change;
  tree.request=request;
  await until(()=>view.editor.status.conflict,'checkout conflicts with pending save');
  assert.ok(view.editor.status.dirty);assert.equal(view.editor.overlay.text,draft);
  assert.equal(await fs.readFile(file,'utf8'),version('Version A').replace('First page','Rebased page'));
  preview.close();embedded.close();
  assert.equal(view.frames.get('main'),main);
  await explorer.shutdown();
  await fs.writeFile(path.join(fixture.root,'host-result.json'),JSON.stringify({passed:true}));
};
