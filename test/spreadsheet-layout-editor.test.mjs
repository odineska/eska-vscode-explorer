import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { SpreadsheetLayoutEditor } from "../out/spreadsheet-layout-editor.js";

const wire=value=>({encoding:"utf-8",value});
const paths=["Configuration.xml","CommonTemplates/Sheet.xml","CommonTemplates/Sheet/Ext/Template.xml"].map(wire);
const before="a".repeat(64), output="b".repeat(64), after="c".repeat(64);
const uri=fsPath=>({fsPath,scheme:"file"});
const layout=text=>({rowCount:1,columnCount:1,defaultFormat:null,defaultLanguage:"ru",columnSets:[],formats:[],fonts:[],lines:[],rows:[{index:0,format:null,columnsId:null,cells:[{column:0,format:null,texts:{ru:text},parameter:null,value:null,editableLanguages:["ru"]}]}],merges:[],areas:[],languages:["ru"],drawingCount:0,pictureCount:0});

const formStyle={width:null,height:null,font:null,backColor:null,textColor:null,borderColor:null,horizontalAlignment:"Left",verticalAlignment:null,textPlacement:null,fillType:null,border:null,leftBorder:null,rightBorder:null,topBorder:null,bottomBorder:null,hidden:null,indent:null};
const updatedStyle={...formStyle,backColor:"#DCEBFA",horizontalAlignment:"Right"};
function formattedLayout(committed){
  const l=layout("Old");l.formats=committed?[formStyle,updatedStyle]:[formStyle];
  l.rows[0].cells[0].format=committed?2:1;l.rows[0].cells[0].formatEditable=true;return l;
}

