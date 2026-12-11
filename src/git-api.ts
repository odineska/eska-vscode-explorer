import * as vscode from "vscode";
import { realpathSync } from "node:fs";
import { relative, isAbsolute, dirname, basename, join } from "node:path";
import type { MessageKey } from "./messages.js";
import { discoverScmRoot, EskaRepository, EskaScmFileSystemProvider, SCM_SCHEME, SCM_CHECKOUT, type BranchSwitchResult } from "./scm-repository.js";
import { ScmMonitors } from "./scm-monitor.js";
import { pickBranchAction } from "./scm-branches.js";
import { sourceKey } from "./source.js";
import { GIGACODE_GENERATE } from "./scm-toolbar.js";
import { runtimeOutput } from "./runtime-tools.js";
import { NativeScmHistory, type NativeHistoryApi } from "./scm-native-history.js";

// Public subset of vscode.git API v1; never depend on its internal Resource implementation.
export interface IndexEntryVersion { readonly head: string; readonly headRef?: string; readonly id: string; readonly mode: number }
export interface GitChange { readonly indexEntry?: IndexEntryVersion; readonly uri: vscode.Uri; readonly originalUri: vscode.Uri; readonly renameUri?: vscode.Uri; readonly status: number }
export interface GitRepository {
  readonly scmProvider?: "eska";
  readonly lineStagingAvailable?: boolean;
  readonly rootUri: vscode.Uri;
  readonly kind?: "repository" | "submodule" | "worktree";
  readonly inputBox: { value: string };
  readonly state: { readonly HEAD?: { readonly commit?: string; readonly name?: string; readonly upstream?: unknown;
    readonly ahead?: number; readonly behind?: number }; readonly remotes?: readonly { readonly isReadOnly: boolean }[]; readonly indexChanges: readonly GitChange[]; readonly workingTreeChanges: readonly GitChange[];
    readonly mergeChanges: readonly GitChange[]; readonly rebaseCommit?: unknown; readonly untrackedChanges?: readonly GitChange[]; readonly onDidChange: vscode.Event<void>; readonly worktrees?: readonly { readonly main: boolean; readonly path: string }[] };
  log?: NativeHistoryApi["log"];
  getRefs?: NativeHistoryApi["getRefs"];
  getCommit?: NativeHistoryApi["getCommit"];
  status(): Promise<void>;
  add(paths: string[]): Promise<void>;
  revert(paths: string[]): Promise<void>;
  prepareIndexDiff?(uris: readonly vscode.Uri[]): void;
  readComparisonBlob?(uri: vscode.Uri, revision: string): Promise<Buffer | null>;
  unstageModified?(uri: vscode.Uri, expected: IndexEntryVersion, validate: () => void | Promise<void>): Promise<boolean>;
  clean(paths: string[]): Promise<void>;
}
export interface GitApi {
  readonly repositories: readonly GitRepository[];
  readonly git?: { readonly path: string };
  readonly onDidOpenRepository: vscode.Event<GitRepository>;
  readonly onDidCloseRepository: vscode.Event<GitRepository>;
  getRepository(uri: vscode.Uri): GitRepository | null;
  toGitUri(uri: vscode.Uri, ref: string): vscode.Uri;
}
interface GitExtension { enabled: boolean; onDidChangeEnablement: vscode.Event<boolean>; getAPI(version: 1): GitApi & { openRepository(root: vscode.Uri): Promise<GitRepository | null> } }

export type ScmMode = "eska" | "vscode" | "both";
export interface ScmProject { root: string; projectExecutable: string; mode: ScmMode }
interface ScmCheckout { root: string; executable: string; mutationsAvailable: boolean; branchesAvailable: boolean;
  lineStagingAvailable: boolean; branchActionsAvailable: boolean; safeSwitchAvailable: boolean; historyAvailable: boolean;
  exactUnstageAvailable: boolean; indexBlobsAvailable: boolean; historyMessageAvailable: boolean; supported: boolean; projects: ScmProject[] }
export interface ScmPanelSource {
  readonly root: string;
  readonly mode: ScmMode;
  readonly state: "ready" | "loading" | "unavailable";
  /** The operations repository may be native in both mode to keep its draft and actions shared. */
  readonly repository?: GitRepository;
  readonly data?: GitRepository;
  readonly history?: EskaRepository | NativeScmHistory;
}

