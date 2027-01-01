import { constructorScopeLabel, constructorRootStatement } from '../../out/query/scope-label.js';
/** The unified workspace composes existing checked widgets without creating a parallel query model. */
export function workspacePanes(ctx) {
  const { element, button, model, selected, labels:l, rows, list, sources, database, navigate, activate,
    addStatement, available, fieldDropTarget, state } = ctx;
  const current=model.statements[selected],rootOwner=constructorRootStatement(model,selected)??current;
  const sidebar=element('aside',undefined,'workspace-library');
  const packagePanel=element('section',undefined,'workspace-package'), heading=element('div',undefined,'workspace-heading');
  const packageLabel=element('h2',l.workspacePackage);heading.append(packageLabel);
  if(ctx.features.packages&&!model.statements[selected]?.nested){
    const add=button('+',addStatement,!model.writable?'read_only':model.statements[selected]?.package?.add?null:'unsupported','workspace-add-statement');
    add.setAttribute('aria-label',l.addStatement);heading.append(add);
  }
  packagePanel.append(heading);
  const roots=model.scopes?model.scopes.filter(scope=>scope.parent===null).map(scope=>model.statements[scope.branches[0]]):model.statements;
  for(const owner of roots){
    const activeScope=rootOwner.scope,active=owner.index===rootOwner.index||activeScope!==undefined&&owner.scope===activeScope;
    const row=button('',()=>navigate(owner.index),null,'workspace-statement');
    row.dataset.statement=String(owner.index);row.setAttribute('aria-current',String(active));
    const ordinal=(owner.package?.position??owner.index)+1;
    row.append(element('span',String(ordinal).padStart(2,'0'),'workspace-statement-number'));
    const text=element('span',undefined,'workspace-statement-text');
    const dropped=owner.package?.operation==='destroy'?owner.clauses.find(c=>c.kind==='destroy')?.items[0]?.preview:undefined;
    const subtitle=owner.package?.destination??(dropped?l.workspaceDrop+': '+dropped:owner.preview);
    const name=element('small',subtitle);name.title=subtitle;
    if(owner.package?.destination)name.title=l.temporaryTable+': '+subtitle;
    text.append(element('strong',l.statement+' '+ordinal),name);
    row.append(text);packagePanel.append(row);
  }
  if(ctx.features.packages&&!model.statements[selected]?.nested)packagePanel.append(button(l.workspacePackageSettings,()=>activate('packages'),null,'workspace-package-manage'));
  sidebar.append(packagePanel);
  const center=element('div',undefined,'workspace-editor'),head=element('header',undefined,'workspace-editor-head');
  const crumb=constructorScopeLabel(model,rootOwner.index,l)+(current.nested?' / '+constructorScopeLabel(model,selected,l):'');head.append(element('div',l.packages+' / '+crumb,'workspace-crumb'));
  const destroy=current.package?.operation==='destroy';head.append(element('h2',destroy?l.destroyTable:current.package?.destination??l.workspaceResult,'workspace-editor-title'));
  if(destroy&&!current.unavailable){center.append(head,list("destroy",l.destroyTable));return [sidebar,center];}
  if(current.unavailable){
    center.append(head);
    const notice=element('section',undefined,'workspace-unsupported');
    notice.append(element('p',ctx.reasons[current.unavailable]??l.empty,'notice'));
    if(available.includes('text'))notice.append(button(l.text,()=>activate('text'),null,'workspace-unsupported-text'));
    center.append(notice);return [sidebar,center];
  }
  const data=element('section',undefined,'workspace-data'),dataHeading=element('div',undefined,'workspace-heading');
  dataHeading.append(element('h2',l.workspaceData));data.append(dataHeading);
  const switcher=element('div',undefined,'workspace-library-switch'),bound=button(l.workspaceBound,()=>show('bound'),null,'workspace-bound'),catalog=button(l.workspaceAllMetadata,()=>show('catalog'),null,'workspace-catalog');
  switcher.append(bound,catalog);data.append(switcher);
  const boundPane=sources(),catalogPane=database();
  boundPane.classList.add('workspace-bound-pane');catalogPane.classList.add('workspace-catalog-pane');data.append(boundPane,catalogPane);
  function show(value,persist=true){
    if(persist)state.library=value;const isBound=value==='bound';
    boundPane.hidden=!isBound;catalogPane.hidden=isBound;bound.setAttribute('aria-pressed',String(isBound));catalog.setAttribute('aria-pressed',String(!isBound));
  }
  show(state.library??(model.statements[selected]?.sources?.length?'bound':'catalog'),false);
  sidebar.append(data);
  const metrics=element('div',undefined,'workspace-metrics');
  for(const [label,kind] of [[l.sources,'sources'],[l.fields,'fields'],[l.joins,'joins'],[l.conditions,'conditions']]) metrics.append(element('span',label+': '+rows(kind).length));
  if(ctx.features.unions&&available.includes('unions')){
    const commands=element('span',undefined,'workspace-union-tools');
    const add=button('+',ctx.addUnion,model.writable?current.unavailable:'read_only','workspace-add-union');add.title=l.addUnion;add.setAttribute('aria-label',l.addUnion);
    commands.append(button(l.unions,()=>activate('unions'),null,'workspace-union-matrix'),add);metrics.append(commands);
  }
  head.append(metrics);center.append(head);
  const body=element('div',undefined,'workspace-clauses');
  /** Existing action controls remain in the same section and use the same RPC identities. */
  function part(id,title,kindList,sql,defaultOpen=false){
    const detail=element('details',undefined,'workspace-clause');detail.id='workspace-'+id;detail.dataset.workspaceSection=id;
    const total=kindList.reduce((n,[kind])=>n+rows(kind).length,0),summary=element('summary',undefined,'workspace-clause-heading');
    summary.append(element('span','▾','workspace-clause-chevron'),element('strong',title),element('span',String(total),'workspace-clause-count'),element('span',sql,'workspace-clause-sql'));
    detail.append(summary);detail.open=defaultOpen||total>0;
    for(const [kind,name] of kindList){
      const inner=list(kind,name);inner.classList.add('workspace-clause-list');
      if(kindList.length===1){
        detail.dataset.section=kind;delete inner.dataset.section;
        const old=inner.querySelector('.section-title');
        const controls=element('span',undefined,'workspace-clause-actions');
        for(const child of [...old.children])if(child.tagName!=='H2')controls.append(child);
        controls.addEventListener('click',()=>{detail.open=true;},true);
        controls.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();});
        summary.append(controls);old.remove();
      }
      detail.append(inner);
    }
    if(id==='fields')fieldDropTarget(detail);
    body.append(detail);
    return detail;
  }
  /** Bindings and edges are projected by ESKA. The compact list and graph show the same source rows. */
  function sourcePart(){
    const detail=element('details',undefined,'workspace-clause workspace-sources');detail.id='workspace-sources';detail.open=true;
    const sourceRows=rows('sources'),joinRows=rows('joins'),summary=element('summary',undefined,'workspace-clause-heading');
    summary.append(element('span','▾','workspace-clause-chevron'),element('strong',l.workspaceSourcesJoins),
      element('span',String(sourceRows.length+joinRows.length),'workspace-clause-count'),element('span','FROM / JOIN','workspace-clause-sql'));
    const toggle=button(state.graph?l.workspaceList:l.workspaceGraph,()=>{state.graph=!state.graph;showMode();},null,'workspace-graph-toggle');summary.append(toggle);detail.append(summary);
    toggle.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();});
    const bindings=new Map((current.sources??[]).map(binding=>[`${binding.clause}:${binding.item}`,binding]));
    function descriptor(row){
      const v=row.item.visual,binding=bindings.get(`${row.selection.clause}:${row.selection.item}`);
      return {alias:binding?.alias||v?.alias||binding?.table||row.item.preview,table:binding?.table||v?.table||'',visual:v};
    }
    function commands(row){
      const node=element('span',undefined,'workspace-source-actions');
      for(const child of row.item.children??[]){
        const target=model.scopes?.[child]?.branches[0];if(target===undefined)continue;
        const open=button(l.nested,()=>navigate(target),null,'workspace-edit-nested');open.title=l.editNested;open.setAttribute('aria-label',l.editNested);node.append(open);
      }
      node.append(button(l.edit,()=>ctx.edit(row),row.item.unavailable.replace,'workspace-source-edit'),
        button(l.remove,()=>ctx.remove(row),row.item.unavailable.remove,'workspace-source-remove'));
      return node;
    }
    function addControl(kind,name){
      const box=element('div',undefined,'workspace-source-add');box.dataset.section=kind;
      const add=button('+',()=>ctx.add(kind),ctx.unavailable(kind),'action-add');add.setAttribute('aria-label',l.add+' '+name);add.title=l.add+' '+name;
      box.append(element('span',name),add);
      if(ctx.features.nestedQueries){const nested=button(l.nested,()=>ctx.addNested(kind),ctx.unavailable(kind),'workspace-add-nested');nested.title=l.add+' '+l.nested;nested.setAttribute('aria-label',nested.title);box.append(nested);}
      return box;
    }
    const addBar=element('div',undefined,'workspace-source-addbar');addBar.append(addControl('sources',l.sources),addControl('joins',l.joins));detail.append(addBar);
    const listNode=element('div',undefined,'workspace-source-rows'),graphNode=element('div',undefined,'workspace-graph');
    const cmp=new Map(ctx.comparisons);
    for(const row of [...sourceRows,...joinRows]){
      const info=descriptor(row),relation=row.clause.join,record=element('div',undefined,'workspace-source-record');
      const line=element('div',undefined,'workspace-source-row'),tag=element('span',relation?l[relation.kind]:l.tables,'workspace-source-tag');
      const desc=element('div',undefined,'workspace-source-description'),name=element('strong',info.alias);name.title=info.alias;
      desc.append(name);if(info.table&&info.table!==info.alias){const path=element('small',info.table);path.title=info.table;desc.append(path);}
      line.append(tag,desc,commands(row));record.append(line);
      if(relation){const v=info.visual,condition=v?.left!==undefined&&v?.right!==undefined?`${v.left} ${cmp.get(v.comparison)??v.comparison} ${v.right}`:row.item.preview;
        const edge=element('div',condition,'workspace-source-condition');edge.title=condition;record.append(edge);
        const graph=element('div',undefined,'workspace-graph-entry'),nodes=element('div',undefined,'workspace-graph-nodes');
        const left=element('div',undefined,'workspace-graph-node');left.append(element('strong',relation.left.join(', ')),element('small',l.leftTable));
        const connector=element('span',undefined,'workspace-graph-connector');
        const right=element('div',undefined,'workspace-graph-node');right.append(element('strong',relation.right||info.alias),element('small',info.table));
        nodes.append(left,connector,right);const edgeLabel=element('div',undefined,'workspace-graph-label');edgeLabel.append(element('span',l[relation.kind]+' · '+condition),commands(row));graph.append(nodes,edgeLabel);graphNode.append(graph);
      }
      listNode.append(record);
    }
    if(!sourceRows.length&&!joinRows.length)listNode.append(element('p',l.noRows,'empty'));
    if(!joinRows.length)graphNode.append(element('p',l.workspaceNoJoins,'empty'));
    function showMode(){listNode.hidden=!!state.graph;graphNode.hidden=!state.graph;toggle.textContent=state.graph?l.workspaceList:l.workspaceGraph;}
    detail.append(listNode,graphNode);showMode();body.append(detail);
  }
  sourcePart();
  part('fields',l.selectedFields,[['fields',l.selectedFields]],'SELECT',true);
  part('conditions',l.conditions,[['conditions',l.conditions]],'WHERE');
  part('group',l.group,[['group',l.groupFields],...(ctx.features.having?[['having',l.having]]:[])],'GROUP BY / HAVING');
  part('order',l.order,[['order',l.order]],'ORDER BY');
  const advanced=element('section',undefined,'workspace-advanced'),advHeading=element('div',undefined,'workspace-heading');
  advHeading.append(element('h2',l.workspaceAdditional));advanced.append(advHeading);
  const adv=element('div',undefined,'workspace-advanced-links');
  for(const [id,label] of [['settings',l.settings],['totals',l.totals],['index',l.indexes],['packages',l.packages]])
    if(available.includes(id))adv.append(button(label,()=>activate(id),null,'workspace-advanced-link'));
  advanced.append(adv);body.append(advanced);center.append(body);
  return [sidebar,center];
}