async function setup(mode){
  const invalidScopes=mode.startsWith("invalidScopes"),diagnostic=mode==="invalidScopes",formatting=mode.startsWith("format"), insertion=mode.startsWith("insert"), styling=mode.startsWith("styles"),geometric=mode.startsWith("geometry"),regional=mode.startsWith("regions"),drawingsMode=mode.startsWith("drawings");
  const drawings={pictures:[{key:"empty",spec:{kind:"empty"}}],drawings:[{key:"one",kind:"Picture",formatIndex:1,beginRow:0,beginRowOffset:0,endRow:1,endRowOffset:0,beginColumn:0,beginColumnOffset:0,endColumn:1,endColumnOffset:0,autoSize:false,pictureSize:"Proportionally",picture:{key:"empty"},names:["Seal"]}]};
  const regions={areas:[{name:"Header",kind:"Rows",beginRow:0,endRow:1,beginColumn:-1,endColumn:-1}],merges:[],removeAreas:[],unmerge:[]};
  const geometry={columnSets:[{target:{create:"band"},size:3,columns:[]}],rows:[{row:0,scope:{key:"band"}}]};
  const styles={fonts:[],lines:[],formats:[{key:"style",spec:{horizontalAlignment:"Right"}}]};
  const newCells=[{row:0,column:0,content:{kind:"text",text:"New"}},{row:0,column:1,content:{kind:"parameter",name:"Item"}}];
  const calls=[],messages=[];
  let handler,finish,clipFinish,committed=false,reads=0,writes=0,clipboardReads=0;
  const panel={onDidDispose(){},reveal(){},webview:{cspSource:"test",asWebviewUri:u=>u.fsPath,onDidReceiveMessage:h=>{handler=h;},postMessage:async msg=>{messages.push(msg);if(msg.type==="idle")finish?.();if(msg.type==="clipboard")clipFinish?.(msg);return true;}}};
  const api={env:{clipboard:{readText:async()=>{clipboardReads++;return "A\tB";}}},workspace:{isTrusted:true,textDocuments:[]},Uri:{joinPath:(u,n)=>uri(resolve(u.fsPath,n)),file:uri},ViewColumn:{Active:1},window:{createWebviewPanel:()=>panel}};
  const project={info:{type:"configuration",sourcePath:wire(resolve(tmpdir(),"eska-template-mock"))},key:"mock"};
  const entry={project,node:{metadataKind:"common-template",id:{kind:"object",objectId:"common-template:Sheet"},label:{kind:"name",text:"Sheet"}}};
  const tree={request:async (scope,method,args)=>{
    assert.equal(scope,project);calls.push(method);
    switch(method){
      case "metadata/spreadsheetLayout":
        reads++;
        if(reads===2&&mode==="refreshFails")throw new Error("read unavailable");
        if(invalidScopes){const l=layout("Old");l.rows[0].columnsId="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
          return {snapshot:before,writable:true,formatWritable:true,insertWritable:true,styleWritable:true,geometryWritable:true,regionsWritable:true,drawingsWritable:true,paths,layout:l};}
        if(insertion){const l=layout("");l.documentHeight=1;l.virtualRows=1;l.columnCount=3;l.columnSets=[{id:null,size:3,defaultFormat:null,columns:[]}];l.rows[0].cells=committed?[{column:0,format:null,texts:{ru:"New"},parameter:null,value:null,editableLanguages:["ru"]},{column:1,format:null,texts:{},parameter:"Item",value:null,editableLanguages:[]}]:[];return {snapshot:committed?after:before,writable:true,formatWritable:true,insertWritable:mode!=="insertDisabled",paths,layout:l};}
        return {snapshot:committed?after:before,writable:true,formatWritable:formatting,styleWritable:styling&&mode!=="stylesDisabled",geometryWritable:geometric&&mode!=="geometryDisabled",regionsWritable:regional&&mode!=="regionsDisabled",drawingsWritable:drawingsMode&&mode!=="drawingsDisabled",paths,layout:formatting?formattedLayout(committed):layout(committed?"New":"Old")};
      case "metadata/spreadsheetDrawingsPreview":
        assert.deepEqual(args.drawings,drawings);
        return {snapshot:before,outputSnapshot:output,resultSnapshot:after,changed:true,paths:[paths[2]],pictureIds:{empty:1},drawingIds:{[mode==="drawingsMismatch"?"bad":"one"]:1},addedPictures:1,addedDrawings:1,addedNames:1};
      case "metadata/spreadsheetDrawingsApply":
        writes++;assert.equal(args.outputSnapshot,output);assert.deepEqual(args.drawings,drawings);committed=true;
        if(mode==="drawingsLost")throw new Error("response lost");
        return {changed:true,outputSnapshot:output,resultSnapshot:after};
      case "metadata/spreadsheetRegionsPreview":
        assert.deepEqual(args.regions,regions);
        return {snapshot:before,outputSnapshot:output,resultSnapshot:after,changed:true,paths:[paths[2]],addedAreas:mode==="regionsMismatch"?2:1,removedAreas:0,merged:0,unmerged:0};
      case "metadata/spreadsheetRegionsApply":
        writes++;assert.equal(args.outputSnapshot,output);assert.deepEqual(args.regions,regions);committed=true;
        if(mode==="regionsLost")throw new Error("response lost");
        return {changed:true,outputSnapshot:output,resultSnapshot:after};
      case "metadata/spreadsheetGeometryPreview":
        assert.deepEqual(args.geometry,geometry);
        return {snapshot:before,outputSnapshot:output,resultSnapshot:after,changed:true,paths:[paths[2]],columnSetIds:{[mode==="geometryMismatch"?"bad":"band"]:"0f728c31-e204-4a0d-847f-8a0e2ddef56b"},changedColumnRecords:1,changedRows:1,defaultChanged:false};
      case "metadata/spreadsheetGeometryApply":
        writes++;assert.equal(args.outputSnapshot,output);assert.deepEqual(args.geometry,geometry);committed=true;
        if(mode==="geometryLost")throw new Error("response lost");
        return {changed:true,outputSnapshot:output,resultSnapshot:after};
      case "metadata/spreadsheetStylesPreview":
        assert.deepEqual(args.styles,styles);
        return {changed:mode!=="stylesNoop",snapshot:before,outputSnapshot:output,resultSnapshot:mode==="stylesNoop"?before:after,paths:mode==="stylesNoop"?[]:[paths[2]],fontIds:{},lineIds:{},formatIds:{[mode==="stylesMismatch"?"wrong":"style"]:1},addedFonts:0,addedLines:0,addedFormats:mode==="stylesNoop"?0:1};
      case "metadata/spreadsheetStylesApply":
        writes++;assert.equal(args.outputSnapshot,output);committed=true;
        if(mode==="stylesLost")throw new Error("response lost");
        return {changed:true,outputSnapshot:output,resultSnapshot:after};
      case "metadata/spreadsheetInsertPreview":
        assert.deepEqual(args.cells,newCells);
        return {changed:true,snapshot:before,inserted:2,cells:[{row:0,column:0},{row:0,column:mode==="insertMismatch"?2:1}],outputSnapshot:output,resultSnapshot:after,paths:[paths[2]]};
      case "metadata/spreadsheetInsertApply":
        writes++;assert.equal(args.outputSnapshot,output);assert.deepEqual(args.cells,newCells);committed=true;
        if(mode==="insertLost")throw new Error("response lost");
        return {changed:true,outputSnapshot:output,resultSnapshot:after};
      case "metadata/spreadsheetFormatPreview":
        assert.deepEqual(args.patch,{backColor:"#DCEBFA",horizontalAlignment:"Right"});
        return {changed:true,snapshot:before,before:{backColor:null,textColor:null,horizontalAlignment:"Left"},after:{backColor:"#DCEBFA",textColor:null,horizontalAlignment:mode==="formatMismatch"?"Center":"Right"},outputSnapshot:output,resultSnapshot:after,paths:[paths[2]]};
      case "metadata/spreadsheetFormatApply":
        writes++;assert.equal(args.outputSnapshot,output);committed=true;
        return {changed:true,outputSnapshot:output,resultSnapshot:after};
      case "metadata/spreadsheetCell":
        return {snapshot:before,writable:true,text:"Old",paths};
      case "metadata/spreadsheetCellPreview":
        return {changed:true,snapshot:before,before:"Old",after:"New",outputSnapshot:output,resultSnapshot:after,paths:[paths[2]]};
      case "metadata/spreadsheetCellApply":
        writes++;assert.equal(args.outputSnapshot,output);
        if(mode!=="notCommitted")committed=true;
        if(mode==="lostReceipt"||mode==="notCommitted")throw new Error("response lost");
        return {changed:true,outputSnapshot:output,resultSnapshot:after};
      default:throw new Error(method);
    }
  }};
  const editor=new SpreadsheetLayoutEditor(api,()=>false,uri(resolve(tmpdir(),"eska-extension")));
  await editor.run(tree,entry,()=>true,"ru-RU",true,formatting||insertion,insertion,styling,geometric,regional,drawingsMode||invalidScopes,false,diagnostic);
  const receive=msg=>new Promise(resolve=>{finish=resolve;handler(msg);});
  await receive({type:"ready"});
  const apply=()=>receive({type:"apply",snapshot:before,address:{row:0,column:0,language:"ru"},text:"New"});
  const applyFormat=()=>receive({type:"applyFormat",snapshot:before,address:{row:0,column:0},patch:{backColor:"#DCEBFA",horizontalAlignment:"Right"}});
  const previewDrawings=()=>receive({type:"previewDrawings",snapshot:before,drawings});
  const applyDrawings=(hash=output)=>receive({type:"applyDrawings",snapshot:before,outputSnapshot:hash});
  const previewRegions=()=>receive({type:"previewRegions",snapshot:before,regions});
  const applyRegions=(hash=output)=>receive({type:"applyRegions",snapshot:before,outputSnapshot:hash});
  const previewGeometry=()=>receive({type:"previewGeometry",snapshot:before,geometry});
  const applyGeometry=(hash=output)=>receive({type:"applyGeometry",snapshot:before,outputSnapshot:hash});
  const define=()=>receive({type:"defineStyles",snapshot:before,styles});
  const insert=()=>receive({type:"insertCells",snapshot:before,cells:newCells});
  const clipboard=(snapshot=before)=>new Promise(resolve=>{clipFinish=resolve;handler({type:"pasteClipboard",snapshot,row:0,column:0});});
  return {messages,calls,receive,apply,applyFormat,insert,define,previewGeometry,applyGeometry,previewRegions,applyRegions,previewDrawings,applyDrawings,clipboard,clipboardReads:()=>clipboardReads,writes:()=>writes};
}