type Text = (key: MessageKey, ...values: string[]) => string;
const branchPickerMessages: Readonly<Record<string, MessageKey | undefined>> = {
  create: "scmBranchCreate", createFrom: "scmBranchCreateFrom", checkoutDetached: "scmBranchCheckoutDetached", checkout: "scmBranchPickRef",
  from: "scmBranchPickSource", detached: "scmBranchPickDetached", commit: "scmBranchCommit", sha: "scmBranchSha",
  name: "scmBranchName", invalid: "scmBranchNameInvalid", exists: "scmBranchNameExists", regex: "scmBranchPattern",
  sanitized: "scmBranchSanitized", regenerate: "scmBranchRegenerate", local: "scmBranchLocal", remote: "scmBranchRemote", tag: "scmBranchTag",
};
const RECOVERY_KEY = "eska.scm.closedRepositories.v1";
export function containsScmRoot(root: string, path: string): boolean {
  const value = relative(root, path);
  return value === "" || value !== ".." && !value.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolute(value);
}
/** Resolve the nearest existing parent as a dirty editor may refer to a deleted file. */
function checkoutPath(path: string): string {
  try { return realpathSync.native(path); }
  catch {
    const parent = dirname(path);
    return parent === path ? path : join(checkoutPath(parent), basename(path));
  }
}

function hasUnsavedChanges(root: string, formPaths: readonly string[]): boolean {
  const uris = vscode.workspace.textDocuments.filter(doc => doc.isDirty).map(doc => doc.uri);
  for (const group of vscode.window.tabGroups?.all ?? []) {
    for (const tab of group.tabs) {
      if (!tab.isDirty) continue;
      const input = tab.input as { uri?: vscode.Uri; modified?: vscode.Uri } | undefined;
      const uri = input?.uri ?? input?.modified;
      if (uri) uris.push(uri);
    }
  }
  const files = uris.filter(uri => uri.scheme === "file" || uri.scheme === "untitled" && isAbsolute(uri.fsPath)).map(uri => uri.fsPath);
  files.push(...formPaths);
  if (files.length === 0) return false;
  if (files.some(path => containsScmRoot(root, path))) return true;
  const canonicalRoot = checkoutPath(root);
  return files.some(path => containsScmRoot(canonicalRoot, checkoutPath(path)));
}

