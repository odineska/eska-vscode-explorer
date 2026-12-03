import type { GitApi } from "../git-api.js";
import { Status } from "../git-status.js";
import type { ScmFileEntry } from "../scm-file-actions.js";

/** Missing sides come from SCM status. An empty or unreadable XML file still exists. */
export function formVersionUris(entry: ScmFileEntry, api: Pick<GitApi, "toGitUri">) {
  const {status, uri, originalUri} = entry.change;
  const staged = entry.group === "index";
  const added = [Status.IndexAdded,Status.IndexCopied,Status.Untracked,Status.IntentToAdd].some(s=>s===status);
  const deleted = status === Status.IndexDeleted || status === Status.Deleted;
  const oldPath = status === Status.IndexRenamed || status === Status.IntentToRename ? originalUri : uri;
  const before = added ? undefined : api.toGitUri(oldPath, staged ? "HEAD" : "");
  const after = deleted ? undefined : staged ? api.toGitUri(uri, "") : uri;
  return {before, after};
}
