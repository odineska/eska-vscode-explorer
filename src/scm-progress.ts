interface ProgressBatch {
  leases: Set<symbol>;
  timer: ReturnType<typeof setTimeout> | undefined;
  finish: (() => void) | undefined;
}

/** One delayed view indicator covers overlapping work and closes on every exit. */
export class ScmProgress {
  private batch: ProgressBatch | undefined;
  private disposed = false;

  constructor(private readonly show: (done: Promise<void>) => PromiseLike<unknown>, private readonly delay = 150) {}

  async run<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = this.begin(signal);
    try { return await action(); } finally { release(); }
  }

  private begin(signal?: AbortSignal): () => void {
    if (this.disposed || signal?.aborted) return () => {};
    if (!this.batch) {
      const batch: ProgressBatch = { leases: new Set(), timer: undefined, finish: undefined };
      batch.timer = setTimeout(() => {
        if (this.batch !== batch || !batch.leases.size) return;
        const done = new Promise<void>(resolve => { batch.finish = resolve; });
        // Presentation failure must never fail the repository operation.
        try { void Promise.resolve(this.show(done)).catch(() => {}); } catch { batch.finish?.(); }
      }, this.delay);
      this.batch = batch;
    }
    const batch = this.batch, lease = Symbol();
    batch.leases.add(lease);
    const release = () => {
      signal?.removeEventListener("abort", release);
      if (!batch.leases.delete(lease)) return;
      // An immediately superseding request can reuse the visible indicator.
      queueMicrotask(() => { if (this.batch === batch && !batch.leases.size) this.cancel(); });
    };
    signal?.addEventListener("abort", release, { once: true });
    return release;
  }

  cancel(): void {
    const batch = this.batch; this.batch = undefined;
    if (!batch) return;
    clearTimeout(batch.timer); batch.finish?.();
  }

  dispose(): void { this.disposed = true; this.cancel(); }
}
