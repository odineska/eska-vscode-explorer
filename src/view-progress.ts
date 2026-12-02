import type * as vscode from "vscode";

/** Show work in the metadata tree for the lifetime of its actual request. */
export function withProjectTreeProgress<T>(window: Pick<typeof vscode.window, "withProgress">,
  operation: () => Promise<T>): Thenable<T> {
  return window.withProgress({ location: { viewId: "eska.explorer.projects" } }, operation);
}
