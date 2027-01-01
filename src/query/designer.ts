import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import { ExplorerError, isRecord } from "../protocol.js";
import { message, type MessageKey } from "../messages.js";
import type { CatalogPage, CatalogField, CatalogParameter, ConstructorSource, ConstructorAction, ConstructorModel, TextLocation, TextTarget, TextDiff, CommentPage, ParameterPage, ConstructorSelection } from "./constructors.js";
import type { ByteRange } from "./protocol.js";
import type { NativeQueryConstructor } from "./native-constructor.js";
import { QUERY_SCHEME, type QueryTabs } from "./tabs.js";
import { movePreviewToNewWindow } from "../form-preview/window.js";
import { constructorScopeLabel } from "./scope-label.js";
import { mergeCatalogPage } from "./catalog-pages.js";

interface Companion { panel: vscode.WebviewPanel; ready: boolean; moved: boolean; sentRevision?: string; sentStatement?: number; sentLocation?: number; sentPaused?: boolean }

interface View {
  companion?: Companion;
  uri: vscode.Uri; formatting?: AbortController;
  panel: vscode.WebviewPanel; binding: NativeQueryConstructor; busy: boolean; ending: boolean; failedApply: boolean;
  metadataRevision?: number; metadataValues?: unknown[];
  incremental?: boolean;
  sent?: { model: Readonly<ConstructorModel>; metadataRevision: number; delivered: boolean };
  statement: number; catalog?: CatalogPage; search?: string; browsed: Map<string, CatalogPage>;
  joined?: { table: string; qualifier: string; page: CatalogPage };
  catalogKey?: string; fieldsKey?: string; fields?: (ConstructorSource & { fields: CatalogField[]; signature?: CatalogParameter[]; found: boolean; loaded: boolean })[]; metadataFailed?: boolean;
  locationSerial:number; location?:TextLocation & {serial:number;revision:string;navigate:boolean};
  comments?:CommentPage;commentsOffset?:number;commentSelection?:ConstructorSelection|null;commentsRevision?:string;diff?:TextDiff;diffRevision?:string;
  parameterView?: { page:ParameterPage; offset:number; name?:string; revision:string };
  preview?: { action:ConstructorAction;model:ConstructorModel;baseRevision:string };
  resultKey?: string; resultFields?: CatalogField[];
}

/** The visual adapter renders ESKA's model and sends intentions; it contains no query parser or generator. */
export class QueryDesigner implements vscode.Disposable {
  private readonly views = new Map<string, View>();
  private readonly openings = new Map<string, Promise<void>>();
  private disposed = false;
  private readonly changes: vscode.Disposable;

  constructor(private readonly context: vscode.ExtensionContext, private readonly tabs: QueryTabs, private readonly log: (text: string) => void,
    private readonly formatter: (uri:vscode.Uri,signal:AbortSignal)=>Promise<string|undefined>) {
    this.changes = tabs.onDidChangeLanguage(uri => {
      for (const [key, view] of this.views) if (!view.ending && (!uri || uri.toString() === key)) {
        void this.publish(view).catch(error => this.log(`constructor_state ${String(error)}`));
      }
    });
  }

  /** One visual panel owns one private draft; repeated commands only reveal its existing panel. */
  async show(uri = vscode.window.activeTextEditor?.document.uri): Promise<void> {
    if (!uri || uri.scheme !== QUERY_SCHEME || !uri.path.endsWith(".sdbl") || this.disposed) return;
    const existing = this.views.get(uri.toString()); if (existing) { existing.panel.reveal(); return; }
    const key = uri.toString(), opening = this.openings.get(key); if (opening) return opening;
    const pending = this.open(uri); this.openings.set(key, pending);
    try { await pending; } finally { if (this.openings.get(key) === pending) this.openings.delete(key); }
  }

