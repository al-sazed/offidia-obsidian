export type EditorReadyState = "loading" | "ready" | "failed";

type ReadyWaiter = (ready: boolean) => void;

/** Tracks hydration for one iframe generation; stale frames cannot authorize saves. */
export class EditorReadiness {
  private generation = 0;
  private state: EditorReadyState = "loading";
  private readonly waiters = new Set<ReadyWaiter>();

  begin(): number {
    this.settleWaiters(false);
    this.generation += 1;
    this.state = "loading";
    return this.generation;
  }

  markReady(generation: number): boolean {
    if (generation !== this.generation || this.state !== "loading") return false;
    this.state = "ready";
    this.settleWaiters(true);
    return true;
  }

  markFailed(generation: number): boolean {
    if (generation !== this.generation || this.state !== "loading") return false;
    this.state = "failed";
    this.settleWaiters(false);
    return true;
  }

  wait(generation: number, timeoutMs: number): Promise<boolean> {
    if (generation !== this.generation) return Promise.resolve(false);
    if (this.state === "ready") return Promise.resolve(true);
    if (this.state === "failed") return Promise.resolve(false);

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ready: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.waiters.delete(finish);
        resolve(ready);
      };
      const timer = setTimeout(() => finish(false), Math.max(0, timeoutMs));
      this.waiters.add(finish);
    });
  }

  private settleWaiters(ready: boolean): void {
    const pending = [...this.waiters];
    this.waiters.clear();
    for (const finish of pending) finish(ready);
  }
}