/** A stable facade joins optional native Git with repositories owned by ESKA. */
export class GitRepositories implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<GitRepository | undefined>();
  readonly onDidChange = this.changed.event;
  private readonly opened = new vscode.EventEmitter<GitRepository>();
  private readonly closed = new vscode.EventEmitter<GitRepository>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private nativeSubscriptions: vscode.Disposable[] = [];
  private native: ReturnType<GitExtension["getAPI"]> | undefined;
  private nativeVersion: readonly [number, number] | undefined;
  private readonly natives = new Map<string, GitRepository>();
  private readonly own = new Map<string, EskaRepository>();
  private readonly readers = new Map<string, EskaRepository>();
  private readonly pendingReaders = new Map<string, Promise<EskaRepository | undefined>>();
  private readerGeneration = 0;
  private readerAbort = new AbortController();
  private projectsReadyResolve: (() => void) | undefined;
  private readonly projectsReady = new Promise<void>(resolve => { this.projectsReadyResolve = resolve; });
  private readonly watches = new Map<GitRepository, vscode.Disposable>();
  private visible = new Map<string, GitRepository>();
  private projects: readonly ScmProject[] = [];
  private modes = new Map<string, ScmMode>();
  private projectsConfigured = false;
  private readonly discoveries = new Map<string, Awaited<ReturnType<typeof discoverScmRoot>>>();
  private context: vscode.ExtensionContext | undefined;
  private text: Text = key => key;
  private log: (message: string) => void = () => {};
  private recovery = new Set<string>();
  private readonly drafts = new Map<string, string>();
  private readonly monitors: ScmMonitors;
  private readonly monitorTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private checkouts = new Map<string, ScmCheckout>();
  private readonly nativeHistories = new WeakMap<GitRepository, NativeScmHistory>();
  private readonly failedMonitors = new Set<string>();
  private generation = 0;
  private abort = new AbortController();
  private pending: Promise<void> = Promise.resolve();
  private storagePending: Promise<void> = Promise.resolve();
  private signature = "";
  private borrowedRoot: string | undefined;
  private releasing = false;
  private disposed = false;
  readonly api: GitApi;
  constructor(private readonly pendingFormPaths: () => readonly string[] = () => []) {
    this.monitors = new ScmMonitors(root => {
      const key = sourceKey(root), snapshot = this.monitors.get(root);
      const starting = this.monitorTimers.has(key);
      this.clearMonitorTimer(key);
      if (snapshot) {
        const owner = this.own.get(key);
        owner?.accept(snapshot);
        this.readers.get(key)?.invalidateContent();
        if (starting) this.schedule();
        else if (!owner || !this.watches.has(owner)) this.changed.fire(owner);
      } else {
        this.failedMonitors.add(key); this.schedule();
      }
    }, message => this.log(message));
    const owner = this;
    this.api = {
      get repositories() { return owner.repositories; }, onDidOpenRepository: this.opened.event, onDidCloseRepository: this.closed.event,
      getRepository(uri) { return owner.repositories.filter(repository => containsScmRoot(repository.rootUri.fsPath, uri.fsPath))
        .sort((a, b) => b.rootUri.fsPath.length - a.rootUri.fsPath.length)[0] ?? null; },
      toGitUri(uri, ref) {
        const repository = owner.api.getRepository(uri);
        if (repository instanceof EskaRepository) return repository.toGitUri(uri, ref);
        const source = repository && owner.scmPanelSource(repository.rootUri.fsPath);
        if (source?.mode === "both" && source.data instanceof EskaRepository) return source.data.toGitUri(uri, ref);
        if (owner.native) return owner.native.toGitUri(uri, ref);
        throw new Error(owner.text("scmChanged"));
      },
    };
    void this.attach();
  }
  get repositories(): readonly GitRepository[] { return [...this.visible.values()]; }
  get scmPanelSources(): ScmPanelSource[] {
    return [...this.checkouts.values()].map(({ root }) => this.scmPanelSource(root)!);
  }
  scmPanelSource(root: string): ScmPanelSource | undefined {
    const key = sourceKey(root), mode = this.modes.get(key);
    if (!mode) return;
    if (mode === "vscode") {
      const repository = this.allowed(root) ? this.natives.get(key) : undefined;
      let history: NativeScmHistory | undefined;
      if (repository?.log && repository.getRefs && repository.getCommit) {
        history = this.nativeHistories.get(repository);
        if (!history) {
          history = new NativeScmHistory({
            log: repository.log.bind(repository), getRefs: repository.getRefs.bind(repository),
            getCommit: repository.getCommit.bind(repository),
          }, () => repository.state.HEAD);
          this.nativeHistories.set(repository, history);
        }
      }
      return repository ? { root, mode, state: "ready", repository, data: repository, ...(history && { history }) }
        : { root, mode, state: "unavailable" };
    }
    const data = this.own.get(key), available = this.checkouts.get(key)?.supported && !this.failedMonitors.has(key);
    if (!available || !data || !this.monitors.get(root)) return { root, mode, state: available ? "loading" : "unavailable" };
    const repository = this.visible.get(key) ?? data;
    return { root, mode, state: "ready", repository, data, history: data };
  }
  configureScm(context: vscode.ExtensionContext, text: Text, log: (message: string) => void): void {
    this.context = context; this.text = text; this.log = log;
    const recovery = context.workspaceState.get<unknown[]>(RECOVERY_KEY, []);
    for (const value of recovery) {
      if (typeof value === "string") this.recovery.add(value);
      else if (value && typeof value === "object" && "root" in value && typeof value.root === "string") {
        this.recovery.add(value.root);
        if ("draft" in value && typeof value.draft === "string") this.drafts.set(sourceKey(value.root), value.draft);
      }
    }
    const provider = new EskaScmFileSystemProvider(root => this.resolveReader(root));
    this.subscriptions.push(provider, vscode.workspace.registerFileSystemProvider(SCM_SCHEME, provider, { isReadonly: true, isCaseSensitive: process.platform !== "win32" }),
      vscode.commands.registerCommand(SCM_CHECKOUT, (root: unknown) => this.checkout(root)),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration("git.enabled") || event.affectsConfiguration("git.ignoredRepositories")) this.schedule();
      }), vscode.workspace.onDidChangeWorkspaceFolders(() => { this.clearReaders(); this.schedule(); }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => { this.clearReaders(); this.schedule(); }));
    this.schedule();
  }
  /** Restored tabs can request blobs before discovery or a monitor's first snapshot. */
  private async resolveReader(root: string): Promise<EskaRepository | undefined> {
    await this.projectsReady;
    if (this.disposed || this.releasing || vscode.workspace.isTrusted === false) return;
    const key = sourceKey(root);
    const projects = this.projects.filter(project => containsScmRoot(root, project.root)
      && (vscode.workspace.workspaceFolders ?? []).some(folder => folder.uri.scheme === "file" && containsScmRoot(folder.uri.fsPath, project.root)));
    if (!projects.length) return;
    const owner = this.own.get(key);
    if (owner && !owner.isDisposed && !this.failedMonitors.has(key) && this.monitors.get(root)
      && projects.some(project => sourceKey(this.discoveries.get(this.discoveryKey(project))?.root ?? "") === key)) return owner;
    const existing = this.readers.get(key);
    if (existing) return existing;
    const pending = this.pendingReaders.get(key);
    if (pending) return pending;
    const generation = this.readerGeneration;
    const request = async (): Promise<EskaRepository | undefined> => {
      for (const project of projects) {
        const discoveryKey = this.discoveryKey(project);
        const target = this.discoveries.get(discoveryKey)
          ?? await discoverScmRoot(project.root, project.projectExecutable, this.readerAbort.signal);
        if (generation !== this.readerGeneration) return this.resolveReader(root);
        if (this.disposed || this.releasing || vscode.workspace.isTrusted === false) return;
        if (!target || sourceKey(target.root) !== key) continue;
        const readyOwner = this.own.get(key);
        if (readyOwner && !readyOwner.isDisposed && !this.failedMonitors.has(key) && this.monitors.get(root)) return readyOwner;
        // The read-only owner survives SCM mode changes and never runs status or a watcher.
        // Mutable HEAD/index blobs are deliberately uncached without a resident monitor.
        const reader = new EskaRepository(target.root, target.executable, this.text, false, false, false);
        this.readers.set(key, reader); return reader;
      }
      return;
    };
    const promise = request().finally(() => { if (this.pendingReaders.get(key) === promise) this.pendingReaders.delete(key); });
    this.pendingReaders.set(key, promise);
    return promise;
  }
  private clearReaders(): void {
    this.readerGeneration++; this.readerAbort.abort(); this.readerAbort = new AbortController();
    this.pendingReaders.clear();
    for (const reader of this.readers.values()) reader.dispose();
    this.readers.clear();
  }
  private async checkout(root: unknown): Promise<void> {
    if (typeof root !== "string") return;
    const key = sourceKey(root), repository = this.own.get(key), generation = this.generation;
    const active = (): boolean => !this.disposed && !this.releasing && generation === this.generation && vscode.workspace.isTrusted !== false
      && this.own.get(key) === repository && this.visible.get(key) === repository
      && repository?.branchStatusEnabled === true;
    if (!repository || !active()) return;
    try {
      if (!repository.safeSwitchAvailable) throw new Error(this.text("scmBranchUpdateRequired"));
      if (!repository.branchesAvailable) throw new Error(this.text("scmBranchGitUnavailable"));
      let switchBranch: (validate: () => void) => Promise<BranchSwitchResult>;
      if (repository.branchActionsAvailable) {
        const refs = await repository.branchRefs();
        if (!active()) return;
        const action = await pickBranchAction(refs, repository.rootUri, (key, ...values) =>
          this.text(branchPickerMessages[key] ?? "scmFailed", ...values), active);
        if (!action || !active()) return;
        switchBranch = validate => repository.branchAction(action, validate);
      } else {
        const branches = await repository.branches();
        if (!active()) return;
        if (!branches.length) { void vscode.window.showInformationMessage(this.text("scmBranchEmpty")); return; }
        const branch = await vscode.window.showQuickPick(branches.map(name => ({ label: name, name,
          ...(name === repository.state.HEAD?.name ? { description: this.text("scmBranchCurrent") } : {}) })), {
          title: `${this.text("scmCheckout")} — ${repository.rootUri.fsPath}`,
          placeHolder: this.text("scmBranchSelect"),
        });
        if (!branch || !active() || !branches.includes(branch.name)) return;
        switchBranch = validate => repository.checkout(branch.name, validate);
      }
      const dirty = () => hasUnsavedChanges(repository.rootUri.fsPath, this.pendingFormPaths());
      if (dirty()) { void vscode.window.showWarningMessage(this.text("scmBranchDirty")); return; }
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
        title: this.text("scmBranchSwitching"), cancellable: false }, () => switchBranch(() => {
        if (!active()) throw new Error(this.text("scmChanged"));
        if (dirty()) throw new Error(this.text("scmBranchDirty"));
      }));
    } catch (error) {
      this.log(String(error instanceof Error && error.cause ? error.cause : error));
      if (active()) void vscode.window.showErrorMessage(error instanceof Error ? error.message : this.text("scmFailed"));
    }
  }
  setScmProjects(projects: readonly ScmProject[]): void {
    const signature = JSON.stringify(projects);
    if (this.projectsConfigured && signature === this.signature) return;
    if (projects.length !== this.projects.length || projects.some((project, index) => project.root !== this.projects[index]?.root
      || project.projectExecutable !== this.projects[index]?.projectExecutable)) this.clearReaders();
    this.projectsConfigured = true;
    this.projectsReadyResolve?.(); this.projectsReadyResolve = undefined;
    this.failedMonitors.clear(); this.signature = signature; this.projects = projects.map(project => ({ ...project }));
    const retained = new Set(projects.map(project => this.discoveryKey(project)));
    for (const key of this.discoveries.keys()) if (!retained.has(key)) this.discoveries.delete(key);
    this.schedule();
  }
  modeFor(root: string): ScmMode | undefined { return this.modes.get(sourceKey(root)); }
  withPausedVcs<T>(path: string, action: () => Promise<T>): Promise<T> {
    return this.monitors.withPausedExecutable(path, action);
  }

  /** Explicit refresh retries terminal sessions and tools installed at an unchanged path. */
  retryScm(): void {
    if (!this.projectsConfigured) return;
    this.clearReaders(); this.failedMonitors.clear(); this.discoveries.clear(); this.schedule();
  }
  refreshPanelRepository(repository: GitRepository): Promise<void> {
    const source = this.scmPanelSource(repository.rootUri.fsPath);
    return source?.data?.status() ?? Promise.resolve();
  }
  private discoveryKey(project: ScmProject): string { return JSON.stringify([sourceKey(project.root), project.projectExecutable]); }
  private schedule(): void {
    if (this.disposed || this.releasing || this.borrowedRoot !== undefined) return;
    const generation = ++this.generation;
    this.abort.abort(); this.abort = new AbortController();
    this.pending = this.pending.catch(error => this.log(String(error))).then(() => this.reconcile(generation)).catch(error => this.log(String(error)));
  }
  private persist(): Promise<void> {
    const values = [...this.recovery].map(root => ({ root, draft: this.own.get(sourceKey(root))?.inputBox.value ?? this.drafts.get(sourceKey(root)) ?? "" }));
    this.storagePending = this.storagePending.catch(error => this.log(String(error))).then(async () => {
      await this.context?.workspaceState.update(RECOVERY_KEY, values);
    });
    return this.storagePending;
  }
  private allowed(root: string): boolean {
    if (vscode.workspace.isTrusted === false) return false;
    const config = vscode.workspace.getConfiguration("git", vscode.Uri.file(root));
    if (config.get<boolean>("enabled", true) === false) return false;
    const ignored = vscode.workspace.getConfiguration("git").get<string[]>("ignoredRepositories", []);
    return !ignored.some(path => isAbsolute(path) ? sourceKey(path) === sourceKey(root)
      : (vscode.workspace.workspaceFolders ?? []).some(folder => sourceKey(vscode.Uri.joinPath(folder.uri, path).fsPath) === sourceKey(root)));
  }
  get nativeGitExecutable(): string | undefined {
    const path = this.native?.git?.path;
    return path && isAbsolute(path) ? path : undefined;
  }
  nativeGitAtLeast(major: number, minor: number): boolean {
    const version = this.nativeVersion;
    return version !== undefined && (version[0] > major || version[0] === major && version[1] >= minor);
  }
  canUseNativeToolbar(repository: GitRepository): boolean {
    return !!this.native && !this.disposed && !this.releasing && this.allowed(repository.rootUri.fsPath);
  }
  async runNativeToolbarCommand(repository: GitRepository, command: string): Promise<void> {
    await this.pending;
    const uri = repository.rootUri, key = sourceKey(uri.fsPath);
    if (!this.canUseNativeToolbar(repository) || this.visible.get(key) !== repository || this.borrowedRoot !== undefined) {
      throw new Error(this.text("scmRepositoryUnavailable"));
    }
    if (command === "git.clone" || command === "git.showOutput") {
      await vscode.commands.executeCommand(command); return;
    }
    const execute = async (native: GitRepository) => {
      if (command !== GIGACODE_GENERATE) {
        await vscode.commands.executeCommand(command, uri);
        return;
      }
      // A newly opened Git repository may not have finished its initial status yet.
      await native.status();
      if (!this.canUseNativeToolbar(repository) || this.visible.get(key) !== repository || this.natives.get(key) !== native) {
        throw new Error(this.text("scmRepositoryUnavailable"));
      }
      if (!native.state.indexChanges.length) throw new Error(this.text("scmGenerationNothingStaged"));
      const before = native.inputBox.value;
      // GigaCode matches this exact path and writes to the built-in Git input box before returning.
      await vscode.commands.executeCommand(command, { rootUri: native.rootUri });
      if (this.natives.get(key) !== native || this.visible.get(key) !== repository || this.releasing || this.disposed) {
        throw new Error(this.text("scmRepositoryUnavailable"));
      }
      const result = native.inputBox.value;
      if (!result?.trim()) throw new Error(this.text("scmGenerationEmpty"));
      if (result === before) void vscode.window.showInformationMessage(this.text("scmGenerationUnchanged"));
    };
    if (this.natives.get(key) === repository) {
      const draft = repository.inputBox.value;
      try { await execute(repository); }
      catch (error) {
        const current = repository.inputBox.value;
        if (command === GIGACODE_GENERATE && this.natives.get(key) === repository && current !== draft) {
          const restore = this.text("scmRestoreCommitDraft");
          const reason = error instanceof Error ? error.message : String(error);
          void vscode.window.showWarningMessage(
            this.text("scmGenerationFailedDraftChanged", reason), restore,
          ).then(choice => {
            if (choice === restore && !this.disposed && !this.releasing && this.natives.get(key) === repository
              && this.visible.get(key) === repository && repository.inputBox.value === current) {
              repository.inputBox.value = draft;
              this.changed.fire(repository);
            }
          }, notificationError => this.log(String(notificationError)));
          return;
        }
        throw error;
      }
      return;
    }

    // In ESKA mode the built-in repository is normally closed. Borrow it only
    // while the explicit action is running and keep the ESKA row/draft alive.
    this.borrowedRoot = key;
    let native: GitRepository | undefined;
    let inputReady = false;
    let completed = false;
    const draft = repository.inputBox.value;
    try {
      const opened = await this.openNative(uri);
      // The Git API can return a new wrapper for the same repository on every call.
      // Hold the wrapper stored by the open event so a later close/reopen is distinguishable.
      native = this.natives.get(key);
      if (!opened || !native || !this.canUseNativeToolbar(repository) || this.visible.get(key) !== repository) {
        throw new Error(this.text("scmRepositoryUnavailable"));
      }
      native.inputBox.value = draft; inputReady = true;
      await execute(native); completed = true;
    } finally {
      try {
        if (native && this.natives.get(key) === native) {
          if (inputReady && (completed || command !== GIGACODE_GENERATE) && this.visible.get(key) === repository && repository.inputBox.value === draft) {
            repository.inputBox.value = native.inputBox.value;
          }
          if (!this.releasing && this.modeFor(uri.fsPath) === "eska") {
            await vscode.commands.executeCommand("git.close", uri);
          }
        }
      } finally {
        this.borrowedRoot = undefined;
        this.publish(); this.schedule();
      }
    }
  }
  private async openNative(uri: vscode.Uri): Promise<GitRepository | undefined> {
    const api = this.native;
    if (!api) return;
    let repository = await api.openRepository(uri);
    if (!repository) {
      // VS Code 1.109's API keeps the closed marker. The targeted command takes
      // a filesystem path and explicitly reopens that one checkout without a picker.
      await vscode.commands.executeCommand("git.openRepository", uri.fsPath);
      repository = api.getRepository(uri);
    }
    if (api !== this.native || !repository || sourceKey(repository.rootUri.fsPath) !== sourceKey(uri.fsPath)) return;
    return repository;
  }
  private async restore(root: string, draft?: string): Promise<void> {
    if (!this.recovery.has(root) || !this.allowed(root)) return;
    const repository = await this.openNative(vscode.Uri.file(root));
    if (!repository) return;
    const message = draft ?? this.drafts.get(sourceKey(root));
    if (message !== undefined && !repository.inputBox.value) repository.inputBox.value = message;
    this.recovery.delete(root); await this.persist();
  }
  private async collectCheckouts(generation: number): Promise<Map<string, ScmCheckout> | undefined> {
    const requested = vscode.workspace.isTrusted === false ? [] : this.projects;
    const roots = new Map<string, ScmCheckout>();
    // Resolve each independent backend concurrently; a slow first checkout must not
    // serialize all probes, nor make shared-root ownership depend on folder order.
    await Promise.all(requested.filter(project => project.mode !== "vscode").map(async project => {
      const key = this.discoveryKey(project);
      if (this.discoveries.has(key)) return;
      const target = await discoverScmRoot(project.root, project.projectExecutable, this.abort.signal);
      if (generation === this.generation && !this.releasing) this.discoveries.set(key, target);
    }));
    if (generation !== this.generation || this.releasing) return;
    const discovered = requested.map(project => project.mode === "vscode" ? undefined : this.discoveries.get(this.discoveryKey(project)));
    const knownRoots = [...this.natives.values()].map(repo => repo.rootUri.fsPath);
    knownRoots.push(...this.recovery, ...discovered.flatMap(target => target ? [target.root] : []));
    for (const [index, project] of requested.entries()) {
      // Prefer the runtime's exact checkout when available. Otherwise use the
      // deepest native, remembered or sibling-discovered owner and never a
      // parent's unrelated native repository in place of a nested checkout.
      const target = discovered[index];
      const root = target?.root ?? knownRoots.filter(root => containsScmRoot(root, project.root))
        .sort((a, b) => b.length - a.length)[0] ?? project.root;
      const key = sourceKey(root), entry = roots.get(key);
      if (entry) {
        entry.projects.push(project);
        if (target) Object.assign(entry, target, { supported: true });
      } else roots.set(key, { root, executable: target?.executable ?? project.projectExecutable,
        mutationsAvailable: target?.mutationsAvailable ?? false, branchesAvailable: target?.branchesAvailable ?? false,
        lineStagingAvailable: target?.lineStagingAvailable ?? false, branchActionsAvailable: target?.branchActionsAvailable ?? false,
        safeSwitchAvailable: target?.safeSwitchAvailable ?? false, historyAvailable: target?.historyAvailable ?? false,
        exactUnstageAvailable: target?.exactUnstageAvailable ?? false, indexBlobsAvailable: target?.indexBlobsAvailable ?? false, historyMessageAvailable: target?.historyMessageAvailable ?? false, supported: target !== undefined, projects: [project] });
    }
    return roots;
  }
  private checkoutModes(roots: ReadonlyMap<string, ScmCheckout>): Map<string, ScmMode> {
    const modes = new Map<string, ScmMode>();
    const knownRoots = [...roots.values()].map(target => target.root);
    knownRoots.push(...[...this.natives.values(), ...this.own.values()].map(repository => repository.rootUri.fsPath));
    for (const target of this.discoveries.values()) if (target) knownRoots.push(target.root);
    for (const [key, target] of roots) {
      const modesRequested = new Set(target.projects.map(project => project.mode));
      const shared = (vscode.workspace.workspaceFolders ?? []).some(folder => {
        const owner = knownRoots.filter(root => containsScmRoot(root, folder.uri.fsPath)).sort((a, b) => b.length - a.length)[0];
        return owner !== undefined && sourceKey(owner) === key
          && !target.projects.some(project => sourceKey(project.root) === sourceKey(folder.uri.fsPath) && project.mode === "eska");
      });
      const requestedMode = target.projects[0]?.mode ?? "both";
      modes.set(key, modesRequested.size === 1 && (requestedMode === "vscode" || !shared) ? requestedMode : "both");
    }
    return modes;
  }
  private async reconcile(generation: number): Promise<void> {
    if (!this.context || !this.projectsConfigured || generation !== this.generation || this.releasing) return;
    const roots = await this.collectCheckouts(generation);
    if (!roots || generation !== this.generation || this.releasing) return;
    const modes = this.checkoutModes(roots);
    const targets = [...roots].filter(([key, target]) => modes.get(key) !== "vscode" && target.supported && !this.failedMonitors.has(key));
    const wanted = new Set(targets.map(([key]) => key));
    for (const key of this.monitorTimers.keys()) if (!wanted.has(key)) this.clearMonitorTimer(key);
    this.checkouts = roots; this.modes = modes;
    this.monitors.synchronize(targets.map(([, target]) => ({
      root: target.root, projectExecutable: target.projects.find(project => project.mode !== "vscode")?.projectExecutable ?? target.executable,
    })));
    for (const [key, target] of targets) if (!this.monitors.get(target.root) && !this.monitorTimers.has(key)) {
      this.monitorTimers.set(key, setTimeout(() => {
        this.clearMonitorTimer(key);
        this.failedMonitors.add(key); this.schedule();
      }, 30_000));
    }
    this.changed.fire(undefined);
    const desired = new Set<string>();
    for (const [key, target] of roots) {
      if (generation !== this.generation || this.releasing) return;
      const mode = modes.get(key);
      if (!wanted.has(key)) continue;
      // Git opt-outs affect native recovery/takeover, never independent ESKA SCM.
      const native = this.natives.get(key);
      let repository = this.own.get(key);
      if (repository && (repository.executable !== target.executable || repository.mutationsAvailable !== target.mutationsAvailable
        || repository.branchesAvailable !== target.branchesAvailable || repository.lineStagingAvailable !== target.lineStagingAvailable
        || repository.branchActionsAvailable !== target.branchActionsAvailable || repository.safeSwitchAvailable !== target.safeSwitchAvailable)) {
        repository.dispose(); this.own.delete(key); repository = undefined;
      }
      if (!repository) {
        repository = new EskaRepository(target.root, target.executable, this.text, target.mutationsAvailable, target.branchesAvailable,
          true, target.lineStagingAvailable, target.branchActionsAvailable, target.safeSwitchAvailable);
        repository.onDidChangeInput(value => {
          this.drafts.set(key, value);
          if (this.recovery.has(target.root)) void this.persist().catch(error => this.log(String(error)));
        });
        repository.inputBox.value = this.drafts.get(key) ?? "";
        this.own.set(key, repository);
        const snapshot = this.monitors.get(target.root);
        if (snapshot) repository.accept(snapshot);
      }
      desired.add(key);
      repository.historyAvailable = target.historyAvailable;
      repository.exactUnstageAvailable = target.exactUnstageAvailable;
      repository.indexBlobsAvailable = target.indexBlobsAvailable;
      repository.historyMessageAvailable = target.historyMessageAvailable;
      if (native?.kind) repository.kind = native.kind;
      if (!this.monitors.get(target.root)) continue;
      if (native && mode === "eska" && target.mutationsAvailable && this.allowed(target.root)) {
        repository.inputBox.value = native.inputBox.value;
        // Mark before closing: a reload between these operations must remain recoverable.
        this.recovery.add(target.root); await this.persist();
        if (generation !== this.generation || this.releasing) return;
        const current = this.native?.getRepository(vscode.Uri.file(target.root));
        if (!current || sourceKey(current.rootUri.fsPath) !== key) {
          this.recovery.delete(target.root); await this.persist(); continue;
        }
        try { await vscode.commands.executeCommand("git.close", vscode.Uri.file(target.root)); }
        catch (error) { this.log(String(error)); }
        if (this.natives.has(key)) { this.recovery.delete(target.root); await this.persist(); }
      } else if (mode === "both") await this.restore(target.root, repository.inputBox.value);
    }
    if (generation !== this.generation || this.releasing) return;
    for (const root of [...this.recovery]) {
      const key = sourceKey(root);
      if (!desired.has(key) || modes.get(key) !== "eska") await this.restore(root, this.own.get(key)?.inputBox.value);
    }
    for (const [key, repository] of this.own) if (!desired.has(key)) { this.own.delete(key); repository.dispose(); }
    this.publish();
  }
  private clearMonitorTimer(key: string): void {
    clearTimeout(this.monitorTimers.get(key)); this.monitorTimers.delete(key);
  }
  private publish(): void {
    if (this.disposed) return;
    const next = new Map(this.natives);
    for (const [key, repository] of this.own) if (this.monitors.get(repository.rootUri.fsPath)
      && (!next.has(key) || key === this.borrowedRoot)) next.set(key, repository);
    for (const [key, previous] of this.visible) if (next.get(key) !== previous) {
      this.watches.get(previous)?.dispose(); this.watches.delete(previous); this.closed.fire(previous);
    }
    this.visible = next;
    for (const [key, repository] of this.own) {
      const mode = this.modes.get(key);
      repository.setBranchStatus(!this.releasing && (mode === "eska" || mode === "both") && next.get(key) === repository);
    }
    for (const repository of next.values()) if (!this.watches.has(repository)) {
      this.watches.set(repository, repository.state.onDidChange(() => {
        this.readers.get(sourceKey(repository.rootUri.fsPath))?.invalidateContent(); this.changed.fire(repository);
      })); this.opened.fire(repository);
    }
    this.changed.fire(undefined);
  }
  private async attach(): Promise<void> {
    try {
      const extension = vscode.extensions.getExtension<GitExtension>("vscode.git");
      if (!extension) return;
      const git = await extension.activate();
      if (this.disposed) return;
      const enable = (): void => {
        for (const subscription of this.nativeSubscriptions.splice(0)) subscription.dispose();
        this.natives.clear(); this.native = git.enabled ? git.getAPI(1) : undefined;
        this.nativeVersion = undefined;
        if (this.native) {
          const api = this.native;
          const path = api.git?.path;
          if (path && (isAbsolute(path) || path === "git" || path === "git.exe")) {
            void runtimeOutput(path, ["--version"], { timeout: 3000, maxOutputBytes: 1024 }).then(output => {
              if (api !== this.native || this.disposed || this.releasing || output?.code !== 0) return;
              const version = /^git version (\d+)\.(\d+)/.exec(output.stdout);
              if (version) { this.nativeVersion = [Number(version[1]), Number(version[2])]; this.changed.fire(undefined); }
            });
          }
          for (const repository of this.native.repositories) this.natives.set(sourceKey(repository.rootUri.fsPath), repository);
          this.nativeSubscriptions.push(this.native.onDidOpenRepository(repository => {
            const key = sourceKey(repository.rootUri.fsPath);
            if (this.natives.has(key)) return;
            this.natives.set(key, repository);
            // A newly initialized Git checkout can make a previous negative probe valid.
            for (const project of this.projects) {
              const discoveryKey = this.discoveryKey(project);
              if (containsScmRoot(repository.rootUri.fsPath, project.root) && this.discoveries.has(discoveryKey)
                && !this.discoveries.get(discoveryKey)) this.discoveries.delete(discoveryKey);
            }
            this.publish(); this.schedule();
          }), this.native.onDidCloseRepository(repository => {
            this.natives.delete(sourceKey(repository.rootUri.fsPath)); this.publish(); this.schedule();
          }));
        }
        this.publish(); this.schedule();
      };
      // VS Code 1.109 fires enablement while setting its Git model, before
      // assigning the clone manager that getAPI(1) also requires.
      this.subscriptions.push(git.onDidChangeEnablement(() => {
        queueMicrotask(() => { if (!this.disposed && !this.releasing) {
          try { enable(); } catch (error) { this.log(String(error)); }
        } });
      }));
      enable();
    } catch (error) { this.log(String(error)); }
  }
  async releaseScm(): Promise<void> {
    this.releasing = true; this.generation++; this.abort.abort(); this.monitors.dispose();
    for (const key of this.monitorTimers.keys()) this.clearMonitorTimer(key);
    this.projectsReadyResolve?.(); this.clearReaders();
    for (const repository of this.own.values()) repository.setBranchStatus(false);
    await this.pending.catch(error => this.log(String(error)));
    for (const root of [...this.recovery]) {
      try { await this.restore(root, this.own.get(sourceKey(root))?.inputBox.value); } catch (error) { this.log(String(error)); }
    }
    await this.storagePending.catch(error => this.log(String(error)));
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.generation++; this.abort.abort(); this.monitors.dispose();
    for (const key of this.monitorTimers.keys()) this.clearMonitorTimer(key);
    this.projectsReadyResolve?.(); this.clearReaders();
    for (const subscription of [...this.subscriptions, ...this.nativeSubscriptions, ...this.watches.values()]) subscription.dispose();
    for (const repository of this.own.values()) repository.dispose();
    this.changed.dispose(); this.opened.dispose(); this.closed.dispose();
  }
}
