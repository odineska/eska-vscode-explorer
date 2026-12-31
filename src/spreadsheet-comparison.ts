import * as vscode from "vscode";
import { createHash,randomBytes } from "node:crypto";
import { lstat,open,realpath } from "node:fs/promises";
import { relativeFile } from "./reveal.js";
import { runtimeJson } from "./runtime-tools.js";
import { formBeforeSource,formVersionUris } from "./form-preview/scm-versions.js";
import { isSpreadsheetComparisonView,decodeComparisonXml } from "./spreadsheet-comparison-model.js";
import type { ScmFileActionsContext,ScmFileEntry } from "./scm-file-actions.js";

const LIMIT=8*1024*1024;
class StaleSpreadsheetSnapshot extends Error {}
const panels=new Map<string,vscode.WebviewPanel>();
async function readWorking(uri:vscode.Uri,root:vscode.Uri):Promise<Uint8Array>{
  const info=await lstat(uri.fsPath),resolved=await realpath(uri.fsPath);
  if(!info.isFile()||info.size>LIMIT||!relativeFile(await realpath(root.fsPath),resolved))throw new Error("unsupported template source");
  const file=await open(resolved,"r");
  try {const initial=await file.stat();if(!initial.isFile()||initial.size>LIMIT)throw new Error("unsupported template size");
    const buffer=Buffer.allocUnsafe(initial.size+1);let length=0;
    while(length<buffer.length){const {bytesRead}=await file.read(buffer,length,buffer.length-length,length);if(bytesRead===0)break;length+=bytesRead;}
    if(length!==initial.size||length>LIMIT||await realpath(uri.fsPath)!==resolved)throw new StaleSpreadsheetSnapshot();
    return buffer.subarray(0,length);
  }finally{await file.close();}
}

/** SCM compares captured snapshots, never the current project's live metadata. */
export async function openSpreadsheetComparison(entry:ScmFileEntry,ctx:ScmFileActionsContext,executable:string,extension:vscode.Uri):Promise<boolean>{
  if(!vscode.workspace.isTrusted||entry.group==="merge"||!/\/Ext\/Template\.xml$/i.test(entry.change.uri.path))return false;
  const repository=ctx.source??ctx.repository,{before,after}=formVersionUris(entry,ctx.api),sources=[formBeforeSource(entry),entry.change.uri] as const;
  const sides=[before,after] as const,initialHead=repository.state.HEAD?.commit,head=initialHead??entry.change.indexEntry?.head;
  const refs=entry.group==="index"?["head","index"] as const:["index","working"] as const;
  async function read(i:0|1):Promise<string|null>{const side=sides[i];if(!side)return null;let data:Uint8Array|null;
    if(refs[i]==="working")data=await readWorking(side,repository.rootUri);
    else {const revision=refs[i]==="head"?head:"index";if(!revision||refs[i]==="head"&&!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision))throw new StaleSpreadsheetSnapshot();
      data=repository.readComparisonBlob?await repository.readComparisonBlob(sources[i],revision):await vscode.workspace.fs.readFile(refs[i]==="head"?ctx.api.toGitUri(sources[i],revision):side);}
    if(!data||data.length>LIMIT)throw new Error("unsupported revision");return decodeComparisonXml(data);
  }
  let pair:readonly [string|null,string|null];let response:unknown;
  const ru=vscode.env.language.startsWith("ru");
  try{[pair,response]=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:ru?"ESKA: Сравнение макетов":"ESKA: Comparing templates"},async()=>{
    const pair=await Promise.all([read(0),read(1)] as const);
    const value=await runtimeJson(executable,["__spreadsheet-compare"],{timeout:30000,input:{before:pair[0],after:pair[1],includeLayouts:true}});
    // Older cores and non-spreadsheet Template.xml may share the same name.
    if(!isSpreadsheetComparisonView(value))return [pair,undefined] as const;
    const again=await Promise.all(([0,1] as const).map(i=>refs[i]==="head"?pair[i]:read(i)));
    if(pair[0]!==again[0]||pair[1]!==again[1]||initialHead!==repository.state.HEAD?.commit)throw new StaleSpreadsheetSnapshot();
    return [pair,value] as const;
  });}catch(error){ctx.validate();if(error instanceof StaleSpreadsheetSnapshot)throw new Error(ctx.text("scmChanged"));return false;}
  ctx.validate();if(!isSpreadsheetComparisonView(response))return false;
  const hash=createHash("sha256").update(JSON.stringify([entry.change.uri.toString(),entry.group]));
  // Frame each revision without serializing a second copy of the captured XML.
  for(const snapshot of pair){hash.update(snapshot===null?"N:":`S${snapshot.length}:`);if(snapshot!==null)hash.update(snapshot);}
  const identity=hash.digest("hex");
  const prior=panels.get(identity);if(prior){prior.reveal(undefined,false);return true;}
  const assets=vscode.Uri.joinPath(extension,"out"),panel=vscode.window.createWebviewPanel("eska.spreadsheetComparison",entry.label,vscode.ViewColumn.Active,{enableScripts:true,localResourceRoots:[assets],retainContextWhenHidden:true});
  const names=entry.group==="index"?["HEAD",ru?"Индекс":"Index"]:[ru?"Индекс":"Index",ru?"Рабочая копия":"Working tree"];
  const receive=panel.webview.onDidReceiveMessage(message=>{if(message?.type==="ready"&&vscode.workspace.isTrusted)void panel.webview.postMessage({type:"spreadsheetComparison",names,view:response});});
  panels.set(identity,panel);panel.onDidDispose(()=>{receive.dispose();if(panels.get(identity)===panel)panels.delete(identity);});
  const nonce=randomBytes(18).toString("base64"),asset=(name:string)=>panel.webview.asWebviewUri(vscode.Uri.joinPath(assets,name));
  panel.webview.html=`<!DOCTYPE html><html lang="${ru?"ru-RU":"en-US"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${panel.webview.cspSource} 'unsafe-inline'"><link rel="stylesheet" href="${asset("spreadsheet-layout.css")}"></head><body data-mode="comparison"><main id="root"></main><script nonce="${nonce}" src="${asset("spreadsheet-layout.js")}"></script></body></html>`;
  return true;
}