  /** Concurrent toolbar commands share the same source allocation before any tab is replaced. */
  private async open(uri: vscode.Uri): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri), binding = await this.tabs.beginConstructor(document);
    if (this.disposed) { await binding.abandon(); return; }
    const roots = [vscode.Uri.joinPath(this.context.extensionUri, "resources", "shared"), vscode.Uri.joinPath(this.context.extensionUri, "out")];
    const panel = vscode.window.createWebviewPanel("eska.queryConstructor", this.text("constructorTitle"), vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: roots });
    const view: View = { uri, panel, binding, busy: false, ending: false, failedApply: false, statement: 0, locationSerial:0, browsed: new Map() }; this.views.set(uri.toString(), view);
    binding.onReveal(() => { if (!view.ending && !this.disposed && !panel.active) panel.reveal(); });
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage(value => { void this.receive(view, value).catch(error => {if(!view.ending)return this.failure(view,error);}); });
    panel.onDidDispose(() => {
      this.views.delete(uri.toString());
      const ending=view.ending;view.ending=true;view.formatting?.abort();
      const companion=view.companion;delete view.companion;companion?.panel.dispose();
      if (!ending) void binding.cancel().catch(error => this.log(`constructor_close ${String(error)}`));
    });
  }

  /** Messages can select only the binding already captured by this panel, never a source/session path. */
  private async receive(view: View, value: unknown): Promise<void> {
    if (this.disposed || view.ending || !isRecord(value)) return;
    if(value.type==="detachPreview"){if(!view.busy&&!view.preview&&!view.diff)await this.detach(view);return;}
    if(value.type==="dockPreview"){view.companion?.panel.dispose();return;}
    if(value.type==="previewSelection"){
      const companion=view.companion,model=view.binding.core.model;
      if(!companion||value.revision!==model.revision||view.busy)return;
      let range:ByteRange|undefined;
      if(isRecord(value.selection)){
        const {statement,clause,item}=value.selection;
        if(typeof statement!=="number"||typeof clause!=="number"||typeof item!=="number"||statement!==view.statement)return;
        range=model.statements[statement]?.clauses[clause]?.items[item]?.range;
        if(!range)return;
      }else if(value.selection!==null)return;
      await companion.panel.webview.postMessage({type:"previewHighlight",revision:model.revision,range:range??null});return;
    }
    if (value.type === "ready") {
      // A reloaded webview has no previous snapshot, even during an outstanding action.
      view.incremental = value.incremental === true;
      delete view.sent;
      if(view.companion?.moved)await view.panel.webview.postMessage({type:"companionState",detached:true});
      if (!view.busy && (view.preview || view.diff || !view.binding.current || view.failedApply)) return this.publish(view);
    }
    if (view.busy) return;
    if (value.type === "cancel") {
      view.ending = true; try { await view.binding.cancel(); } finally { view.panel.dispose(); } return;
    }
    if(['cancelPreview','cancelDiff','closeComments','closeParameters'].includes(String(value.type))){if(value.type==='cancelPreview')delete view.preview;else if(value.type==='cancelDiff')delete view.diff;else if(value.type==='closeParameters')delete view.parameterView;else delete view.comments;await this.publish(view);return;}
    if (!view.binding.current || view.failedApply) throw new ExplorerError("sourceChanged");
    const revision=view.binding.core.model.revision;
    if(['action','preview','apply','locate','textDiff','comments','queryParameters','joinFields','format'].includes(String(value.type))&&value.revision!==revision)throw new ExplorerError('obsolete');
    if((view.preview||view.diff)&&!['applyPreview','cancelPreview','cancelDiff','cancel'].includes(String(value.type)))return;
    view.busy = true;
    try {
      if (value.type !== "ready") {
        if (view.incremental && view.sent?.delivered) await view.panel.webview.postMessage({ type: "busy" });
        else await this.publish(view);
      }
      if(value.type==="format"){
        if(!view.binding.source.constructorFormatting||!view.binding.core.model.writable)return;
        const controller=new AbortController();view.formatting=controller;
        try{
          const model=view.binding.core.model,formatter=await this.formatter(view.uri,controller.signal);
          if(!formatter||controller.signal.aborted)return;
          const text=await view.binding.source.formatConstructor(model,formatter,controller.signal);
          if(controller.signal.aborted)return;
          if(!view.binding.current||view.binding.core.model.revision!==revision)throw new ExplorerError("obsolete");
          if(text===model.text){void vscode.window.showInformationMessage(this.text("constructorFormatUnchanged"));return;}
          const action:ConstructorAction={kind:"setText",text,editorNormalized:true};
          view.preview={action,model:await view.binding.core.preview(action,revision),baseRevision:revision};
        }finally{delete view.formatting;}
      }else if(value.type==='locate'&&isRecord(value.target)){
        const location=await view.binding.core.locate(value.target as unknown as TextTarget);view.location={...location,revision,serial:++view.locationSerial,navigate:value.navigate!==false};
        if(view.location.navigate){view.statement=location.statement;await this.refreshFields(view);}
      }else if(value.type==='textDiff'){view.diff=await view.binding.core.diff();view.diffRevision=revision;
      }else if(value.type==='comments'){
        const offset=typeof value.offset==='number'?value.offset:0,selection=isRecord(value.selection)?value.selection as unknown as ConstructorSelection:null;
        view.comments=await view.binding.core.comments(offset,128,selection);view.commentsOffset=offset;view.commentSelection=selection;view.commentsRevision=revision;
      }else if(value.type==='queryParameters'){
        const offset=typeof value.offset==='number'?value.offset:0,name=typeof value.name==='string'?value.name:undefined;
        const page=await view.binding.core.parameters(offset,128,name);
        view.parameterView={page,offset,revision,...(name===undefined?{}:{name})};
      }else if(value.type==='preview' &&isRecord(value.action)){
        const action=value.action as unknown as ConstructorAction,baseRevision=view.binding.core.model.revision;
        const model=await view.binding.core.preview(action,revision);view.preview={action,model,baseRevision};
      }else if(value.type==='applyPreview'&&view.preview){
        const preview=view.preview;if(preview.baseRevision!==view.binding.core.model.revision)throw new ExplorerError('obsolete');
        await view.binding.core.action(preview.action,preview.baseRevision);delete view.preview;this.followStructuralFocus(view,preview.action);await this.refreshFields(view);
      }else if (value.type === "ready") {
        if (view.binding.core.limits.visual) {
          try { await this.refreshFields(view, true); }
          catch { view.metadataFailed = true; }
        }
      } else if (value.type === "select" && Number.isSafeInteger(value.statement) && typeof value.statement === "number"
        && value.statement >= 0 && value.statement < view.binding.core.model.statements.length) {
        view.statement = value.statement; await this.refreshFields(view);
      } else if (value.type === "fields" && view.binding.core.limits.visual) {
        const source = view.fields?.find(source => source.table === value.table && source.alias === value.alias && (value.item === undefined || source.item === value.item && source.clause === value.clause));
        if (source && !source.loaded) {
          const data = await this.sourceCatalog(view, source);
          source.fields = data.fields; source.signature = data.parameters ?? []; source.found = data.found; source.loaded = true;
        }
      } else if (value.type === "joinFields" && view.binding.core.limits.visual
        && typeof value.table === "string" && value.table.length > 0 && typeof value.qualifier === "string" && value.qualifier.length > 0) {
        // A prospective right-hand source is not yet a constructor binding. Rust qualifies its actual field names.
        delete view.joined;
        const page = await view.binding.core.catalog({ ...this.virtualCatalog(view), table: value.table, qualifier: value.qualifier });
        view.joined = { table: value.table, qualifier: value.qualifier, page };
        delete view.metadataFailed;
      } else if (value.type === "catalog" && view.binding.core.limits.visual) {
        const query = { ...this.virtualCatalog(view), ...(typeof value.search === "string" ? { search: value.search } : {}),
          ...(typeof value.table === "string" ? { table: value.table } : {}),
          ...(typeof value.offset === "number" && Number.isSafeInteger(value.offset) && value.offset >= 0 ? { offset: value.offset } : {}) };
        const page = await view.binding.core.catalog(query); delete view.metadataFailed;
        if (query.table !== undefined) {
          view.browsed.set(query.table, page);
          if (view.browsed.size > 64) view.browsed.delete(view.browsed.keys().next().value!);
        } else {
          view.catalog = mergeCatalogPage(view.catalog, page, query.offset, view.search, query.search);
          if (query.search !== undefined) view.search = query.search; else delete view.search;
          await this.refreshFields(view);
        }
      } else if (value.type === "apply") {
        try { await view.binding.finish(revision); }
        catch (error) { view.failedApply = true; throw error; }
        view.ending = true; view.panel.dispose();
      } else if (value.type === "action" && isRecord(value.action)) {
        const action = value.action as unknown as ConstructorAction;
        try { await view.binding.core.action(action,revision); this.followStructuralFocus(view, action); await this.refreshFields(view); }
        catch (error) {
          if (!["remove", "removeUnion", "removeStatement", "removeTotals", "setDcs", "setInto", "editItems"].includes(action.kind) || !(error instanceof ExplorerError) || error.details?.reason !== "constructor_comments_require_decision") throw error;
          const decision = await this.commentDecision();
          if (decision && (action.kind === "remove" || action.kind === "removeUnion" || action.kind === "removeStatement" || action.kind === "removeTotals" || action.kind === "setDcs" || action.kind === "setInto" || action.kind === "editItems")) { await view.binding.core.action({ ...action, comments: decision },revision); this.followStructuralFocus(view, action); await this.refreshFields(view); }
        }
      }
    } finally { view.busy = false; if (!view.ending) await this.publish(view); }
  }

  /** ESKA remaps the active scope after adding/removing a branch; adapters do not infer survivors from shifted indices. */
  private followStructuralFocus(view: View, action: ConstructorAction): void {
    if ((["addUnion", "removeUnion", "addStatement", "removeStatement", "moveStatement", "editItems", "addSourceFields", "alignUnion", "copyStatement", "setText"].includes(action.kind)) && view.binding.core.model.focus !== undefined && view.binding.core.model.focus !== null) view.statement = view.binding.core.model.focus;
  }

  /** Bound field expressions come from ESKA; this view retains only the selected page's presentation data. */
  private async refreshFields(view: View, initial = false): Promise<void> {
    if (!view.binding.core.limits.visual) return;
    view.statement = Math.min(view.statement, Math.max(0, view.binding.core.model.statements.length - 1));
    const model = view.binding.core.model, statement = model.statements[view.statement];
    // An opaque statement can be inspected and navigated without cataloguing fields that its visual model cannot display.
    if(statement?.unavailable){
      delete view.catalog;delete view.catalogKey;view.browsed.clear();delete view.joined;
      delete view.fieldsKey;delete view.resultKey;view.fields=[];view.resultFields=[];delete view.metadataFailed;
      return;
    }

    if (initial || view.binding.core.limits.packages && view.catalogKey !== `${view.statement}:${model.revision}`) {
      view.catalog = await view.binding.core.catalog({ ...this.virtualCatalog(view), ...(view.search ? { search: view.search } : {}) });
      view.catalogKey = `${view.statement}:${model.revision}`; view.browsed.clear(); delete view.joined;
      delete view.metadataFailed;
    }
    const sources = statement?.sources ?? [], key = JSON.stringify([view.statement, sources, view.binding.core.limits.packages || sources.some(source => source.derived) ? model.revision : ""]);
    if (view.binding.core.limits.totals && statement?.scope !== undefined) {
      const resultKey = `${statement.scope}:${model.revision}`;
      if (view.resultKey !== resultKey) {
        try { const page = await view.binding.core.catalog({ scope: statement.scope }); view.resultFields = page.fields; view.resultKey = resultKey; }
        catch { view.resultFields = []; delete view.resultKey; view.metadataFailed = true; }
      }
    }
    if (view.fieldsKey === key) return;
    const fields: NonNullable<View["fields"]> = [];
    try {
      for (const source of sources) {
        const retained = !view.binding.core.limits.packages && !source.derived && view.fields?.find(value => value.table === source.table && value.alias === source.alias && JSON.stringify(value.parameters) === JSON.stringify(source.parameters) && value.loaded);
        if (retained) { fields.push({ ...retained, ...source }); continue; }
        if (fields.length >= 4) { fields.push({ ...source, fields: [], found: true, loaded: false }); continue; }
        const page = await this.sourceCatalog(view, source);
        fields.push({ ...source, fields: page.fields, signature: page.parameters ?? [], found: page.found, loaded: true });
      }
    } catch { view.fields = fields; view.metadataFailed = true; delete view.fieldsKey; return; }
    view.fields = fields; view.fieldsKey = key;
  }

  /** Bound selectors also resolve derived projections; physical fallback is limited to older negotiated backends. */
  private sourceCatalog(view: View, source: ConstructorSource): Promise<CatalogPage> {
    const query = this.virtualCatalog(view);
    if (view.binding.core.limits.nestedQueries) delete query.atStatement;
    return view.binding.core.catalog({ ...query, qualifier: source.alias, ...(view.binding.core.limits.nestedQueries && source.clause !== undefined && source.item !== undefined
      ? { source: { statement: view.statement, clause: source.clause, item: source.item } } : { table: source.table }) });
  }

  /** Older servers reject unknown request keys, including a new flag set to false. */
  private virtualCatalog(view: View): { virtualTables?: true; atStatement?: number; fieldSynonyms?: true } { return { ...(view.binding.core.limits.virtualTables ? { virtualTables: true as const } : {}), ...(view.binding.core.limits.packages ? { atStatement: view.statement } : {}), ...(view.binding.core.limits.fieldSynonyms ? { fieldSynonyms: true as const } : {}) }; }

  /** The core requests an explicit choice before deleting a commented node. */
  private async commentDecision(): Promise<"keep" | "discard" | undefined> {
    const keep = this.text("constructorKeepComments"), discard = this.text("constructorDiscardComments");
    const choice = await vscode.window.showQuickPick([keep, discard], { placeHolder: this.text("constructorCommentDecision"), ignoreFocusOut: true });
    return choice === keep ? "keep" : choice === discard ? "discard" : undefined;
  }

  /** Reuse only snapshots delivered to this panel. A missed or overlapping send forces a full model. */
  private async publish(view: View): Promise<void> {
    if(view.location&&view.location.revision!==view.binding.core.model.revision)delete view.location;
    if(view.comments&&view.commentsRevision!==view.binding.core.model.revision)delete view.comments;
    if(view.parameterView&&view.parameterView.revision!==view.binding.core.model.revision)delete view.parameterView;
    if(view.diff&&view.diffRevision!==view.binding.core.model.revision)delete view.diff;
    const metadataValues: unknown[] = [view.catalog, view.fields, view.resultFields, view.metadataFailed, view.joined,
      ...(view.fields ?? []).flatMap(source => [source.loaded, source.fields, source.found]),
      ...[...view.browsed].flatMap(([key, value]) => [key, value])];
    if (!view.metadataValues || metadataValues.length !== view.metadataValues.length || metadataValues.some((value, index) => value !== view.metadataValues![index])) {
      view.metadataRevision = (view.metadataRevision ?? 0) + 1; view.metadataValues = metadataValues;
    }
    const previous = view.incremental && view.sent?.delivered ? view.sent : undefined;
    const model = view.binding.core.model, metadataRevision = view.metadataRevision ?? 0;
    const sent: NonNullable<View["sent"]> = { model, metadataRevision, delivered: false };
    view.sent = sent;
    const delivered = await view.panel.webview.postMessage({
      type: previous ? "modelUpdate" : "model", revision: model.revision, metadataRevision,
      ...(!previous ? this.staticPresentation(view) : {}),
      ...(previous?.model !== model ? { model } : {}),
      ...(previous?.metadataRevision !== metadataRevision ? { metadata: {
        catalog: view.catalog, details: [...view.browsed], fields: view.fields ?? [],
        resultFields: view.resultFields ?? [], joined: view.joined, failed: view.metadataFailed === true,
      } } : {}),
      location: view.location ?? null,
      comments: view.comments ? { ...view.comments, offset: view.commentsOffset, selection: view.commentSelection } : null,
      ...(view.binding.core.limits.parameterNavigation?{parameterView:view.parameterView??null}:{}),
      diff: view.diff ?? null, preview: view.preview ? { text: view.preview.model.text, baseRevision: view.preview.baseRevision } : null,
      statement: view.statement, busy: view.busy, paused: !view.binding.current || view.failedApply,
      pausedText: this.text(view.failedApply ? "constructorReceiptFailed" : "constructorChanged"),
    });
    sent.delivered = delivered;
    await this.publishCompanion(view);
  }

  /** An auxiliary preview observes the existing draft; it owns no constructor or edit action. */
  private async detach(view:View):Promise<void>{
    if(view.companion)return;
    const roots=[vscode.Uri.joinPath(this.context.extensionUri,"resources","shared"),vscode.Uri.joinPath(this.context.extensionUri,"out")];
    const panel=vscode.window.createWebviewPanel("eska.queryPreviewCompanion",this.text("constructorPreviewWindow"),vscode.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:roots});
    const companion:Companion={panel,ready:false,moved:false};view.companion=companion;
    panel.webview.onDidReceiveMessage(value=>{
      if(view.companion!==companion||view.ending||!isRecord(value))return;
      if(value.type==="ready"){companion.ready=true;delete companion.sentRevision;void this.publishCompanion(view).catch(error=>this.log(String(error)));}
      else if(value.type==="dock")panel.dispose();
    });
    panel.onDidDispose(()=>{
      if(view.companion!==companion)return;
      delete view.companion;
      if(!view.ending&&companion.moved){void view.panel.webview.postMessage({type:"companionState",detached:false});view.panel.reveal();}
    });
    panel.webview.html=this.html(panel.webview,true);
    let moved=false;
    try{moved=await movePreviewToNewWindow(panel,true);}catch(error){this.log(String(error));}
    if(view.companion!==companion||view.ending)return;
    if(!moved){panel.dispose();view.panel.reveal();void vscode.window.showWarningMessage(this.text("constructorDetachFailed"));return;}
    companion.moved=true;
    await view.panel.webview.postMessage({type:"companionState",detached:true});
    await this.publishCompanion(view);
    view.panel.reveal();
  }

  private async publishCompanion(view:View):Promise<void>{
    const c=view.companion;if(!c?.ready)return;
    const model=view.binding.core.model,location=view.location;
    const paused=!view.binding.current||view.failedApply;
    const changed=c.sentRevision!==model.revision||c.sentStatement!==view.statement;
    const locationChanged=c.sentLocation!==location?.serial;
    if(!changed&&!locationChanged&&c.sentPaused===paused)return;
    const full=c.sentRevision!==model.revision;
    c.sentRevision=model.revision;c.sentStatement=view.statement;if(location)c.sentLocation=location.serial;else delete c.sentLocation;c.sentPaused=paused;
    const sent=await c.panel.webview.postMessage({type:"previewModel",revision:model.revision, ...(full?{text:model.text}:{}),statement:view.statement,scope:model.statements[view.statement]?.range??null,location:location?.utf16??null,paused,labels:{text:this.text("constructorText"),statement:constructorScopeLabel(model,view.statement,{statement:this.text("constructorStatement"),branch:this.text("constructorBranch"),nested:this.text("constructorNested")}),package:this.text("constructorPackages"),dock:this.text("constructorDockPreview"),paused:this.text("constructorChanged")}});
    if(!sent&&view.companion===c)delete c.sentRevision;
  }

  /** Availability explanations are presentation; all eligibility comes from the core DTO. */
  private staticPresentation(view: View) {
    const labels: Record<string, string> = {};
    for (const name of "apply cancel add edit remove up down text expression submit fields sources joins conditions group order statement notice empty inner left right full tablesFields database tables selectedFields fieldSearch resultSearch fieldsSelected addSelectedFields noMatchingFields search find more allFields noTables noFields metadataUnavailable metadataFailed alias aggregate noAggregate sum count minimum maximum average leftField rightField rightValue comparison ascending descending direction rawExpression visualEditor groupFields aggregateFields noRows comparisonLike comparisonIn comparisonInHierarchy limitedContext categoryCatalog categoryDocument categoryEnum categoryInformationRegister categoryAccumulationRegister categoryAccountingRegister categoryCalculationRegister categoryChartOfAccounts categoryChartOfCharacteristicTypes categoryChartOfCalculationTypes categoryExchangePlan categoryBusinessProcess categoryTask categoryDocumentJournal unions totals totalGroups overall autoTotals nested editNested backParent branch unionAll unionDistinct addUnion unionMismatch parameters noParameters hierarchy onlyHierarchy noHierarchy periods noPeriods periodBegin periodEnd second minute hour day week tenDays month quarter halfYear year parameterPeriod parameterBeginPeriod parameterEndPeriod parameterPeriodicity parameterComplementMethod parameterCondition parameterAccountCondition parameterExtraDimensions parameterCorrespondingAccountCondition parameterCorrespondingExtraDimensions parameterDebitAccountCondition parameterDebitExtraDimensions parameterCreditAccountCondition parameterCreditExtraDimensions parameterOrder parameterTop parameterMainDimensions parameterBaseDimensions parameterSlices leftTable rightTable joinKind ok query dismiss previous next indexes textTools editText diff showInText findInModel previousFragment nextFragment textLimit settings distinct allowed top autoOrder forUpdate lockSources lockAllHint openDefinition scopePath alignUnion previewChanges acceptChanges beforeChanges afterChanges editPredicate booleanAll booleanAny booleanNot between isNull conditionKind rangeBegin rangeEnd moveHaving moveWhere insertField fieldTarget fieldInsertMode fieldInsertAtCursor fieldReplaceExpression fieldMatches joinAliasForFields loadJoinFields sliceLastFilterHint copy selection selectAll comments workspace workspaceData workspacePackage workspacePackageSettings workspaceResult workspaceAggregate workspaceGraph workspaceList workspaceNoJoins workspaceBound workspaceAllMetadata workspaceOperator workspaceSourcesJoins workspaceAdditional workspaceSections workspaceApply workspaceDiagnostics workspaceIssues workspaceDrop workspaceNoIssues detachPreview dockPreview formatQuery queryParameters parameterClose parameterBack parameterPreviousPage parameterNextPage parameterOccurrences noQueryParameters addSourceField working opened toggleCatalog toggleTable sections resizePanes resizeText addSection dcs dcsSelect dcsWhere dcsOptionalSource dcsParameter dcsVirtualFilter dcsOpaque dcsChildren dcsEnabled dcsNotice totalSection addTotalSection having packages temporaryTable destination setDestination addStatement destroyTable packageIssue index categoryTemporaryTable".split(" ")) {
      labels[name] = this.text(`constructor${name[0]!.toUpperCase()}${name.slice(1)}` as MessageKey);
    }
    labels.close=this.text("constructorCloseInput");
    const reasons = Object.fromEntries(["unsupported_statement", "unsupported_construct", "invalid_syntax", "model_limit", "read_only", "required_item", "source_required",
      "join_order_dependency", "single_item", "expression_too_large", "unsupported"].map(reason => [reason, this.reason(reason)]));
    reasons.union_field_count = this.text("constructorUnionMismatch");
    reasons.filtered_order = this.text("constructorFilteredOrder");
    const features = view.binding.core.limits;
    return { labels, reasons, fieldLanguage: vscode.env.language, maxExpression: features.maxExpression, visual: features.visual === true, features: {...features, constructorFormatting:view.binding.source.constructorFormatting} };
  }

  /** Technical reasons stay in diagnostics; query text is never put into an executable error payload. */
  private async failure(view: View, error: unknown): Promise<void> {
    const reason = error instanceof ExplorerError ? String(error.details?.reason ?? "") : "";
    this.log(`constructor_error ${reason || (error instanceof ExplorerError ? error.code : "io")}`);
    const text = this.text(error instanceof ExplorerError && error.code==="obsolete" ? "constructorModelChanged" : view.failedApply ? "constructorReceiptFailed" : error instanceof ExplorerError && error.code === "sourceChanged" ? "constructorChanged"
      : error instanceof ExplorerError && error.domain === "formatting_failed" ? "formatFailed" : reason === "constructor_limit" ? "constructorLimit" : reason === "user_read_only" ? "queryReadonly" : "constructorInvalid");
    await view.panel.webview.postMessage({ type: "error", text });
  }

  /** A small local resource page receives all model text through postMessage and renders it with textContent. */
  private html(webview: vscode.Webview, companion = false): string {
    const nonce = randomBytes(16).toString("hex"), root = vscode.Uri.joinPath(this.context.extensionUri, "out");
    const common = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "resources", "shared", "ui.css"));
    const script = webview.asWebviewUri(vscode.Uri.joinPath(root, "query-designer.js")), style = webview.asWebviewUri(vscode.Uri.joinPath(root, "query-designer.css"));
    return `<!doctype html><html lang="${vscode.env.language === "ru" ? "ru" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource}"><link rel="stylesheet" href="${common}"><link rel="stylesheet" href="${style}"></head><body><main id="root" ${companion ? 'data-query-preview-companion="true"' : ''} class="eska-progress-surface" aria-busy="true"></main><script type="module" nonce="${nonce}" src="${script}"></script></body></html>`;
  }

  /** Unknown syntax and resource limits are distinct from normal read-only restrictions. */
  private reason(reason: string): string {
    const key: MessageKey = reason === "read_only" ? "queryReadonly" : ["model_limit", "expression_too_large"].includes(reason) ? "constructorLimit"
      : reason === "required_item" ? "constructorRequired" : reason === "source_required" ? "constructorSourceRequired" : reason === "single_item" ? "constructorSingle"
      : reason === "join_order_dependency" ? "constructorJoinOrder" : reason === "invalid_syntax" ? "constructorSyntax" : "constructorUnsupported";
    return this.text(key);
  }

  /** One translation function keeps all new UI strings present in both supported locales. */
  private text(key: MessageKey): string { return message(vscode.env.language, key); }

  /** Await owned tokens before metadata teardown, without opening an editor during window shutdown. */
  async shutdown(): Promise<void> {
    this.disposed = true;
    this.changes.dispose();
    await Promise.allSettled(this.openings.values());
    await Promise.allSettled([...this.views.values()].map(async view => { view.ending = true; view.formatting?.abort(); await view.binding.abandon(); view.panel.dispose(); }));
    this.views.clear();
  }

  /** The extension's awaited shutdown owns asynchronous cleanup. */
  dispose(): void { void this.shutdown(); }
}
