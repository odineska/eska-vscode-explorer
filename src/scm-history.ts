import * as vscode from "vscode";
import { basename } from "node:path";
import type { GitRepositories } from "./git-api.js";
import type { MessageKey } from "./messages.js";
import { ScmHistoryView } from "./scm-history-view.js";
import { NativeScmHistory } from "./scm-native-history.js";

const viewId = "eska.explorer.scmHistory";

export function registerScmHistory(extensionUri: vscode.Uri, git: GitRepositories, text: (key: MessageKey, ...values: string[]) => string): vscode.Disposable {
  const changed = new vscode.EventEmitter<void>();
  const snapshot = () => git.scmPanelSources.map(({ root, mode, state, data, history }) => ({
    root, mode, state, history, commit: data?.state.HEAD?.commit, branch: data?.state.HEAD?.name,
  }));
  let previous = snapshot();
  let refTimer: ReturnType<typeof setTimeout> | undefined;
  let refProbe: AbortController | undefined;
  const cancelRefProbe = () => { clearTimeout(refTimer); refTimer = undefined; refProbe?.abort(); refProbe = undefined; };
  const subscription = git.onDidChange(repository => {
    const current = snapshot();
    const different = current.length !== previous.length || current.some((item, index) => {
      const last = previous[index];
      return !last || item.root !== last.root || item.mode !== last.mode || item.state !== last.state || item.history !== last.history
        || item.commit !== last.commit || item.branch !== last.branch;
    });
    previous = current;
    if (different || !repository && current.some(source => source.root === view.visibleRepository && source.mode !== "vscode" && source.state === "ready")) {
      cancelRefProbe(); changed.fire(); return;
    }
    const root = repository?.rootUri.fsPath;
    if (!root || root !== view.visibleRepository) return;
    const history = git.scmPanelSource(root)?.history;
    if (!(history instanceof NativeScmHistory)) return;
    cancelRefProbe();
    refTimer = setTimeout(() => {
      refTimer = undefined;
      const probe = refProbe = new AbortController();
      void history.refsChanged(probe.signal).then(result => {
        if (result && !probe.signal.aborted && root === view.visibleRepository && git.scmPanelSource(root)?.history === history) changed.fire();
      }).catch(() => { /* An explicit refresh or the next page can surface a source error. */ });
    }, 75);
  });
  const owner = (root: string) => {
    const source = git.scmPanelSource(root);
    if (!source || !vscode.workspace.isTrusted) throw new Error(text("scmRepositoryUnavailable"));
    if (!source.history) {
      const key = source.state === "loading" ? "scmEskaLoading" : source.mode === "vscode" ? "scmNativeUnavailable" : "scmEskaUnavailable";
      throw new Error(text(key, basename(root)));
    }
    return source.history;
  };
  const retry = () => {
    if (git.scmPanelSources.some(source => source.mode !== "vscode" && source.state === "unavailable")) git.retryScm();
  };
  const view = new ScmHistoryView(extensionUri, {
    onDidChange: changed.event, retry, loading: id => git.scmPanelSource(id)?.state === "loading",
    repositories: () => {
      const roots = git.scmPanelSources.map(source => source.root);
      const counts = new Map<string, number>();
      for (const root of roots) counts.set(basename(root), (counts.get(basename(root)) ?? 0) + 1);
      return roots.map(id => ({ id, label: counts.get(basename(id)) === 1 ? basename(id) : id }));
    },
    history: (id, cursor, signal) => owner(id).history(cursor, signal),
    commitMessage: (id, commit, signal) => owner(id).commitMessage(commit, signal),
  }, {
    title: text("scmHistoryTitle"), repository: text("scmRepository"),
    loadMore: text("scmHistoryMore"), loading: text("scmHistoryLoading"), empty: text("scmHistoryEmpty"),
    noRepositories: text("scmHistoryNoRepositories"), retry: text("scmHistoryRetry"),
    commit: text("scmHistoryCommit"), author: text("scmHistoryAuthor"), date: text("scmHistoryDate"),
    hash: text("scmHistoryHash"), parents: text("scmHistoryParents"),
    closeDetails: text("scmHistoryCloseDetails"), loadingMessage: text("scmHistoryLoadingMessage"),
  });
  return vscode.Disposable.from(view, changed, subscription, vscode.window.registerWebviewViewProvider(viewId, view),
    vscode.commands.registerCommand(`${viewId}.refresh`, () => { retry(); view.refresh(); }), new vscode.Disposable(cancelRefProbe));
}
