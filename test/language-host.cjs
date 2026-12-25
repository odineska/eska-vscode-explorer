const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");

/** Repeated native provider queries tolerate only startup; each observed result still has a bounded deadline. */
async function until(action, label) {
  const deadline = Date.now() + 30000;
  let lastError;
  while (Date.now() < deadline) {
    let timer;
    try {
      const value = await Promise.race([action(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("provider deadline")), Math.max(1, deadline - Date.now()));
      })]);
      if (value) return value;
    } catch (error) { lastError = error; /* A starting LSP can return ContentModified; a hung provider still consumes the same deadline. */ }
    finally { clearTimeout(timer); }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error((typeof label === "function" ? label() : label) + (lastError ? `\n${lastError.stack ?? lastError}` : ""));
}

/** Check owned PIDs without sending termination to any process. */
function exited(pid) {
  try { process.kill(pid, 0); return false; }
  catch (error) { if (error.code === "ESRCH") return true; throw error; }
}

/** Keep bounded evidence from the installed client; do not relax the native provider assertion. */
function traceDocumentSymbols(language) {
  const events = [], create = language.readingMiddleware;
  const snapshot = () => ({
    model: language.modelRevision, epoch: language.session?.documents?.epoch,
    configurationPending: language.configurationPending, revision: language.revision,
  });
  const summarize = value => value === undefined ? "undefined" : value === null ? "null"
    : Array.isArray(value) ? value.map(item => item?.name ?? item?.kind ?? typeof item).slice(0, 8) : typeof value;
  const add = (phase, details = {}) => {
    if (events.length >= 64) events.shift();
    events.push({ phase, ...snapshot(), ...details });
  };
  language.readingMiddleware = function (...args) {
    const middleware = create.apply(this, args);
    const originalProvide = middleware.provideDocumentSymbols, originalSend = middleware.sendRequest;
    middleware.provideDocumentSymbols = async (doc, token, next) => {
      add("provider:start", { file: path.basename(doc.uri.fsPath), version: doc.version, cancelled: token.isCancellationRequested });
      try {
        const result = await originalProvide(doc, token, async (...values) => {
          add("provider:next");
          const value = await next(...values);
          add("provider:next-result", { value: summarize(value) });
          return value;
        });
        add("provider:end", { value: summarize(result), cancelled: token.isCancellationRequested });
        return result;
      } catch (error) { add("provider:error", { error: String(error) }); throw error; }
    };
    middleware.sendRequest = async (type, params, token, next) => {
      const method = typeof type === "string" ? type : type.method;
      if (method !== "textDocument/documentSymbol") return originalSend(type, params, token, next);
      add("request:start", { cancelled: token?.isCancellationRequested });
      try {
        const result = await originalSend(type, params, token, async (...values) => {
          add("request:upstream");
          const value = await next(...values);
          add("request:upstream-result", { value: summarize(value) });
          return value;
        });
        add("request:end", { value: summarize(result) });
        return result;
      } catch (error) { add("request:error", { error: String(error), code: error?.code }); throw error; }
    };
    return middleware;
  };
  const bounded = async action => {
    let timer;
    try {
      const value = await Promise.race([action(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("diagnostic deadline")), 3000); })]);
      return { value: summarize(value) };
    } catch (error) { return { error: String(error) }; }
    finally { clearTimeout(timer); }
  };
  return {
    restore: () => { language.readingMiddleware = create; },
    async failure(document, session) {
      const prior = events.slice();
      const provider = session.client.getFeature("textDocument/documentSymbol")?.getProvider(document);
      const direct = await bounded(() => session.client.sendRequest("textDocument/documentSymbol", { textDocument: { uri: document.uri.toString() } }));
      const token = new vscode.CancellationTokenSource();
      const registered = provider ? await bounded(() => provider.provider.provideDocumentSymbols(document, token.token)) : { error: "provider-not-registered" };
      token.cancel(); token.dispose();
      return { prior, direct, registered, final: events.slice(-16), state: snapshot() };
    },
  };
}

