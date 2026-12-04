import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isRecord } from "./protocol.js";

const MAX_INDEX = 64 * 1024 * 1024;
const MAX_BLOB = 64 * 1024;
const MAX_CACHED = 16 * 1024 * 1024;
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

type Owner = { identity: string; reference: string | null; commit: string };
type Receipt = Owner & { version: string };
type BlobRow = { oid: string; mode: number; bytes: Buffer };
type Job = { path: string; resolve: (bytes: Uint8Array) => void; reject: (error: unknown) => void };
type Batch = (paths: string[], signal: AbortSignal) => Promise<Record<string, unknown>>;

async function smallFile(path: string): Promise<string> {
  if (await realpath(path) !== path) throw Error("Indirect Git metadata");
  const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!(await fd.stat()).isFile()) throw Error("Unsupported Git metadata");
    const bytes = Buffer.alloc(1025);
    const { bytesRead } = await fd.read(bytes);
    if (!bytesRead || bytesRead === bytes.length) throw Error("Unsupported Git metadata");
    return bytes.toString("utf8", 0, bytesRead).trimEnd();
  } finally { await fd.close(); }
}

async function owner(root: string): Promise<Owner> {
  const git = join(root, ".git");
  const [work, dir, head] = await Promise.all([lstat(root, { bigint: true }), lstat(git, { bigint: true }), smallFile(join(git, "HEAD"))]);
  if (!work.isDirectory() || !dir.isDirectory() || !work.ino || !dir.ino) throw Error("Unsupported worktree layout");
  const identity = [work.dev, work.ino, dir.dev, dir.ino].join(":");
  if (oid.test(head)) return { identity, reference: null, commit: head };
  const reference = head.startsWith("ref: ") ? head.slice(5) : "";
  if (!reference.startsWith("refs/heads/") || reference.split("/").some(part => !part || part.startsWith(".") || /[\\:\x00-\x20]/.test(part))) throw Error("Unsupported HEAD");
  const commit = await smallFile(join(git, reference));
  if (!oid.test(commit)) throw Error("Unsupported branch reference");
  return { identity, reference, commit };
}

async function currentVersion(root: string, signal: AbortSignal): Promise<string> {
  const path = join(root, ".git", "index");
  const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await fd.stat({ bigint: true });
    if (!stat.isFile() || stat.size > BigInt(MAX_INDEX) || !stat.size) throw Error("Unsupported index");
    const digest = createHash("sha256");
    const buf = Buffer.allocUnsafe(Math.min(Number(stat.size), 1024 * 1024));
    let total = 0;
    while (total <= MAX_INDEX) {
      signal.throwIfAborted();
      const { bytesRead } = await fd.read(buf);
      if (!bytesRead) {
        // Git replaces the index by rename. A complete digest of the old open file
        // cannot authenticate the new path, even when size and mtime match.
        const current = await lstat(path, { bigint: true });
        if (stat.dev !== current.dev || stat.ino !== current.ino || !stat.ino || stat.ctimeNs !== current.ctimeNs ||
          stat.size !== current.size || BigInt(total) !== current.size) throw Error("Index replaced while hashing");
        signal.throwIfAborted();
        return digest.digest("hex");
      }
      digest.update(buf.subarray(0, bytesRead));
      total += bytesRead;
    }
    throw Error("Index too large");
  } finally { await fd.close(); }
}

