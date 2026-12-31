import type * as vscode from "vscode";
import { createHash, randomBytes } from "node:crypto";
import { isRecord, isWirePath, ExplorerError, type WirePath } from "./protocol.js";
import { existingSource, hasDirtySource, nativePath, resolveSourcePath } from "./source.js";
import { picturePreview } from "./picture.js";
import { isExternalTemplateTarget } from "./spreadsheet-cell-editor.js";
import { isLayout, isFormatPatch, formatFields, type Layout, type CellAddress } from "./spreadsheet-layout-model.js";
import { isDrawingBookRequest,pictureBytesLimit } from "./spreadsheet-drawings-model.js";
import { isDiagnosticPage } from "./spreadsheet-diagnostics-model.js";
import { isReferenceQuery, isReferenceResult, referenceKey, type ReferenceResult } from "./spreadsheet-reference-model.js";
import { isRegionsRequest } from "./spreadsheet-regions-model.js";
import { isGeometryRequest } from "./spreadsheet-geometry-model.js";
import { isNewCells } from "./spreadsheet-insert-model.js";
import {isCopyRangeRequest,isCopyRangePlan} from "./spreadsheet-copy-model.js";
import {isLayoutRenameRequest,isLayoutRenamePlan} from "./spreadsheet-rename-model.js";
import { isPaintFormatRequest,isPaintFormatPlan } from "./spreadsheet-paint-model.js";
import { isReplaceTextRequest,isReplaceTextPlan } from "./spreadsheet-replace-model.js";
import type { MetadataTree, TreeEntry } from "./tree.js";

const hash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
type ViewState={snapshot:string;invalidColumnScopes?:boolean;writable:boolean;formatWritable:boolean;insertWritable:boolean;styleWritable:boolean;geometryWritable:boolean;regionsWritable:boolean;drawingsWritable:boolean;replaceWritable:boolean;paintWritable:boolean;renameWritable:boolean;copyWritable:boolean;history?:{undo:boolean;redo:boolean};paths:WirePath[];layout:Layout};
type Panel={key:string;panel:vscode.WebviewPanel;tree:MetadataTree;entry:TreeEntry;current:()=>boolean;language:"ru-RU"|"en-US";name:string;id:string;external:boolean;pictureEnabled:boolean;formatEnabled:boolean;insertEnabled:boolean;styleEnabled:boolean;geometryEnabled:boolean;regionsEnabled:boolean;drawingsEnabled:boolean;referencesEnabled:boolean;diagnosticsEnabled:boolean;replaceEnabled:boolean;paintEnabled:boolean;historyEnabled:boolean;renameEnabled:boolean;copyEnabled:boolean;diagnosticsAbort:AbortController|undefined;referenceAbort:AbortController|undefined;referenceResults:ReferenceResult|undefined;structureReview:{prefix:string;args:Record<string,unknown>;plan:Record<string,unknown>}|undefined;busy:boolean;pictureRequests:Set<number>;state:ViewState|undefined;ready:boolean};

