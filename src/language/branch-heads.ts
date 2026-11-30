import { constants, watchFile, unwatchFile } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

// HEAD and gitdir markers contain a single short line. Ignore malformed files and special devices.
async function readGitLine(path: string): Promise<string | undefined> {
  try {
    const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!(await handle.stat()).isFile()) return;
      const buffer = Buffer.alloc(8193);
      const { bytesRead } = await handle.read(buffer);
      if (bytesRead < buffer.length) return buffer.toString("utf8", 0, bytesRead).trimEnd();
    } finally { await handle.close(); }
  } catch { /* A checkout may replace the file between observations. */ }
  return;
}

/** Resolve only ancestors: analysis sources can belong to independent linked worktrees. */
async function headPath(root: string): Promise<string | undefined> {
  let directory = resolve(root);
  for (;;) {
    const marker = join(directory, ".git");
    try {
      const metadata = await stat(marker);
      if (metadata.isDirectory()) return join(await realpath(marker), "HEAD");
      if (!metadata.isFile()) return;
      const pointer = /^gitdir: (.+)$/.exec(await readGitLine(marker) ?? "")?.[1];
      if (!pointer) return;
      const gitdir = await realpath(resolve(directory, pointer)).catch(() => undefined);
      return gitdir && join(gitdir, "HEAD");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return;
    }
    const parent = dirname(directory);
    if (parent === directory) return;
    directory = parent;
  }
}

async function readHead(path: string): Promise<string | undefined> {
  const head = await readGitLine(path);
  if (head && (/^ref: refs\/\S+$/.test(head) || /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head))) return head;
  return;
}

/** Observe branch identity without depending on SCM extensions, Git processes or ref updates. */
export async function watchBranchHeads(roots: readonly string[], changed: () => void): Promise<{ dispose(): void }> {
  const found = await Promise.all([...new Set(roots)].map(headPath));
  const paths = [...new Set(found.filter((path): path is string => path !== undefined))];
  const readHeads = () => Promise.all(paths.map(readHead));
  const previous = await readHeads();
  let revision = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Sample all selected worktrees together: their stat callbacks can arrive in different poll cycles.
  async function compare(version: number): Promise<void> {
    const heads = await readHeads();
    if (disposed || version !== revision) return;
    let switched = false;
    heads.forEach((head, index) => {
      if (head === undefined) return;
      if (previous[index] !== undefined && previous[index] !== head) switched = true;
      previous[index] = head;
    });
    if (switched) changed();
  }
  function schedule(): void {
    if (disposed) return;
    const version = ++revision;
    clearTimeout(timer);
    timer = setTimeout(() => { void compare(version); }, 200);
    timer.unref();
  }
  for (const path of paths) watchFile(path, { persistent: false, interval: 500 }, schedule);
  if (paths.length) schedule(); // Recheck changes between the first read and watcher registration.
  return { dispose() {
    disposed = true;
    clearTimeout(timer);
    for (const path of paths) unwatchFile(path, schedule);
  } };
}