async function ordinaryPath(root: string, path: string): Promise<boolean> {
  const file = join(root, path);
  if (await realpath(file) !== file || !(await lstat(file)).isFile()) return false;
  for (let dir = dirname(file); dir !== root; dir = dirname(dir)) {
    if (dir === dirname(dir)) return false;
    try { await lstat(join(dir, ".git")); return false; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return true;
}

function sameOwner(a: Owner, b: Owner): boolean {
  return a.identity === b.identity && a.reference === b.reference && a.commit === b.commit;
}

function decode(row: unknown, path: string): BlobRow | undefined {
  if (row === null) return undefined;
  if (!isRecord(row) || row.path !== path || (row.mode !== 0o100644 && row.mode !== 0o100755)
    || typeof row.oid !== "string" || !oid.test(row.oid) || typeof row.content !== "string" || row.content.length > 4 * Math.ceil(MAX_BLOB / 3)) throw Error("Invalid index blob row");
  const bytes = Buffer.from(row.content, "base64");
  if (bytes.length > MAX_BLOB || bytes.toString("base64") !== row.content
    || createHash(row.oid.length === 40 ? "sha1" : "sha256").update("blob " + bytes.length + "\0").update(bytes).digest("hex") !== row.oid) throw Error("Invalid index blob content");
  return { oid: row.oid, mode: row.mode, bytes };
}

/** One open group on one repository owner. Every cache hit checks the live index. */
export class ScmIndexBlobs {
  private readonly controller = new AbortController();
  private readonly queue = new Map<string, Job>();
  private readonly pending = new Map<string, Promise<Uint8Array>>();
  private readonly cache = new Map<string, BlobRow>();
  private receipt: Receipt | undefined;
  private size = 0;
  private generation = 0;
  private active = 0;
  private scheduled = false;
  constructor(readonly paths: ReadonlySet<string>, private readonly root: string, private readonly batch: Batch,
    private readonly single: (path: string, signal: AbortSignal) => Promise<Uint8Array>) { }

  invalidate(): void {
    this.generation++;
    this.receipt = undefined;
    this.cache.clear();
    this.size = 0;
  }
  dispose(): void {
    this.controller.abort();
    this.invalidate();
    for (const job of this.queue.values()) job.reject(this.controller.signal.reason);
    this.queue.clear();
    this.pending.clear();
  }

  async readHead(path: string, load: (commit: string, identity: string) => Promise<Uint8Array>,
    fallback: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const signal = this.controller.signal;
    signal.throwIfAborted();
    for (let attempt = 0; attempt < 2; attempt++) {
      const epoch = this.generation;
      const before = await owner(this.root).catch(() => undefined);
      if (!before || !await ordinaryPath(this.root, path).catch(() => false)) break;
      const bytes = await load(before.commit, before.identity);
      signal.throwIfAborted();
      const after = await owner(this.root).catch(() => undefined);
      if (after && sameOwner(before, after) && epoch === this.generation) return bytes;
    }
    signal.throwIfAborted();
    return fallback();
  }

  read(path: string): Promise<Uint8Array> {
    if (this.controller.signal.aborted) return Promise.reject(this.controller.signal.reason);
    if (!this.paths.has(path)) return Promise.reject(Error("Path outside diff group"));
    const existing = this.pending.get(path);
    if (existing) return existing;
    const promise = new Promise<Uint8Array>((resolve, reject) => this.queue.set(path, { path, resolve, reject }));
    this.pending.set(path, promise);
    if (!this.scheduled) {
      this.scheduled = true;
      setImmediate(() => this.drain());
    }
    return promise;
  }

  private drain(): void {
    this.scheduled = false;
    while (this.active < 2 && this.queue.size) {
      const jobs = Array.from(this.queue.values()).slice(0, 32);
      for (const job of jobs) this.queue.delete(job.path);
      this.active++;
      void this.deliver(jobs).finally(() => { this.active--; this.drain(); });
    }
  }

  private async deliver(jobs: Job[]): Promise<void> {
    const signal = this.controller.signal;
    const finish = (job: Job, bytes: Uint8Array) => {
      this.pending.delete(job.path);
      job.resolve(bytes);
    };
    try {
      const epoch = this.generation;
      const before = await owner(this.root);
      const eligible = await Promise.all(jobs.map(j => ordinaryPath(this.root, j.path)));
      const saved = this.receipt;
      // Notifications retire old reads; only an exact live digest can authorize a hit.
      const cached = saved && sameOwner(saved, before) && jobs.every((j, i) => eligible[i] && this.cache.has(j.path));
      if (cached) {
        const after = await owner(this.root);
        const version = await currentVersion(this.root, signal);
        if (epoch === this.generation && saved === this.receipt && version === saved.version && sameOwner(before, after)) {
          for (const j of jobs) finish(j, Buffer.from(this.cache.get(j.path)!.bytes));
          return;
        }
      }
      const paths = jobs.map(j => j.path);
      const reply = await this.batch(paths, signal);
      if (reply.handled === true && Array.isArray(reply.rows) && reply.rows.length === jobs.length && typeof reply.version === "string"
        && reply.reference === before.reference && reply.commit === before.commit && /^[a-f0-9]{64}$/.test(reply.version)) {
        const rows = reply.rows.map((row, i) => decode(row, paths[i]!));
        const after = await owner(this.root);
        const version = await currentVersion(this.root, signal);
        if (epoch === this.generation && version === reply.version && sameOwner(before, after)) {
          if (!this.receipt || this.receipt.version !== version || !sameOwner(after, this.receipt)) {
            this.cache.clear();
            this.size = 0;
            this.receipt = { ...after, version };
          }
          jobs.forEach((j, i) => {
            const row = rows[i];
            if (!row || !eligible[i]) return;
            this.size -= this.cache.get(j.path)?.bytes.length ?? 0;
            this.cache.delete(j.path);
            if (this.size + row.bytes.length <= MAX_CACHED) {
              this.cache.set(j.path, row);
              this.size += row.bytes.length;
            }
            finish(j, Buffer.from(row.bytes));
          });
          jobs = jobs.filter((_, i) => !rows[i] || !eligible[i]);
        }
      }
    } catch { /* Ordinary reads retain the bridge's errors and support other repository layouts. */ }
    for (const j of jobs) {
      try {
        const epoch = this.generation;
        signal.throwIfAborted();
        let bytes = await this.single(j.path, signal);
        if (epoch !== this.generation) {
          const retry = this.generation;
          bytes = await this.single(j.path, signal);
          if (retry !== this.generation) throw Error("SCM changed during read");
        }
        signal.throwIfAborted();
        finish(j, bytes);
      } catch (error) {
        this.pending.delete(j.path);
        j.reject(error);
      }
    }
  }
}