export class SpreadsheetLayoutEditor {
  private readonly views=new Map<string,Panel>();
  constructor(private readonly api:typeof vscode,private readonly readOnly:(uri:vscode.Uri)=>boolean,private readonly extensionUri:vscode.Uri){}
  stale(){for(const view of this.views.values())view.panel.dispose();this.views.clear();}
  dispose(){this.stale();}
  private valid(view:Panel){return view.current()&&this.api.workspace.isTrusted&&this.views.get(view.key)===view;}
  private check(view:Panel){if(!this.valid(view))throw new ExplorerError("cancelled");}
  async run(tree:MetadataTree,entry:TreeEntry,current:()=>boolean,language:"ru-RU"|"en-US",pictureEnabled:boolean,formatEnabled=false,insertEnabled=false,styleEnabled=false,geometryEnabled=false,regionsEnabled=false,drawingsEnabled=false,referencesEnabled=false,diagnosticsEnabled=false,replaceEnabled=false,paintEnabled=false,historyEnabled=false,renameEnabled=false,copyEnabled=false){
    if(!this.api.workspace.isTrusted||entry.node.id.kind!=="object"||!current())return;
    const id=entry.node.id.objectId,key=entry.project.key+"\0"+id,existing=this.views.get(key);
    if(existing){existing.panel.reveal();return;}
    const name=entry.node.label.kind==="name"?entry.node.label.text:entry.node.label.translations[language];
    const assets=this.api.Uri.joinPath(this.extensionUri,"out");
    const panel=this.api.window.createWebviewPanel("eska.spreadsheetLayout",name,this.api.ViewColumn.Active,{enableScripts:true,localResourceRoots:[assets],retainContextWhenHidden:true});
    const view:Panel={key,panel,tree,entry,current,language,name,id,external:isExternalTemplateTarget(entry),pictureEnabled,formatEnabled,insertEnabled,styleEnabled,geometryEnabled,regionsEnabled,drawingsEnabled,referencesEnabled,diagnosticsEnabled,replaceEnabled,paintEnabled,historyEnabled,renameEnabled,copyEnabled,diagnosticsAbort:undefined,referenceAbort:undefined,referenceResults:undefined,structureReview:undefined,busy:false,pictureRequests:new Set(),state:undefined,ready:false};
    this.views.set(key,view);panel.onDidDispose(()=>{view.referenceAbort?.abort();view.diagnosticsAbort?.abort();if(this.views.get(key)===view)this.views.delete(key);});
    panel.webview.onDidReceiveMessage(message=>{void this.receive(view,message);});
    const nonce=randomBytes(18).toString("base64"),uri=(n:string)=>panel.webview.asWebviewUri(this.api.Uri.joinPath(assets,n));
    panel.webview.html=`<!DOCTYPE html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; img-src data:; style-src ${panel.webview.cspSource} 'unsafe-inline'"><link rel="stylesheet" href="${uri("spreadsheet-layout.css")}"></head><body><main id="root"></main><script nonce="${nonce}" src="${uri("spreadsheet-layout.js")}"></script></body></html>`;
  }
  private request(view:Panel,method:string,args:Record<string,unknown>={}){this.check(view);return view.tree.request(view.entry.project,"metadata/"+method,{objectId:view.id,...args});}
  private async publish(view:Panel,type:string,extra:Record<string,unknown>={}){if(this.valid(view))await view.panel.webview.postMessage({type,name:view.name,language:view.language,...extra});}
  private async refresh(view:Panel){
    view.structureReview=undefined;view.referenceAbort?.abort();view.diagnosticsAbort?.abort();view.referenceResults=undefined;
    const info=await this.request(view,view.external?"externalSpreadsheetLayout":"spreadsheetLayout");
    this.check(view);
    if(!hash(info.snapshot)||typeof info.writable!=="boolean"||!Array.isArray(info.paths)||!info.paths.every(isWirePath)||info.paths.length<3||info.paths.length>4)throw new ExplorerError("protocolInvalid");
    const layout=info.layout;
    const exact=isLayout(layout);
    if(!exact&&(!view.diagnosticsEnabled||!isLayout(layout,true)))throw new ExplorerError("protocolInvalid");
    // These are semantic errors the backend diagnostics can explain. Render a
    // bounded, explicitly approximate read-only projection, never a write target.
    const writable=exact&&info.writable;
    view.state={snapshot:info.snapshot,invalidColumnScopes:!exact,writable,formatWritable:view.formatEnabled&&writable&&info.formatWritable===true,insertWritable:view.insertEnabled&&writable&&info.insertWritable===true,styleWritable:view.styleEnabled&&writable&&info.styleWritable===true,geometryWritable:view.geometryEnabled&&writable&&info.geometryWritable===true,regionsWritable:view.regionsEnabled&&writable&&info.regionsWritable===true,drawingsWritable:view.drawingsEnabled&&writable&&info.drawingsWritable===true,replaceWritable:view.replaceEnabled&&writable&&info.formatWritable===true,paintWritable:view.paintEnabled&&writable&&info.formatWritable===true,renameWritable:view.renameEnabled&&view.referencesEnabled&&writable&&info.formatWritable===true,copyWritable:view.copyEnabled&&writable&&info.insertWritable===true&&info.regionsWritable===true,paths:info.paths,layout};
    if(view.historyEnabled&&writable&&info.formatWritable===true&&isRecord(info.history)&&typeof info.history.undo==="boolean"&&typeof info.history.redo==="boolean")view.state.history={undo:info.history.undo,redo:info.history.redo};
    view.pictureRequests.clear();
    await this.publish(view,"layout",{state:view.state,pictureEnabled:view.pictureEnabled,referencesEnabled:view.referencesEnabled,diagnosticsEnabled:view.diagnosticsEnabled});
  }
  private async guard(view:Panel){
    this.check(view);const state=view.state;
    if(!state?.writable)throw new ExplorerError("requestFailed","property_read_only");
    const paths=state.paths.map(p=>resolveSourcePath(view.entry.project.info.sourcePath,p));
    if(!paths[2]||this.readOnly(this.api.Uri.file(paths[2])))throw new ExplorerError("requestFailed","property_read_only");
    if(await hasDirtySource(paths,this.api.workspace.textDocuments))throw new ExplorerError("requestFailed","template_dirty");
    this.check(view);
  }
  // A request can commit successfully even if its response (or the following
  // read) fails. Never submit the same draft again on an old snapshot.
  private async lockSubmitted(view:Panel,notice:string){
    if(view.state)view.state={...view.state,writable:false};
    await this.publish(view,"submitted",{notice});
  }
  private async applyReviewed(view:Panel,prefix:string,args:Record<string,unknown>,plan:Record<string,unknown>){
    let confirmed=false;
    try{
      const result=await this.request(view,prefix+"Apply",{...args,outputSnapshot:plan.outputSnapshot});
      confirmed=result.changed===true&&result.outputSnapshot===plan.outputSnapshot&&result.resultSnapshot===plan.resultSnapshot;
    }catch{/* A lost Apply response is not proof that the write failed. */}
    await this.lockSubmitted(view,confirmed?"savedRefresh":"writeUnconfirmed");
    try{
      await this.refresh(view);
      if(confirmed||view.state?.snapshot===plan.resultSnapshot){
        await this.publish(view,"saved");
      }else{
        await this.lockSubmitted(view,"writeUnconfirmed");
      }
    }catch{
      // The receipt remains authoritative; a manual Refresh can recover.
      // Keep the last view read-only rather than reviving the submitted draft.
    }
  }
  private async apply(view:Panel,message:Record<string,unknown>){
    const state=view.state,address=message.address,text=message.text;
    if(!state||message.snapshot!==state.snapshot||!isRecord(address)||typeof text!=="string"||Buffer.byteLength(text)>16*1024)throw new ExplorerError("protocolInvalid");
    const {row,column,language}=address;
    if(typeof row!=="number"||!Number.isInteger(row)||row<0||typeof column!=="number"||!Number.isInteger(column)||column<0||typeof language!=="string")throw new ExplorerError("protocolInvalid");
    const cell=state.layout.rows.find(r=>r.index===row)?.cells.find(c=>c.column===column);
    if(!cell?.editableLanguages.includes(language))throw new ExplorerError("requestFailed","property_read_only");
    const target:CellAddress={row,column,language},prefix=view.external?"externalSpreadsheetCell":"spreadsheetCell";
    await this.guard(view);
    const info=await this.request(view,prefix,{cell:target});
    if(info.snapshot!==state.snapshot||info.writable!==true||typeof info.text!=="string"||!Array.isArray(info.paths)||!info.paths.every(isWirePath)||info.paths.length!==state.paths.length||!info.paths.every((p,i)=>nativePath(p)===nativePath(state.paths[i]!)))throw new ExplorerError("sourceChanged");
    if(text===info.text){await this.publish(view,"saved");return;}
    const args={cell:target,snapshot:state.snapshot,text};
    const plan=await this.request(view,prefix+"Preview",args);
    if(plan.changed!==true||plan.snapshot!==state.snapshot||plan.before!==info.text||plan.after!==text||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot)||!Array.isArray(plan.paths)||plan.paths.length!==1||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    await this.applyReviewed(view,prefix,args,plan);
  }
  private async applyFormat(view:Panel,message:Record<string,unknown>){
    const state=view.state,address=message.address,patch=message.patch;
    if(!view.formatEnabled||!state?.formatWritable||message.snapshot!==state.snapshot||!isRecord(address)||!isFormatPatch(patch))throw new ExplorerError("protocolInvalid");
    const {row,column}=address;
    if(typeof row!=="number"||!Number.isInteger(row)||row<0||typeof column!=="number"||!Number.isInteger(column)||column<0)throw new ExplorerError("protocolInvalid");
    const cell=state.layout.rows.find(r=>r.index===row)?.cells.find(c=>c.column===column);
    const format=cell?.format?state.layout.formats[cell.format-1]:undefined;
    if(!cell?.formatEditable||!format)throw new ExplorerError("requestFailed","property_read_only");
    await this.guard(view);
    const args={cell:{row,column},snapshot:state.snapshot,patch};
    const plan=await this.request(view,"spreadsheetFormatPreview",args);
    if(!isRecord(plan.before)||!isRecord(plan.after)||plan.snapshot!==state.snapshot||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot))throw new ExplorerError("protocolInvalid");
    const before=plan.before,after=plan.after;
    if(!formatFields.every(key=>before[key]===format[key]&&after[key]===(patch[key]===undefined?format[key]:key==="horizontalAlignment"?patch[key]:patch[key]?.toUpperCase())))throw new ExplorerError("sourceChanged");
    if(plan.changed===false&&formatFields.every(key=>before[key]===after[key])){await this.publish(view,"saved");return;}
    if(plan.changed!==true||!Array.isArray(plan.paths)||plan.paths.length!==1||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    await this.applyReviewed(view,"spreadsheetFormat",args,plan);
  }
  private async insertCells(view:Panel,message:Record<string,unknown>){
    const state=view.state,cells=message.cells;
    if(!view.insertEnabled||!state?.insertWritable||message.snapshot!==state.snapshot||!isNewCells(cells))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={cells,snapshot:state.snapshot};
    const plan=await this.request(view,"spreadsheetInsertPreview",args);
    if(plan.changed!==true||plan.snapshot!==state.snapshot||plan.inserted!==cells.length||!Array.isArray(plan.cells)||plan.cells.length!==cells.length
      ||!plan.cells.every((value,i)=>isRecord(value)&&value.row===cells[i]!.row&&value.column===cells[i]!.column)
      ||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot)||!Array.isArray(plan.paths)||plan.paths.length!==1||!isWirePath(plan.paths[0])
      ||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    await this.applyReviewed(view,"spreadsheetInsert",args,plan);
  }
  private async defineStyles(view:Panel,message:Record<string,unknown>){
    const state=view.state,styles=message.styles;
    if(!view.styleEnabled||!state?.styleWritable||message.snapshot!==state.snapshot||!isRecord(styles)
      ||!Array.isArray(styles.fonts)||styles.fonts.length>64||!Array.isArray(styles.lines)||styles.lines.length>64||!Array.isArray(styles.formats)||styles.formats.length>128
      ||Buffer.byteLength(JSON.stringify(styles))>256*1024)throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={styles,snapshot:state.snapshot},plan=await this.request(view,"spreadsheetStylesPreview",args);
    if(plan.snapshot!==state.snapshot||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot)||typeof plan.changed!=="boolean")throw new ExplorerError("protocolInvalid");
    let addedTotal=0;
    for(const [records,ids,added,start,max] of [[styles.fonts,plan.fontIds,plan.addedFonts,0,20000],[styles.lines,plan.lineIds,plan.addedLines,0,20000],[styles.formats,plan.formatIds,plan.addedFormats,1,50000]] as const){
      if(!isRecord(ids)||typeof added!=="number"||!Number.isInteger(added)||added<0||added>records.length||Object.keys(ids).length!==records.length||
        !records.every(r=>isRecord(r)&&typeof r.key==="string"&&Object.hasOwn(ids,r.key)&&typeof ids[r.key]==="number"&&Number.isInteger(ids[r.key])&&Number(ids[r.key])>=start&&Number(ids[r.key])<=max))throw new ExplorerError("protocolInvalid");
      addedTotal+=added;
    }
    if(plan.changed!==(addedTotal>0))throw new ExplorerError("protocolInvalid");
    if(plan.changed===false){if(plan.resultSnapshot!==state.snapshot||!Array.isArray(plan.paths)||plan.paths.length!==0)throw new ExplorerError("protocolInvalid");await this.publish(view,"styleDefined",{formatIds:plan.formatIds});return;}
    if(!Array.isArray(plan.paths)||plan.paths.length!==1||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    await this.applyReviewed(view,"spreadsheetStyles",args,plan);
    if(view.state?.snapshot===plan.resultSnapshot)await this.publish(view,"styleDefined",{formatIds:plan.formatIds});
  }
  private async previewGeometry(view:Panel,message:Record<string,unknown>){
    view.structureReview=undefined;
    const state=view.state,geometry=message.geometry;
    if(!view.geometryEnabled||!state?.geometryWritable||message.snapshot!==state.snapshot||!isGeometryRequest(geometry))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={snapshot:state.snapshot,geometry},plan=await this.request(view,"spreadsheetGeometryPreview",args);
    if(plan.snapshot!==state.snapshot||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot)||typeof plan.changed!=="boolean"||!isRecord(plan.columnSetIds)
      ||typeof plan.changedColumnRecords!=="number"||!Number.isInteger(plan.changedColumnRecords)||plan.changedColumnRecords<0||
      plan.changedColumnRecords>geometry.columnSets.reduce((n,s)=>n+s.columns.length+1,0)
      ||typeof plan.changedRows!=="number"||!Number.isInteger(plan.changedRows)||plan.changedRows<0||plan.changedRows>geometry.rows.length||typeof plan.defaultChanged!=="boolean")throw new ExplorerError("protocolInvalid");
    const keys=geometry.columnSets.flatMap(s=>s.target!=="main"&&"create" in s.target?[s.target.create]:[]);
    const ids=plan.columnSetIds;
    if(keys.length!==Object.keys(ids).length||!keys.every(k=>Object.hasOwn(ids,k)&&typeof ids[k]==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ids[k] as string)))throw new ExplorerError("protocolInvalid");
    if(plan.changed!==(plan.changedColumnRecords>0||plan.changedRows>0||plan.defaultChanged)||!Array.isArray(plan.paths)||
      (plan.changed?plan.paths.length!==1||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!):plan.paths.length!==0||plan.resultSnapshot!==state.snapshot))throw new ExplorerError("protocolInvalid");
    if(plan.changed)view.structureReview={prefix:"spreadsheetGeometry",args,plan};
    await this.publish(view,"geometryReview",{plan,geometry});
  }
  private async previewRegions(view:Panel,message:Record<string,unknown>){
    view.structureReview=undefined;
    const state=view.state,regions=message.regions;
    if(!view.regionsEnabled||!state?.regionsWritable||message.snapshot!==state.snapshot||!isRegionsRequest(regions))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={snapshot:state.snapshot,regions},plan=await this.request(view,"spreadsheetRegionsPreview",args);
    if(plan.snapshot!==state.snapshot||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot)||plan.changed!==true||
       plan.addedAreas!==regions.areas.length||plan.removedAreas!==regions.removeAreas.length||plan.merged!==regions.merges.length||plan.unmerged!==regions.unmerge.length||
       !Array.isArray(plan.paths)||plan.paths.length!==1||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    view.structureReview={prefix:"spreadsheetRegions",args,plan};
    await this.publish(view,"regionsReview",{plan,regions});
  }
  private async previewDrawings(view:Panel,message:Record<string,unknown>){
    view.structureReview=undefined;
    const state=view.state,drawings=message.drawings;
    if(!view.drawingsEnabled||!state?.drawingsWritable||message.snapshot!==state.snapshot||!isDrawingBookRequest(drawings))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={snapshot:state.snapshot,drawings},plan=await this.request(view,"spreadsheetDrawingsPreview",args);
    const ids=(values:{key:string}[],map:unknown)=>isRecord(map)&&Object.keys(map).length===values.length&&values.every(v=>Object.hasOwn(map,v.key)&&typeof map[v.key]==="number"&&Number.isInteger(map[v.key])&&Number(map[v.key])>0&&Number(map[v.key])<=20000);
    if(plan.snapshot!==state.snapshot||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot)||typeof plan.changed!=="boolean"||
      !ids(drawings.pictures,plan.pictureIds)||!ids(drawings.drawings,plan.drawingIds)||typeof plan.addedPictures!=="number"||!Number.isInteger(plan.addedPictures)||plan.addedPictures<0||plan.addedPictures>drawings.pictures.length||
      plan.addedDrawings!==drawings.drawings.length||plan.addedNames!==drawings.drawings.reduce((n,d)=>n+d.names.length,0)||
      plan.changed!==(plan.addedPictures>0||drawings.drawings.length>0)||!Array.isArray(plan.paths)||
      (plan.changed?plan.paths.length!==1||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!):plan.paths.length!==0||plan.resultSnapshot!==state.snapshot))throw new ExplorerError("protocolInvalid");
    if(plan.changed)view.structureReview={prefix:"spreadsheetDrawings",args,plan};
    await this.publish(view,"drawingsReview",{plan,drawings});
  }
  private async previewReplaceText(view:Panel,message:Record<string,unknown>){
    view.structureReview=undefined;
    const state=view.state,replace=message.replace;
    if(!view.replaceEnabled||!state?.replaceWritable||message.snapshot!==state.snapshot||!isReplaceTextRequest(replace))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={snapshot:state.snapshot,replace},plan=await this.request(view,"spreadsheetReplaceTextPreview",args);
    if(!isReplaceTextPlan(plan,replace,state.layout,state.snapshot)||!Array.isArray(plan.paths)||(plan.changed&&(!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))))throw new ExplorerError("protocolInvalid");
    if(plan.changed)view.structureReview={prefix:"spreadsheetReplaceText",args,plan};
    await this.publish(view,"replaceReview",{plan,replace});
  }
  private async replayHistory(view:Panel,message:Record<string,unknown>){
    const state=view.state,direction=message.direction;
    if(!state||!view.historyEnabled||message.snapshot!==state.snapshot||(direction!=="undo"&&direction!=="redo")||state.history?.[direction]!==true)throw new ExplorerError("sourceChanged");
    await this.guard(view);
    const args={snapshot:state.snapshot,direction},plan=await this.request(view,"spreadsheetHistoryPreview",args);
    if(plan.snapshot!==state.snapshot||plan.changed!==true||!hash(plan.outputSnapshot)||!hash(plan.resultSnapshot)||plan.resultSnapshot===state.snapshot||!Array.isArray(plan.paths)||plan.paths.length!==1||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    await this.applyReviewed(view,"spreadsheetHistory",args,plan);
  }
  private async previewRenameLayout(view:Panel,message:Record<string,unknown>){
    view.structureReview=undefined;
    const state=view.state,rename=message.rename,impact=view.referenceResults;
    if(!state?.renameWritable||!view.renameEnabled||message.snapshot!==state.snapshot||!isLayoutRenameRequest(rename)||!impact||impact.snapshot!==state.snapshot||impact.kind!==rename.kind||impact.name!==rename.from)throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={snapshot:state.snapshot,rename},plan=await this.request(view,"spreadsheetRenameLayoutPreview",args);
    if(!isLayoutRenamePlan(plan,rename,state.layout,state.snapshot)||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    view.structureReview={prefix:"spreadsheetRenameLayout",args,plan};
    await this.publish(view,"renameReview",{plan,rename});
  }
  private async previewCopyRange(view:Panel,message:Record<string,unknown>){
    view.structureReview=undefined;const state=view.state,copy=message.copy;
    if(!view.copyEnabled||!state?.copyWritable||message.snapshot!==state.snapshot||!isCopyRangeRequest(copy))throw new ExplorerError("protocolInvalid");
    await this.guard(view);const args={snapshot:state.snapshot,copy},plan=await this.request(view,"spreadsheetCopyRangePreview",args);
    if(!isCopyRangePlan(plan,copy,state.layout,state.snapshot)||!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))throw new ExplorerError("protocolInvalid");
    view.structureReview={prefix:"spreadsheetCopyRange",args,plan};await this.publish(view,"copyReview",{plan,copy});
  }
  private async previewPaintFormat(view:Panel,message:Record<string,unknown>){
    view.structureReview=undefined;
    const state=view.state,paint=message.paint;
    if(!view.paintEnabled||!state?.paintWritable||message.snapshot!==state.snapshot||!isPaintFormatRequest(paint))throw new ExplorerError("protocolInvalid");
    await this.guard(view);
    const args={snapshot:state.snapshot,paint},plan=await this.request(view,"spreadsheetPaintFormatPreview",args);
    if(!isPaintFormatPlan(plan,paint,state.layout,state.snapshot)||!Array.isArray(plan.paths)||(plan.changed&&(!isWirePath(plan.paths[0])||nativePath(plan.paths[0])!==nativePath(state.paths[2]!))))throw new ExplorerError("protocolInvalid");
    if(plan.changed)view.structureReview={prefix:"spreadsheetPaintFormat",args,plan};
    await this.publish(view,"paintReview",{plan,paint});
  }
  private async chooseDrawingPicture(view:Panel,message:Record<string,unknown>){
    const state=view.state;
    if(view.busy||!state?.drawingsWritable||message.snapshot!==state.snapshot)return;
    try{
      const selected=await this.api.window.showOpenDialog({canSelectMany:false,canSelectFiles:true,canSelectFolders:false,filters:{"PNG":["png"]},openLabel:view.language==="ru-RU"?"Выбрать PNG":"Choose PNG"});
      const uri=selected?.[0];if(!uri||uri.scheme!=="file"||!this.valid(view)||view.state?.snapshot!==state.snapshot)return;
      const stat=await this.api.workspace.fs.stat(uri);
      if(stat.size>pictureBytesLimit){await this.publish(view,"error",{notice:"pictureInvalid"});return;}
      const data=await this.api.workspace.fs.readFile(uri);
      if(data.byteLength>pictureBytesLimit||data.byteLength<8||Buffer.from(data.subarray(0,8)).toString("hex")!=="89504e470d0a1a0a"){await this.publish(view,"error",{notice:"pictureInvalid"});return;}
      if(this.valid(view)&&view.state?.snapshot===state.snapshot)await this.publish(view,"drawingPicture",{snapshot:state.snapshot,name:uri.path.split("/").at(-1),base64:Buffer.from(data).toString("base64")});
    }catch{if(this.valid(view))await this.publish(view,"error",{notice:"pictureInvalid"});}
  }
  private async applyStructure(view:Panel,message:Record<string,unknown>,prefix:string){
    const review=view.structureReview,state=view.state;view.structureReview=undefined;
    const allowed=prefix==="spreadsheetGeometry"?state?.geometryWritable:prefix==="spreadsheetRegions"?state?.regionsWritable:prefix==="spreadsheetReplaceText"?state?.replaceWritable:prefix==="spreadsheetPaintFormat"?state?.paintWritable:prefix==="spreadsheetRenameLayout"?state?.renameWritable:prefix==="spreadsheetCopyRange"?state?.copyWritable:state?.drawingsWritable;
    if(!state||!review||review.prefix!==prefix||!allowed||state?.snapshot!==message.snapshot||review.args.snapshot!==state.snapshot||review.plan.outputSnapshot!==message.outputSnapshot)throw new ExplorerError("sourceChanged");
    await this.guard(view);
    await this.applyReviewed(view,prefix,review.args,review.plan);
  }
  private async pictures(view:Panel,message:Record<string,unknown>){
    const state=view.state;
    if(!state||!view.pictureEnabled||message.snapshot!==state.snapshot||!Array.isArray(message.indices)||message.indices.length>8)return;
    const available=new Set((state.layout.pictures??[]).filter(p=>p.available).map(p=>p.index));
    const indices=[...new Set(message.indices.filter((i):i is number=>typeof i==="number"&&Number.isInteger(i)&&available.has(i)&&!view.pictureRequests.has(i)))];
    if(!indices.length)return;
    indices.forEach(i=>view.pictureRequests.add(i));
    const fail=()=>indices.map(index=>({index,status:"unavailable"}));
    try{
      const result=await this.request(view,view.external?"externalSpreadsheetPictures":"spreadsheetPictures",{snapshot: state.snapshot,pictureIndices:indices});
      if(!this.valid(view)||view.state?.snapshot!==state.snapshot)return;
      const values=result.pictures;
      if(result.snapshot!==state.snapshot||!Array.isArray(values)||values.length!==indices.length)throw new ExplorerError("protocolInvalid");
      const pictures=indices.map(index=>{
        const source=values.find((item:unknown)=>isRecord(item)&&item.index===index);
        const preview=picturePreview(source);
        if(preview?.status==="ready"&&preview.mimeType==="image/png")return {index,...preview};
        return {index,status:preview?.status==="ready"?"unsupported":preview?.status??"invalid"};
      });
      await this.publish(view,"pictures",{snapshot:state.snapshot,pictures});
    }catch{
      if(this.valid(view)&&view.state?.snapshot===state.snapshot)await this.publish(view,"pictures",{snapshot:state.snapshot,pictures:fail()});
    }
  }
  private async clipboard(view:Panel,message:Record<string,unknown>){
    const state=view.state,row=message.row,column=message.column;
    if(view.busy||!state?.writable||!state.insertWritable||message.snapshot!==state.snapshot
      ||typeof row!=="number"||!Number.isInteger(row)||row<0||row>99_999||typeof column!=="number"||!Number.isInteger(column)||column<0||column>4095)return;
    try{
      // Only an explicit, foreground UI paste action requests the user's actual clipboard.
      const text=await this.api.env.clipboard.readText();
      if(!this.valid(view)||view.state?.snapshot!==state.snapshot)return;
      if(Buffer.byteLength(text)>256*1024){await this.publish(view,"error",{notice:"paste_invalid"});return;}
      await this.publish(view,"clipboard",{snapshot:state.snapshot,row,column,text});
    }catch{if(this.valid(view))await this.publish(view,"error",{notice:"paste_invalid"});}
  }
  private async references(view:Panel,message:Record<string,unknown>){
    const state=view.state,q=message.query,offset=message.offset;
    if(!state||!view.referencesEnabled||message.snapshot!==state.snapshot||!isReferenceQuery(q)||typeof offset!=="number"||!Number.isSafeInteger(offset)||offset<0||offset>10000)return;
    view.referenceAbort?.abort();const abort=new AbortController();view.referenceAbort=abort;view.referenceResults=undefined;
    try{
      const result=await view.tree.request(view.entry.project,"metadata/spreadsheetReferences",{objectId:view.id,snapshot:state.snapshot,query:referenceKey(q),offset,limit:64},abort.signal);
      if(!this.valid(view)||abort.signal.aborted||view.state?.snapshot!==state.snapshot)return;
      if(!isReferenceResult(result,q,state.snapshot,offset))throw new ExplorerError("protocolInvalid");
      view.referenceResults=result;
      await this.publish(view,"references",{snapshot:state.snapshot,query:q,result});
    }catch{if(this.valid(view)&&!abort.signal.aborted&&view.state?.snapshot===state.snapshot)await this.publish(view,"referenceError",{snapshot:state.snapshot,query:q});}
  }
  private async openReference(view:Panel,message:Record<string,unknown>){
    const results=view.referenceResults,state=view.state,index=message.index;
    if(!state||!results||message.snapshot!==state.snapshot||typeof index!=="number"||!Number.isSafeInteger(index)||index<0||index>=results.items.length)return;
    const hit=results.items[index]!;
    try{
      const file=await existingSource(view.entry.project.info.sourcePath,{value:hit.relativePath,encoding:"utf-8"});
      const uri=this.api.Uri.file(file);
      const stat=await this.api.workspace.fs.stat(uri);if(stat.size>16*1024*1024)throw new ExplorerError("sourceChanged");
      const bytes=await this.api.workspace.fs.readFile(uri);
      if(bytes.byteLength>16*1024*1024||createHash("sha256").update(bytes).digest("hex")!==hit.sourceSnapshot||!this.valid(view)||view.state?.snapshot!==state.snapshot||view.referenceResults!==results)throw new ExplorerError("sourceChanged");
      const document=await this.api.workspace.openTextDocument(uri);
      if(document.isDirty||document.getText()!==new TextDecoder("utf-8",{fatal:true}).decode(bytes)||hit.line>=document.lineCount||hit.endColumn>document.lineAt(hit.line).text.length||!this.valid(view)||view.referenceResults!==results)throw new ExplorerError("sourceChanged");
      const range=new this.api.Range(hit.line,hit.column,hit.line,hit.endColumn);
      await this.api.window.showTextDocument(document,{viewColumn:this.api.ViewColumn.Beside,preview:false,selection:range});
    }catch{if(this.valid(view)&&view.referenceResults===results){view.referenceResults=undefined;await this.publish(view,"referenceStale",{snapshot:state.snapshot});}}
  }
  private async diagnostics(view:Panel,message:Record<string,unknown>){
    const state=view.state,offset=message.offset;
    if(!state||!view.diagnosticsEnabled||message.snapshot!==state.snapshot||typeof offset!=="number"||!Number.isSafeInteger(offset)||offset<0||offset>100000)return;
    view.diagnosticsAbort?.abort();const abort=new AbortController();view.diagnosticsAbort=abort;
    try{
      const result=await view.tree.request(view.entry.project,"metadata/spreadsheetDiagnostics",{objectId:view.id,snapshot:state.snapshot,offset,limit:64},abort.signal);
      if(!this.valid(view)||abort.signal.aborted||view.state?.snapshot!==state.snapshot)return;
      if(!isDiagnosticPage(result,state.snapshot,offset))throw new ExplorerError("protocolInvalid");
      await this.publish(view,"diagnostics",{snapshot:state.snapshot,result});
    }catch{if(this.valid(view)&&!abort.signal.aborted&&view.state?.snapshot===state.snapshot)await this.publish(view,"diagnosticError",{snapshot:state.snapshot});}
  }
  private async receive(view:Panel,message:unknown){
    if(!this.valid(view)||!isRecord(message))return;
    if(message.type==="diagnostics"){await this.diagnostics(view,message);return;}
    if(message.type==="cancelDiagnostics"){view.diagnosticsAbort?.abort();return;}
    if(message.type==="references"){await this.references(view,message);return;}
    if(message.type==="openReference"){await this.openReference(view,message);return;}
    if(message.type==="cancelReferences"){view.referenceAbort?.abort();view.referenceResults=undefined;return;}
    if(message.type==="pictures"){await this.pictures(view,message);return;}
    if(message.type==="chooseDrawingPicture"){await this.chooseDrawingPicture(view,message);return;}
    if(message.type==="pasteClipboard"){await this.clipboard(view,message);return;}
    if(view.busy)return;
    if(message.type==="cancelGeometry"||message.type==="cancelRegions"||message.type==="cancelDrawings"||message.type==="cancelReplaceText"||message.type==="cancelPaintFormat"||message.type==="cancelRenameLayout"||message.type==="cancelCopyRange"){view.structureReview=undefined;return;}
    if(!["ready","refresh","apply","applyFormat","insertCells","defineStyles","previewGeometry","applyGeometry","previewRegions","applyRegions","previewDrawings","applyDrawings","previewReplaceText","applyReplaceText","previewPaintFormat","applyPaintFormat","previewRenameLayout","applyRenameLayout","previewCopyRange","applyCopyRange","replayHistory"].includes(String(message.type)))return;
    if(message.type==="ready"){if(view.ready)return;view.ready=true;}
    if(!["applyGeometry","previewGeometry","applyRegions","previewRegions","applyDrawings","previewDrawings","applyReplaceText","previewReplaceText","applyPaintFormat","previewPaintFormat","applyRenameLayout","previewRenameLayout","applyCopyRange","previewCopyRange"].includes(String(message.type)))view.structureReview=undefined;
    view.busy=true;await this.publish(view,"busy");
    try{if(message.type==="apply")await this.apply(view,message);else if(message.type==="applyFormat")await this.applyFormat(view,message);else if(message.type==="insertCells")await this.insertCells(view,message);else if(message.type==="defineStyles")await this.defineStyles(view,message);else if(message.type==="previewGeometry")await this.previewGeometry(view,message);else if(message.type==="applyGeometry")await this.applyStructure(view,message,"spreadsheetGeometry");else if(message.type==="previewRegions")await this.previewRegions(view,message);else if(message.type==="applyRegions")await this.applyStructure(view,message,"spreadsheetRegions");else if(message.type==="previewDrawings")await this.previewDrawings(view,message);else if(message.type==="applyDrawings")await this.applyStructure(view,message,"spreadsheetDrawings");else if(message.type==="replayHistory")await this.replayHistory(view,message);else if(message.type==="previewCopyRange")await this.previewCopyRange(view,message);else if(message.type==="applyCopyRange")await this.applyStructure(view,message,"spreadsheetCopyRange");else if(message.type==="previewRenameLayout")await this.previewRenameLayout(view,message);else if(message.type==="applyRenameLayout")await this.applyStructure(view,message,"spreadsheetRenameLayout");else if(message.type==="previewPaintFormat")await this.previewPaintFormat(view,message);else if(message.type==="applyPaintFormat")await this.applyStructure(view,message,"spreadsheetPaintFormat");else if(message.type==="previewReplaceText")await this.previewReplaceText(view,message);else if(message.type==="applyReplaceText")await this.applyStructure(view,message,"spreadsheetReplaceText");else await this.refresh(view);}
    catch(problem){
      if(!this.valid(view))return;
      const e=problem instanceof ExplorerError?problem:undefined;
      const reason=e?.details?.reason;
      const notice=(message.type==="previewReplaceText"||message.type==="previewPaintFormat"||message.type==="previewRenameLayout")&&reason==="too_large"?"replaceTooLarge":reason==="spreadsheet_layout_too_large"||reason==="invalid_spreadsheet_xml"?"large":e?.domain==="template_dirty"?"dirty":e?.domain==="property_read_only"?"readOnly":e?.code==="sourceChanged"?"stale":message.type==="previewCopyRange"?"copyUnsupported":message.type==="previewRenameLayout"?"renameUnsupported":message.type==="previewPaintFormat"&&e?.domain==="object_unsupported"?"paintUnsupported":(message.type==="apply"||message.type==="applyFormat"||message.type==="insertCells"||message.type==="defineStyles"||message.type==="applyGeometry"||message.type==="applyRegions"||message.type==="applyDrawings"||message.type==="applyReplaceText"||message.type==="applyPaintFormat"||message.type==="replayHistory"||message.type==="applyRenameLayout"||message.type==="applyCopyRange")?"writeFailed":"failed";
      await this.publish(view,"error",{notice});
    }finally{view.busy=false;await this.publish(view,"idle");}
  }
}
