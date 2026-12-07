import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import { realpath, lstat } from "node:fs/promises";
import { relativeFile } from "../reveal.js";
import { formVersionUris } from "./scm-versions.js";
import { SCM_EMPTY } from "../scm-actions.js";
import { isRecord } from "../protocol.js";
import { runtimeJson } from "../runtime-tools.js";
import { formStrings } from "./strings.js";
import type { ScmFileEntry, ScmFileActionsContext } from "../scm-file-actions.js";

export async function openFormDiff(entry: ScmFileEntry, ctx: ScmFileActionsContext, executable: string, extension: vscode.Uri): Promise<boolean> {
  const {uri} = entry.change;
  if (!vscode.workspace.isTrusted || entry.group === "merge" || !/\/Ext\/Form\.xml$/i.test(uri.path)) return false;
  const {before, after} = formVersionUris(entry, ctx.api);
  const locale = vscode.env.language, ru = locale.startsWith("ru");
  const openXml = async () => {
    const empty = async () => ctx.repository.scmProvider === "eska"
      ? ctx.api.toGitUri(uri, SCM_EMPTY)
      : (await vscode.workspace.openTextDocument({language:"xml", content:""})).uri;
    await vscode.commands.executeCommand("vscode.diff", before ?? await empty(), after ?? await empty(), entry.label);
  };
  const maxXmlBytes = 16 * 1024 * 1024;
  async function read(side?: vscode.Uri) {
    if (!side) return null;
    if (side.scheme === "file") {
      const info = await lstat(side.fsPath);
      if (!info.isFile() || info.size > maxXmlBytes
        || !relativeFile(await realpath(ctx.repository.rootUri.fsPath), await realpath(side.fsPath))) throw new Error();
    }
    const bytes = await vscode.workspace.fs.readFile(side);
    if (bytes.length > maxXmlBytes) throw new Error();
    return bytes;
  }
  async function project(bytes: Uint8Array | null) {
    if (!bytes) return null;
    const xml = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    const model = await runtimeJson(executable, ["__form-snapshot"], {timeout:30000,input:xml});
    if (!isRecord(model) || !isRecord(model.root)) throw new Error();
    return model;
  }
  let models;
  let identical = false;
  try {
    const [oldBytes,newBytes] = await Promise.all([read(before),read(after)]);
    identical = !!oldBytes && !!newBytes && Buffer.compare(oldBytes,newBytes) === 0;
    const oldModel = project(oldBytes);
    models = await Promise.all([oldModel, identical ? oldModel : project(newBytes)]);
  }
  catch {
    ctx.validate();
    void vscode.window.showWarningMessage(ru ? "Визуальная модель недоступна. Открывается XML." : "Visual model unavailable. Opening XML.");
    await openXml();
    return true;
  }
  ctx.validate();
  const out = vscode.Uri.joinPath(extension,"out"), pictures = vscode.Uri.joinPath(extension,"resources","forms","jet");
  const panel = vscode.window.createWebviewPanel("eska.scmFormDiff",entry.label,vscode.ViewColumn.Active,
    {enableScripts:true,localResourceRoots:[out,pictures]});
  const web = panel.webview, nonce = randomBytes(16).toString("hex");
  const asset = (file:string) => web.asWebviewUri(vscode.Uri.joinPath(out,file));
  web.onDidReceiveMessage(async message => {
    if (message?.type === "xml") await openXml();
    if (message?.type === "ready") await web.postMessage({type:"scmFormDiff",before:models[0],after:models[1],identical,
      incomplete:JSON.stringify(models[0]?.unmapped ?? null) !== JSON.stringify(models[1]?.unmapped ?? null),locale,culture:locale,os:process.platform,strings:formStrings(locale)});
  });
  web.html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' ${web.cspSource} 'wasm-unsafe-eval'; style-src ${web.cspSource} 'unsafe-inline'; font-src ${web.cspSource}; img-src ${web.cspSource} data:; connect-src ${web.cspSource}"><link rel="stylesheet" href="${asset("form-preview.css")}"></head><body data-mode="scm"><div id="root"></div><script id="form-preview-script" nonce="${nonce}" data-picture-root="${web.asWebviewUri(pictures)}/" src="${asset("form-preview.js")}"></script></body></html>`;
  return true;
}
