import { randomUUID } from "node:crypto";
import type { HistoryCommit, HistoryPage } from "./scm-history-page.js";

// Public vscode.git v1 declarations. There is no dependency on proposed or private APIs.
export interface NativeRef { readonly type: number; readonly name?: string; readonly commit?: string }
export interface NativeCommit {
  readonly hash: string; readonly message: string; readonly parents: string[];
  readonly authorDate?: Date; readonly authorName?: string; readonly authorEmail?: string;
}
export interface NativeHistoryApi {
  log(options: { refNames: string[]; maxEntries: number; skip: number }): Promise<NativeCommit[]>;
  getRefs(query: { pattern: string[] }): Promise<NativeRef[]>;
  getCommit(ref: string): Promise<NativeCommit>;
}
type Head = { readonly commit?: string; readonly name?: string };
type GraphRef = HistoryCommit["refs"][number];
interface Snapshot { readonly refs: Map<string, GraphRef[]>; readonly tips: string[]; readonly signature: string }
interface NativePage { readonly snapshot: Snapshot; readonly offset: number; readonly cursor: string }

const isObjectId = (id: string | undefined): id is string => !!id && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(id);
const refKinds = ["local", "remote", "tag"] as const;
const pageSize = 100;
const stale = () => Object.assign(new Error("Native Git history refs changed"), { code: "stale_cursor" });

export class NativeScmHistory {
  private next: NativePage | undefined;
  private generation = 0;
  private loadedSignature: string | undefined;
  constructor(private readonly api: NativeHistoryApi, private readonly head: () => Head | undefined) {}

  private async snapshot(signal?: AbortSignal): Promise<Snapshot> {
    signal?.throwIfAborted();
    const before = this.head();
    const gitRefs = await this.api.getRefs({ pattern: ["refs/heads", "refs/remotes", "refs/tags"] });
    signal?.throwIfAborted();
    const after = this.head();
    if (before?.commit !== after?.commit || before?.name !== after?.name) throw stale();
    const rows: [string, GraphRef["kind"], string][] = [];
    if (isObjectId(after?.commit)) rows.push([after.commit, "head", "HEAD"]);
    for (const { type, name, commit } of gitRefs) {
      const kind = refKinds[type];
      // getRefs().commit is peeled for ordinary annotated tags; commitDetails.hash is not.
      if (kind && name && isObjectId(commit)) rows.push([commit, kind, name]);
    }
    rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));
    const refs = new Map<string, GraphRef[]>();
    for (const [id, kind, name] of rows) {
      const badges = refs.get(id) ?? [];
      if (!badges.some(ref => ref.kind === kind && ref.name === name)) badges.push({ kind, name });
      refs.set(id, badges);
    }
    return { refs, tips: [...refs.keys()], signature: JSON.stringify([after?.name, rows]) };
  }

  async history(cursor: string | undefined, signal: AbortSignal): Promise<HistoryPage> {
    // One series per open repository/view. The view aborts old requests on mode or repository changes.
    const generation = ++this.generation;
    const series = cursor ? this.next : undefined;
    if (cursor && series?.cursor !== cursor) throw stale();
    const fresh = await this.snapshot(signal), snapshot = series?.snapshot ?? fresh;
    if (generation !== this.generation || snapshot.signature !== fresh.signature) throw stale();
    if (!snapshot.tips.length) {
      this.loadedSignature = snapshot.signature; this.next = undefined;
      return { commits: [], next_cursor: null };
    }
    const offset = series?.offset ?? 0;
    const rows = await this.api.log({ refNames: snapshot.tips, maxEntries: pageSize + 1, skip: offset });
    signal.throwIfAborted();
    const current = await this.snapshot(signal);
    if (generation !== this.generation || current.signature !== snapshot.signature) throw stale();
    const commits = rows.slice(0, pageSize).map(commit => ({
      id: commit.hash, parents: commit.parents, subject: commit.message.split(/\r?\n/, 1)[0] ?? "",
      author: { name: commit.authorName ?? "", email: commit.authorEmail ?? "" },
      // VS Code supplies an absolute Date, not the original author timezone.
      authored_at: { seconds: Math.floor((commit.authorDate?.getTime() ?? 0) / 1000), offset: 0 },
      refs: snapshot.refs.get(commit.hash) ?? [],
    }));
    this.loadedSignature = snapshot.signature;
    this.next = rows.length > pageSize ? { snapshot, offset: offset + pageSize, cursor: randomUUID() } : undefined;
    return { commits, next_cursor: this.next?.cursor ?? null };
  }

  async refsChanged(signal: AbortSignal): Promise<boolean> {
    if (this.loadedSignature === undefined) return false;
    return (await this.snapshot(signal)).signature !== this.loadedSignature;
  }

  async commitMessage(hash: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const commit = await this.api.getCommit(hash);
    signal.throwIfAborted();
    return commit.message;
  }
}
