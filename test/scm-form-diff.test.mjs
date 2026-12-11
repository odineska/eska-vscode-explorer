import test from 'node:test';
import assert from 'node:assert/strict';
import { compareForms } from '../out/form-preview/scm-comparison.js';

const node = (name, id, children=[], properties=[]) => ({name, identity:{key:id===null?{kind:'root'}:{value:String(id)}},
  xmlName:{name:'Field'},properties,children,auxiliary:[]});
const form = children => ({root:node('Form',null,children)});
const event = text => ({key:{namespace:'http://v8.1c.ru/8.3/xcf/logform',name:'Events'},value:{kind:'text',text}});
test('snapshot lists a deleted Fax, moved Comment, changed Amount handler and inserted field', () => {
  const a=node('A',1), b=node('B',2), fax=node('Fax',3), comment=node('Comment',4), amount=node('Amount',5,[],[event('Old')]);
  const before=form([{...a,children:[fax,comment,amount]},b]);
  const after=form([{...a,children:[node('New',6),{...amount,properties:[event('New')]}]},{...b,children:[comment]}]);
  const rows=compareForms(before,after);
  assert.deepEqual(rows.map(r=>[(r.after ?? r.before).name,r.mark]),[['Fax','−'],['Comment','↗'],['Amount','~'],['New','+']]);
  assert.deepEqual(rows[1].properties,[['Parent','Form / A','Form / B'],['Position',2,1]]);
  assert.deepEqual(rows[2].properties,[['Events','Old','New']]);
  assert.ok(compareForms(null,after).every(r=>r.mark==='+'));
  assert.ok(compareForms(before,null).every(r=>r.mark==='−'));
  assert.deepEqual(compareForms(before,before),[]);
});

test('extension nodes sharing numeric ids are distinct and a moved edited node keeps both changes', () => {
  const base = {...node('Base',3),identity:{source:'base',part:'form',key:{value:'3'}}};
  const ext = {...node('Ext',3,[],[event('Old')]),identity:{source:'extension',part:'form',key:{value:'3'}}};
  const left = node('Left',1,[base,ext]), right = node('Right',2);
  const before = {...form([left,right]), commands:[{name:'Update',properties:[event('Old')]}]};
  const after = {...form([node('Left',1,[base]),node('Right',2,[{...ext,properties:[event('New')]}])]),
    commands:[{name:'Update',properties:[event('New')]}]};
  const rows = compareForms(before,after);
  assert.deepEqual(rows.map(row=>[row.after?.name ?? row.definition,row.mark]),[['Ext','↗'],['Update','~']]);
  assert.equal(rows[0].altered,true);
  assert.deepEqual(rows[1].properties,[['Events','Old','New']]);
});

import { formVersionUris } from '../out/form-preview/scm-versions.js';
import { Status } from '../out/git-status.js';
test('SCM snapshots isolate a partially staged path and select absent sides from status', () => {
  const api = {toGitUri:(name,ref)=>[name,ref||'index']};
  const versions = (group,status) => formVersionUris({group,change:{uri:'form',originalUri:'original',status}},api);
  assert.deepEqual(versions('index',Status.IndexModified),{before:['form','HEAD'],after:['form','index']});
  assert.deepEqual(versions('working',Status.Modified),{before:['form','index'],after:'form'});
  assert.deepEqual(versions('index',Status.IndexDeleted),{before:['form','HEAD'],after:undefined});
  assert.deepEqual(versions('working',Status.Deleted),{before:['form','index'],after:undefined});
  assert.deepEqual(versions('index',Status.IndexAdded),{before:undefined,after:['form','index']});
  assert.deepEqual(versions('untracked',Status.Untracked),{before:undefined,after:'form'});
  assert.deepEqual(versions('index',Status.IndexRenamed),{before:['original','HEAD'],after:['form','index']});
});

import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { formReferenceRoot } from './form-references.mjs';

test('native Designer XML snapshots preserve a partial stage and the original index bytes', {
  skip: !process.env.ESKA_FORM_SNAPSHOT_BINARY
}, async t => {
  const root = await mkdtemp(join(process.env.ESKA_TEST_ROOT, 'form-diff-index-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'});
  const file = join(root,'Form.xml');
  const xml = await readFile(new URL('tests/fixtures/forms/native-usual-buttons/WidthShort.xml',formReferenceRoot),'utf8');
  const stage = xml.replace('<ChildItems>', '<ChildItems><InputField name="Staged" id="90001"/>');
  const work = stage.replace('name="Staged"', 'name="Unstaged"');
  assert.notEqual(xml,stage);
  git('init','--quiet'); await writeFile(file,xml); git('add','--','Form.xml');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--quiet','-m','base');
  await writeFile(file,stage); git('add','--','Form.xml'); await writeFile(file,work);
  const index = await readFile(join(root,'.git/index'));
  const project = input => JSON.parse(execFileSync(process.env.ESKA_FORM_SNAPSHOT_BINARY,['__form-snapshot'],{input:JSON.stringify(input)}));
  const head=project(git('show','HEAD:Form.xml')), staged=project(git('show',':Form.xml')), working=project(await readFile(file,'utf8'));
  assert.deepEqual(compareForms(head,staged).map(r=>[r.mark,r.after.name]),[['+','Staged']]);
  assert.deepEqual(compareForms(staged,working).map(r=>r.properties),[[['Name','Staged','Unstaged']]]);
  assert.notDeepEqual(project(stage.replace('<ChildItems>', '<!-- external change --><ChildItems>')).unmapped, staged.unmapped);
  assert.deepEqual(await readFile(join(root,'.git/index')), index);
  assert.equal(await readFile(file,'utf8'),work);
});
