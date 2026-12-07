const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { until, frame } = require('./webview-host.cjs');

exports.run = async () => {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE), file = fixture.form.path;
  await fs.mkdir(path.join(fixture.source, 'Ext'), {recursive:true});
  await fs.writeFile(path.join(fixture.source, 'Ext', 'ParentConfigurations.bin'), '{6,0,0,0,0,0}');
  const source = (await fs.readFile(file,'utf8')).replace('<Pages name="Pages"', '<Table name="Lines" id="20"/><Pages name="Pages"');
  await fs.writeFile(file,source);
  const explorer = await vscode.extensions.all.find(e => e.packageJSON.name === 'eska-explorer').activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await vscode.commands.executeCommand('eska.explorer.previewForm',vscode.Uri.file(file));
  const service = explorer.formPreview;
  await until(()=>[...service.views.values()][0]?.editor?.schema?.writable,'editable form');
  const view = [...service.views.values()][0], main = view.frames.get('main');
  const ui = await frame({state:{title:main.panel.title}});
  const theme = vscode.workspace.getConfiguration('workbench');
  const original = theme.get('colorTheme');
  try {
    const density = [];
    for (const mode of ['embedded','detached']) {
      if (mode === 'detached') {
        await service.receive(view,main,{type:'detach'});
        await until(()=>view.frames.get('preview')?.ready,'detached preview');
      }
      for (const [name,kind] of [['Default Dark Modern','dark'],['Default Light Modern','light']]) {
        await theme.update('colorTheme',name,vscode.ConfigurationTarget.Global);
        await until(()=>ui.evaluate(`document.body.classList.contains('vscode-${kind}')`),'theme');
        for (const [id,label] of [['1','group'],['2','field'],['20','table']]) {
          const selector = '.form-tree-row[id$=":current:'+id+'"]';
          await until(()=>ui.evaluate(`!!document.querySelector('${selector}')`),'tree row '+label);
          await ui.evaluate(`document.querySelector('${selector}').click()`);
          await until(()=>view.palette?.identity.key.value===id,'palette '+label);
          await until(()=>ui.evaluate("!!document.querySelector('[data-edit-field=Title]')"),'title control');
          await until(()=>ui.evaluate("!!document.querySelector('.form-frequent [data-edit-field=Title] input')"),'frequent title');
          assert.equal(await ui.evaluate("document.querySelectorAll('[data-edit-field=Title]').length"),1);
          const sections = await ui.evaluate(`Array.from(document.querySelectorAll('.form-property-section'), section => ({
            title:section.querySelector('summary').textContent,count:section.querySelectorAll('tbody > tr').length
          }))`);
          assert.ok(sections.every(({count}) => count > 1));
          assert.ok(sections.every(({title}) => !/^(General|Use|Основные|Использование)$/iu.test(title)));
          assert.equal(await ui.evaluate("!!document.querySelector('.form-property-section .form-property-section,.form-extra-properties,.form-frequent h4')"),false);
          assert.ok(await ui.evaluate("(() => {const pane=document.querySelector('.form-property-scroll');return pane.scrollWidth<=pane.clientWidth+1})()"));
          if (label === 'field' && kind === 'dark') {
            const value = 'Saved ' + mode;
            await ui.evaluate(`(() => {
              const input = document.querySelector('.form-frequent [data-edit-field=Title] input');
              globalThis.focusedTitle = input;
              input.focus(); input.value=${JSON.stringify(value)};
              input.setSelectionRange(3,3); input.dispatchEvent(new Event('input',{bubbles:true}));
            })()`);
            await until(async ()=>(await fs.readFile(file,'utf8')).includes(value) && !view.editor.status.saving,'saved title');
            assert.deepEqual(await ui.evaluate("[document.activeElement === globalThis.focusedTitle, document.activeElement.selectionStart]"), [true, 3]);
            const saved = await fs.readFile(file,'utf8');
            const replay = async action => {
              const button = '[data-edit-action='+action+']:not(:disabled)';
              await until(()=>ui.evaluate(`!!document.querySelector('${button}')`),'enabled '+action);
              await ui.evaluate(`document.querySelector('${button}').click()`);
            };
            await replay('undo');
            await until(async ()=>(await fs.readFile(file,'utf8'))===source,'undo exact XML');
            await replay('redo');
            await until(async ()=>(await fs.readFile(file,'utf8'))===saved,'redo exact XML');
            await replay('undo');
            await until(async ()=>(await fs.readFile(file,'utf8'))===source,'restore fixture');
          }
          if (mode === 'detached' && kind === 'light' && label === 'field') {
            density.push(await ui.evaluate(`(() => {
              const pane=document.querySelector('.form-property-scroll'), bounds=pane.getBoundingClientRect();
              const rows=[...pane.querySelectorAll('.form-properties tr')].filter(row=>row.querySelector(':scope > td'));
              return {width:pane.clientWidth,height:pane.clientHeight,total:rows.length,visible:rows.filter(row=>{
                const r=row.getBoundingClientRect();return !row.closest('details:not([open])') && r.height>0 && r.top>=bounds.top && r.bottom<=bounds.bottom;
              }).length};
            })()`));
          }
          await ui.screenshot(mode+'-'+kind+'-'+label+'.png');
        }
      }
    }
    // A form tab can have a narrow allocation inside a wider workbench.
    await ui.evaluate("document.querySelector('.form-shell').style.width='380px'");
    await until(()=>ui.evaluate("document.querySelector('.form-property-scroll').clientWidth <= 380"),'narrow inspector');
    assert.ok(await ui.evaluate("getComputedStyle(document.querySelector('.form-property-groups')).gridTemplateColumns.split(' ').length===1"));
    assert.ok(await ui.evaluate("(() => {const p=document.querySelector('.form-property-scroll');return p.scrollWidth<=p.clientWidth+1})()"));
    await ui.screenshot('detached-narrow.png');
    if (process.env.ESKA_SCREENSHOT_DIR) await fs.writeFile(path.join(process.env.ESKA_SCREENSHOT_DIR,'density.json'),JSON.stringify(density));
    assert.equal(await fs.readFile(file,'utf8'),source);
  } finally {
    await theme.update('colorTheme',original,vscode.ConfigurationTarget.Global);
    ui.close();
    await explorer.shutdown();
  }
  await fs.writeFile(path.join(fixture.root,'host-result.json'),JSON.stringify({passed:true}));
};