test("confirmed Apply with failed reread leaves Refresh available and never repeats the write",async ()=>{
  const f=await setup("refreshFails");
  await f.apply();
  assert.equal(f.writes(),1);
  assert.equal(f.messages.find(m=>m.type==="submitted")?.notice,"savedRefresh");
  assert.ok(!f.messages.some(m=>m.type==="error"));
  await f.apply(); // Even a forged submission of the stale snapshot cannot write.
  assert.equal(f.writes(),1);
  await f.receive({type:"refresh"});
  const state=f.messages.filter(m=>m.type==="layout").at(-1).state;
  assert.equal(state.snapshot,after);assert.equal(state.writable,true);
  assert.equal(state.layout.rows[0].cells[0].texts.ru,"New");
});

test("a lost Apply receipt is reconciled from the exact result snapshot, never retried",async ()=>{
  const f=await setup("lostReceipt");
  await f.apply();
  assert.equal(f.writes(),1);assert.ok(f.messages.some(m=>m.type==="saved"));
  assert.equal(f.messages.filter(m=>m.type==="layout").at(-1).state.snapshot,after);
});

test("an unconfirmed Apply stays locked until manual refresh if the result does not match",async ()=>{
  const f=await setup("notCommitted");
  await f.apply();
  assert.equal(f.writes(),1);assert.ok(!f.messages.some(m=>m.type==="saved"));
  assert.equal(f.messages.filter(m=>m.type==="submitted").at(-1).notice,"writeUnconfirmed");
  await f.apply();assert.equal(f.writes(),1);
  await f.receive({type:"refresh"});
  assert.equal(f.messages.filter(m=>m.type==="layout").at(-1).state.snapshot,before);
});

