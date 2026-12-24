const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { frame, until } = require('./webview-host.cjs');
const { connectWorkbench } = require('./query-constructor-dom.cjs');

exports.run = async () => {
  const { source, root } = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const mode = process.env.ESKA_CREATE_MODE ?? 'apply';
  const ownerName = process.env.ESKA_RESOURCE_OWNER ?? 'F_Probe01';
  const ownerId = 'information-register:'+ownerName;
  const file = path.join(source, 'InformationRegisters', ownerName+'.xml');
  const original = await fs.readFile(file, 'utf8');
  const fieldKind=process.env.ESKA_DIRECT_FIELD_KIND ?? 'resource';
  const dimension=fieldKind === 'dimension';
  const attribute=fieldKind === 'attribute';
  const tag=dimension?'Dimension':attribute?'Attribute':'Resource';
  const name=dimension?'НовыйКлюч':attribute?'НовыйРеквизит':'НовыйРесурс';
  assert.ok(!original.includes('<Name>'+name+'</Name>'));
  const target = process.env.ESKA_DIRECT_REF ?? 'boolean';
  const configuration = path.join(source, 'Configuration.xml');
  const native = process.env.ESKA_DIRECT_NATIVE === '1';
  const special = target === 'uuid' || target === 'storage';
  const specialLabel = target === 'uuid' ? /Уникальный идентификатор|UUID/i : /Хранилище значения|Value storage/i;
  const mixed = !native && ((!special && target !== 'boolean') || process.env.ESKA_HOST_MIXED_TYPES === '1');
  let definitionPath, definitionBefore;
  if (mixed) {
    // Same technical name in two different metadata families (synthetic fixture only).
    definitionPath = path.join(source, 'DefinedTypes', 'Клиенты.xml');
    const prior = path.join(source, 'DefinedTypes', 'ПроверочныйТип.xml');
    for (const descriptor of [configuration, path.join(source, 'Documents', 'Заявка.xml'), prior]) {
      const xml = await fs.readFile(descriptor, 'utf8');
      await fs.writeFile(descriptor, xml.replaceAll('ПроверочныйТип', 'Клиенты'));
    }
    await fs.rename(prior, definitionPath);
    definitionBefore = await fs.readFile(definitionPath, 'utf8');
  } else if (!native) {
    assert.equal((await fs.readFile(configuration,'utf8')).includes('<DefinedType>'), false);
  }
  const extension = vscode.extensions.all.find(value => value.packageJSON.name === 'eska-explorer');
  const explorer = await extension.activate();
  await vscode.commands.executeCommand('eska.explorer.connect');
  await until(() => explorer.connection.state.kind === 'ready' && !explorer.support.loading, 'ready metadata');
  const config = (await explorer.getChildren()).find(entry => entry.node);
  const registers = (await explorer.getChildren(config)).find(entry => entry.node?.id.collection?.metadataKind === 'information-register');
  const owner = (await explorer.getChildren(registers)).find(entry => entry.node?.id.objectId === ownerId);
  const resources = (await explorer.getChildren(owner)).find(entry => entry.node?.id.collection?.metadataKind === fieldKind);
  assert.ok(resources);
  const client = await connectWorkbench(until);
  let review;
  const title = () => client.evaluate("document.activeElement?.matches('.quick-input-widget input') && document.querySelector('.quick-input-title')?.textContent");
  const options = () => client.evaluate("[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].filter(row=>row.getClientRects().length).map(row=>row.innerText)");
  const shot = async label => {
    if (!process.env.ESKA_SCREENSHOT_DIR) return;
    // Capture after native Quick Input's entrance transition, not while text is faded.
    await new Promise(resolve => setTimeout(resolve, 350));
    await client.screenshot(path.join(process.env.ESKA_SCREENSHOT_DIR,label+'.png'));
  };
  try {
    await client.focus();
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await vscode.commands.executeCommand('eska.explorer.projects.focus');
    await explorer.view.reveal(resources, { select: true, focus: true });
    const pending = vscode.commands.executeCommand('eska.explorer.createObject', resources);
    if (mode === 'baseline-dimension') {
      await until(async () => (await options()).length===2 && (await options()).some(label=>/Определяем|Defined/i.test(label)), 'old dimension mode picker');
      await shot('before');
      await client.key('Escape','Escape',27);
      await pending;
      assert.equal(await fs.readFile(file,'utf8'), original);
      const receipt={passed:true,locale:vscode.env.language,mode,target};
      await fs.writeFile(path.join(root,'host-result.json'),JSON.stringify(receipt));
      console.log(JSON.stringify(receipt));
      return;
    }
    await until(async () => /Имя|Name/.test(await title()), 'name directly, without type mode picker');
    await client.submitInput(name);
    if (mode === 'before') {
      await pending;
      const after = await fs.readFile(file,'utf8');
      assert.ok(after.includes('<Name>'+name+'</Name>'));
      assert.ok(after.split('<Name>'+name+'</Name>')[1].split('</'+tag+'>')[0].includes('<v8:Type>xs:string</v8:Type>'));
      const tab = [...explorer.propertiesTabs.tabs.values()].find(tab => tab.entry.node.id.objectId===ownerId+'/resource:'+name);
      await until(()=>tab?.panel.active && tab.state.status==='ready','default resource properties');
      const properties = await frame(tab);
      try {
        await until(() => properties.evaluate("document.querySelectorAll('.property').length > 0 && /Строка|String/.test(document.body.innerText)"), 'rendered default string type');
        await vscode.commands.executeCommand('notifications.clearAll');
        await shot('before');
      } finally { properties.close(); }
    } else {
      await until(async () => /Тип|Type/.test(await title()), 'direct type picker');
      assert.equal(await fs.readFile(file,'utf8'),original);
      const rg = /Булево|Boolean/;
      await until(async () => (await options()).some(label=> dimension ? /Справочник|Catalog/.test(label) : rg.test(label)), 'verified types visible');
      const labels=await options();
      if (mode === 'baseline-composite') {
        assert.ok(!labels.some(label=>/Составной тип|Composite type/i.test(label)));
        await shot('before');
        await client.key('Escape','Escape',27);
        await pending;
        assert.equal(await fs.readFile(file,'utf8'), original);
        const receipt={passed:true,locale:vscode.env.language,mode,target};
        await fs.writeFile(path.join(root,'host-result.json'),JSON.stringify(receipt));
        console.log(JSON.stringify(receipt));
        return;
      }
      if (mode === 'baseline-primitive') {
        assert.ok(dimension && !labels.some(label=>rg.test(label)));
        await shot('before');
        await client.key('Escape','Escape',27);
        await pending;
        assert.equal(await fs.readFile(file,'utf8'), original);
        const receipt={passed:true,locale:vscode.env.language,mode,target};
        await fs.writeFile(path.join(root,'host-result.json'),JSON.stringify(receipt));
        console.log(JSON.stringify(receipt));
        return;
      }
      assert.ok(labels.some(label=>rg.test(label)) && labels.some(label=>/Строка|String/.test(label)) && labels.some(label=>/Число|Number/.test(label)) && labels.some(label=>/Дата|Date/.test(label)));
      if (special) {
        assert.ok(labels.some(label=>specialLabel.test(label)), labels.join(' / '));
        assert.equal(labels.some(label=>/Хранилище значения|Value storage/i.test(label)), !dimension);
        await shot('all-types');
        const selected=labels.find(label=>specialLabel.test(label)).split('\n')[0];
        const rect=await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(row=>row.getClientRects().length && row.innerText.split('\\n')[0]===${JSON.stringify(selected)}).getBoundingClientRect().toJSON()`);
        await client.click(rect.x+rect.width/2,rect.y+rect.height/2);
      } else if (target === 'composite') {
        const group = labels.find(label => /Составной тип:.*Справочник|Composite type:.*Catalog/i.test(label));
        assert.ok(group);
        await shot('all-types');
        const groupRect=await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(row=>row.getClientRects().length && /Составной тип:.*Справочник|Composite type:.*Catalog/i.test(row.innerText)).getBoundingClientRect().toJSON()`);
        await client.click(groupRect.x+groupRect.width/2,groupRect.y+groupRect.height/2);
        await until(async () => (await options()).length===4 && /Составной тип|Composite type/i.test(await title()), 'homogeneous catalog list');
        assert.deepEqual((await options()).map(label=>label.trim()).sort(),['Клиенты','Каталог002','Каталог003','Каталог004'].sort(),'only same-family references');
        for (const name of ['Клиенты','Каталог002']) {
          const rect=await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(row=>row.getClientRects().length && row.innerText.includes(${JSON.stringify(name)})).querySelector('.monaco-checkbox').getBoundingClientRect().toJSON()`);
          await client.click(rect.x+rect.width/2,rect.y+rect.height/2);
        }
        await shot('after');
        const okRect=await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-button')].find(button=>button.getClientRects().length && /^(OK|ОК)$/i.test(button.innerText.trim())).getBoundingClientRect().toJSON()`);
        await client.click(okRect.x+okRect.width/2,okRect.y+okRect.height/2);
      } else if (mixed && target !== 'boolean') {
        await shot('all-types');
        await client.typeText('Клиенты');
        const namedLabel = /Определяемый ?тип|Defined ?Type/i;
        const directLabel = /Справочник|Catalog/i;
        await until(async () => {
          const matches = await options();
          return matches.filter(label => label.includes('Клиенты')).length === 2
            && matches.some(label=>namedLabel.test(label)) && matches.some(label=>directLabel.test(label) && !namedLabel.test(label));
        }, 'two distinguishable same-name choices');
        const matches = await options();
        assert.ok(matches.every(label=>label.split('Клиенты').length === 2), 'technical name must not be repeated beside its caption');
        await shot('after');
        const option = matches.find(label=>target==='named' ? namedLabel.test(label) : directLabel.test(label) && !namedLabel.test(label));
        const selected = option.split('\n')[0];
        const rect = await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(row=>row.getClientRects().length && row.innerText.split('\\n')[0]===${JSON.stringify(selected)}).getBoundingClientRect().toJSON()`);
        await client.click(rect.x + rect.width/2, rect.y + rect.height/2);
      } else if (native && target === 'direct') {
        await client.typeText('Клиенты');
        await until(async () => (await options()).some(label => /Справочник|Catalog/.test(label) && label.includes('Клиенты')), 'native direct catalog choice');
        const selected=(await options()).find(label=>/Справочник|Catalog/.test(label) && label.includes('Клиенты')).split('\n')[0];
        const rect=await client.evaluate(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(row=>row.getClientRects().length && row.innerText.split('\\n')[0]===${JSON.stringify(selected)}).getBoundingClientRect().toJSON()`);
        await client.click(rect.x+rect.width/2,rect.y+rect.height/2);
      } else {
        if (!attribute) assert.ok(labels.some(label=>/Справочник|Catalog/.test(label)) && labels.some(label=>/Документ|Document/.test(label)));
        if (!native && !mixed) assert.ok(!labels.some(label=>/Определяемый ?тип|Defined ?Type/i.test(label)));
        if (attribute) assert.equal(await client.evaluate("document.querySelector('.quick-input-widget .monaco-list-row .monaco-checkbox') !== null"),false,'register field is single selection');
        await shot('after');
        await client.typeText(labels.find(label=>rg.test(label)).split('\n')[0]);
        await client.key('Enter','Enter',13);
      }
      await until(async () => /Синоним|Synonym/.test(await title()), 'synonym');
      await client.key('Enter','Enter',13);
      await until(async () => /Комментарий|Comment/.test(await title()), 'comment');
      await client.key('Enter','Enter',13);
      review=await frame({selector:'#source:not([hidden])',state:{}});
      assert.match(await review.evaluate("document.getElementById('changes').textContent"),special ? specialLabel : target !== 'boolean' ? /Клиенты/ : rg);
      assert.equal(await fs.readFile(file,'utf8'),original);
      await shot('review');
      await review.evaluate("document.getElementById("+JSON.stringify(mode==='cancel'?'cancel':'accept')+").focus()");
      await review.key(' ','Space',32);
      await pending;
      const after=await fs.readFile(file,'utf8');
      if(mode==='cancel')assert.equal(after,original);
      else {
        const fragment=after.split('<Name>'+name+'</Name>')[1].split('</'+tag+'>')[0];
        const expected = special ? (target === 'uuid' ? '<v8:Type>v8:UUID</v8:Type>' : '<v8:Type>v8:ValueStorage</v8:Type>') : target === 'composite' ? '<v8:Type>cfg:CatalogRef.Клиенты</v8:Type>' : target === 'named' ? '<v8:TypeSet>cfg:DefinedType.Клиенты</v8:TypeSet>'
          : target === 'direct' ? '<v8:Type>cfg:CatalogRef.Клиенты</v8:Type>' : '<v8:Type>xs:boolean</v8:Type>';
        assert.ok(fragment.includes(expected), fragment);
        if(target === 'composite') assert.ok(fragment.includes('<v8:Type>cfg:CatalogRef.Каталог002</v8:Type>'));
        if (target !== 'named') assert.ok(!fragment.includes('TypeSet'));
        assert.match(fragment,/<Indexing>DontIndex<\/Indexing>/);
        if (dimension) assert.match(fragment,/<MainFilter>true<\/MainFilter>/);
      }
    }
    if (mixed) assert.equal(await fs.readFile(definitionPath, 'utf8'), definitionBefore);
    const receipt={passed:true,locale:vscode.env.language,mode,target};
    await fs.writeFile(path.join(root,'host-result.json'),JSON.stringify(receipt));
    console.log(JSON.stringify(receipt));
  } finally { review?.close(); client.close(); }
};