/** The only language provider in this profile is the installed/development Explorer and its real upstream server. */
exports.run = async function () {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  assert.equal(process.env.ESKA_TEST_LANGUAGE, "1");
  assert.ok(fixture.languageSource, "prepare the complete source before launching the editor");
  const { file, text } = fixture.languageSource;
  const extension = vscode.extensions.all.find(value => value.packageJSON.name === "eska-explorer");
  const explorer = await extension.activate();
  const symbolTrace = traceDocumentSymbols(explorer.language);
  await until(() => explorer.connection.state.kind === "ready", () => `metadata ready: ${JSON.stringify({
    connection: explorer.connection.state, project: explorer.tooling.states.project,
    selecting: explorer.selecting, attempted: explorer.attempted, aborted: explorer.connecting?.signal.aborted,
  })}`);
  assert.equal(explorer.language.session, undefined, "tree-only activation does not start an index");
  await assert.rejects(fs.access(path.join(fixture.root, "bsl-analyzer.toml")));
  await vscode.commands.executeCommand("workbench.action.closeSidebar");
  await until(() => !explorer.view.visible, "tree is hidden");
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  assert.equal(document.languageId, "bsl", "Explorer registers BSL without another extension");
  const editor = await vscode.window.showTextDocument(document);
  await until(() => explorer.tooling.states.analyzer.phase === "ready", "own language client ready");
  assert.equal(explorer.view.visible, false, "language startup is independent of tree visibility");
  const session = explorer.language.session, pid = session.owner.child.pid;
  const capabilities = session.client.initializeResult.capabilities;
  assert.equal(session.client.initializeResult.serverInfo.name, "bsl-analyzer");
  assert.equal(session.client.initializeResult.serverInfo.version, explorer.tooling.states.analyzer.info.version);
  const generated = await fs.readFile(path.join(fixture.root, "bsl-analyzer.toml"), "utf8");
  assert.ok(generated.startsWith("# eska-generated "));
  assert.ok(session.lease);
  const position = new vscode.Position(5, 15), uri = document.uri;
  const selector = session.client.protocol2CodeConverter.asDocumentSelector(session.client.clientOptions.documentSelector);
  assert.ok(vscode.languages.match(selector, document) > 0);
  // A sibling with the same root prefix is not an analysis source.
  const sourceSibling = fixture.source + "-sibling";
  await fs.mkdir(sourceSibling);
  const outsideBsl = path.join(sourceSibling, "Example.bsl");
  await fs.writeFile(outsideBsl, "// not part of this source");
  const outside = await vscode.workspace.openTextDocument(vscode.Uri.file(outsideBsl));
  assert.equal(outside.languageId, "bsl");
  assert.equal(vscode.languages.match(selector, outside), 0);
  const inside = path.join(fixture.source, "Example.BSL");
  await fs.writeFile(inside, "// registered source");
  const upper = await vscode.languages.setTextDocumentLanguage(
    await vscode.workspace.openTextDocument(vscode.Uri.file(inside)), "bsl",
  );
  assert.ok(vscode.languages.match(selector, upper) > 0, "uppercase BSL extension still matches");
  const hover = await until(async () => {
    const values = await vscode.commands.executeCommand("vscode.executeHoverProvider", uri, position);
    return values?.some(value => value.contents.some(content => (typeof content === "string" ? content : content.value).includes("Проверка"))) && values;
  }, "hover identifies the local function");
  const definitions = await until(async () => {
    const values = await vscode.commands.executeCommand("vscode.executeDefinitionProvider", uri, position);
    return values?.some(value => (value.uri ?? value.targetUri).fsPath === file && (value.range ?? value.targetSelectionRange).start.line === 1) && values;
  }, "definition points at the expected declaration");
  let observedSymbols;
  let symbols;
  try {
    symbols = await until(async () => {
      const values = observedSymbols = await vscode.commands.executeCommand("vscode.executeDocumentSymbolProvider", uri);
      return values?.some(value => value.name === "Проверка") && values;
    }, () => `document symbols: ${JSON.stringify({ observedSymbols, capability: capabilities.documentSymbolProvider })}`);
  } catch (error) {
    const trace = await symbolTrace.failure(document, session);
    throw new Error(`${error.message}
Symbol trace: ${JSON.stringify(trace)}`, { cause: error });
  } finally { symbolTrace.restore(); }
  const completion = await until(async () => {
    const value = await vscode.commands.executeCommand("vscode.executeCompletionItemProvider", uri, position);
    return value?.items?.some(item => (typeof item.label === "string" ? item.label : item.label.label) === "Проверка") && value;
  }, "completion includes the local function");
  const semantic = await until(async () => {
    const value = await vscode.commands.executeCommand("vscode.provideDocumentSemanticTokens", uri);
    return value?.data?.length > 0 && value;
  }, "semantic tokens from the actual server");
  assert.equal(document.getText(document.getWordRangeAtPosition(position)), "Проверка");
  assert.equal(vscode.window.activeTextEditor.document.uri.toString(), uri.toString(), "editable fixture stays in the source editor");
  // Await the renderer acknowledgement; assigning editor.selection only queues an RPC.
  await vscode.window.showTextDocument(document, { selection: new vscode.Range(5, 0, 5, 0), preview: false });
  await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
  await until(() => vscode.window.activeTextEditor?.document === document
    && vscode.window.activeTextEditor.selection.active.isEqual(new vscode.Position(5, 0)), "comment editor selection");
  await vscode.commands.executeCommand("editor.action.commentLine");
  await until(() => /^\s*\/\/\s*Результат/.test(document.lineAt(5).text), () => `comment command did not update BSL: ${JSON.stringify({
    active: vscode.window.activeTextEditor?.document.uri.toString(), selection: vscode.window.activeTextEditor?.selection,
    tab: vscode.window.tabGroups.activeTabGroup.activeTab?.label,
  })}\n${document.getText()}`);
  assert.match(document.lineAt(5).text, /^\s*\/\/\s*Результат/);
  await vscode.commands.executeCommand("undo");
  await until(() => document.getText() === text, "native undo restores the original BSL text");
  assert.equal(document.getText(), text);
  const end = document.positionAt(document.getText().length), syntaxLine = text.split("\n").length - 1;
  const parseErrors = () => vscode.languages.getDiagnostics(uri).filter(value => {
    const code = typeof value.code === "object" ? value.code.value : value.code;
    return code === "ParseError" && value.range.start.line >= syntaxLine;
  });
  assert.equal(await editor.edit(edit => edit.insert(end, "Функция Сломано(\n")), true);
  assert.equal(document.isDirty, true);
  await until(() => parseErrors().length > 0, "unsaved syntax error reaches VS Code");
  const broken = parseErrors().length;
  assert.equal(await editor.edit(edit => edit.replace(new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)), text)), true);
  await until(() => parseErrors().length === 0, "repaired buffer clears syntax errors");
  assert.equal(await fs.readFile(file, "utf8"), text, "unsaved language probes do not change disk bytes");
  await explorer.language.stop();
  assert.equal(exited(pid), true);
  assert.equal(explorer.connection.state.kind, "ready", "language shutdown leaves metadata running");
  assert.ok((await explorer.getChildren()).some(entry => entry.node));
  await until(() => vscode.languages.getDiagnostics(uri).filter(value => value.source === "bsl-analyzer").length === 0, "owned diagnostics cleared on stop");
  await vscode.commands.executeCommand("eska.explorer.restartLanguage");
  await until(() => explorer.tooling.states.analyzer.phase === "ready", "manual restart");
  const nextPid = explorer.language.session.owner.child.pid;
  assert.notEqual(nextPid, pid);
  await explorer.language.stop();
  assert.equal(exited(nextPid), true);
  // Leave both owned peers alive so the runner checks real extension deactivation, not only explicit stop.
  await vscode.commands.executeCommand("eska.explorer.restartLanguage");
  await until(() => explorer.tooling.states.analyzer.phase === "ready", "live client before host shutdown");
  const shutdownPid = explorer.language.session.owner.child.pid, metadataPid = explorer.connection.child.pid;
  assert.equal(exited(shutdownPid), false);
  assert.equal(exited(metadataPid), false);
  await fs.writeFile(path.join(fixture.root, "host-result.json"), JSON.stringify({ passed: true, suite: "own-language",
    vscode: vscode.version, node: process.versions.node, capabilities,
    hover: hover.length, definitions: definitions.length, symbols: symbols.length, completions: completion.items.length,
    semantic_integers: semantic.data.length, broken_syntax_errors: broken, repaired_syntax_errors: parseErrors().length,
    disk_unchanged: true, live_on_host_shutdown: true, shutdownPids: [pid, nextPid, shutdownPid, metadataPid] }));
};