test("formatting uses one exact reviewed copy and refreshes only after Apply",async ()=>{
  const f=await setup("format");
  await f.applyFormat();
  assert.equal(f.writes(),1);
  assert.deepEqual(f.calls,["metadata/spreadsheetLayout","metadata/spreadsheetFormatPreview","metadata/spreadsheetFormatApply","metadata/spreadsheetLayout"]);
  const state=f.messages.filter(m=>m.type==="layout").at(-1).state;
  assert.equal(state.snapshot,after);assert.equal(state.layout.formats[1].backColor,"#DCEBFA");
});

test("mismatched formatting preview cannot write",async ()=>{
  const f=await setup("formatMismatch");
  await f.applyFormat();
  assert.equal(f.writes(),0);assert.ok(f.messages.some(m=>m.type==="error"));
});

test("new cells use one exact batch preview and reconcile a lost receipt without retry",async()=>{
  for(const mode of ["insert","insertLost"]){
    const f=await setup(mode);await f.insert();assert.equal(f.writes(),1);
    assert.deepEqual(f.calls,["metadata/spreadsheetLayout","metadata/spreadsheetInsertPreview","metadata/spreadsheetInsertApply","metadata/spreadsheetLayout"]);
    assert.ok(f.messages.some(m=>m.type==="saved"));await f.insert();assert.equal(f.writes(),1);
  }
});
test("unavailable new cells or mismatched coordinates cannot publish",async()=>{
  for(const mode of ["insertDisabled","insertMismatch"]){
    const f=await setup(mode);await f.insert();assert.equal(f.writes(),0);assert.ok(f.messages.some(m=>m.type==="error"));
  }
});

test("clipboard content is read only on an explicit current paste action and never writes automatically",async()=>{
  const f=await setup("insert");assert.equal(f.clipboardReads(),0);
  const message=await f.clipboard();assert.equal(message.text,"A\tB");
  assert.equal(message.snapshot,before);assert.equal(message.row,0);assert.equal(message.column,0);
  assert.equal(f.clipboardReads(),1);assert.equal(f.writes(),0);
});

test("style definitions admit reviewed exact IDs, reconcile lost receipts, and never write duplicate or rejected plans",async()=>{
  for(const mode of ["styles","stylesLost","stylesNoop","stylesMismatch","stylesDisabled"]){
    const f=await setup(mode);await f.define();assert.equal(f.writes(),mode==="styles"||mode==="stylesLost"?1:0);
    assert.equal(f.messages.some(m=>m.type==="styleDefined"),mode==="styles"||mode==="stylesLost"||mode==="stylesNoop");
  }
});

test("geometry has a separate reviewed plan and explicit apply, with no write on invalid preview",async()=>{
 for(const mode of ["geometry","geometryLost","geometryDisabled","geometryMismatch"]){const f=await setup(mode);await f.previewGeometry();assert.equal(f.writes(),0);await f.applyGeometry();assert.equal(f.writes(),mode==="geometry"||mode==="geometryLost"?1:0);}
 const f=await setup("geometry");await f.previewGeometry();await f.applyGeometry("z".repeat(64));assert.equal(f.writes(),0);await f.applyGeometry();assert.equal(f.writes(),0);
});

test("named area and merge plans require matching preview and cannot substitute a geometry plan",async()=>{
  for(const mode of ["regions","regionsLost","regionsDisabled","regionsMismatch"]){const f=await setup(mode);await f.previewRegions();assert.equal(f.writes(),0);await f.applyRegions();assert.equal(f.writes(),mode==="regions"||mode==="regionsLost"?1:0);}
  const f=await setup("regions");await f.previewRegions();await f.applyGeometry();assert.equal(f.writes(),0);await f.applyRegions();assert.equal(f.writes(),0);
});

test("drawing creation requires matching reviewed identity map and explicit apply",async()=>{
  for(const mode of ["drawings","drawingsLost","drawingsDisabled","drawingsMismatch"]){const f=await setup(mode);await f.previewDrawings();assert.equal(f.writes(),0);await f.applyDrawings();assert.equal(f.writes(),mode==="drawings"||mode==="drawingsLost"?1:0);}
});

test("diagnostic-capable unknown column scope opens read-only, while old API remains strict",async()=>{
  const f=await setup("invalidScopes");
  const state=f.messages.find(m=>m.type==="layout")?.state;
  assert.equal(state.invalidColumnScopes,true);
  assert.equal(state.writable,false);
  for(const key of ["formatWritable","insertWritable","styleWritable","geometryWritable","regionsWritable","drawingsWritable"])assert.equal(state[key],false);
  await f.apply();assert.equal(f.writes(),0);
  assert.deepEqual(f.calls,["metadata/spreadsheetLayout"]);
  const old=await setup("invalidScopesOld");
  assert.ok(old.messages.some(m=>m.type==="error"));assert.ok(!old.messages.some(m=>m.type==="layout"));
});
