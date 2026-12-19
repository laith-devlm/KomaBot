export interface AddressPublishGate {
  install(): void;
  flush(): void;
  discard(): void;
}

export interface AddressCommitDeps {
  store: { deferPublishing(): AddressPublishGate };
  queue?: () => AddressPublishGate;
  run<T>(key: string, work: () => T): T;
}

export interface AddressCommit {
  commit<T>(key: string, work: () => T): T;
  /** Run once the current commit publishes; immediately when no commit is active. */
  after(action: () => void): void;
}

/** One admission write: the caller's receipt and rows commit first, then the store and queue publish what that
 * commit made true. A rolled-back outer transaction discards both, so no ghost row, event, stop or cancellation
 * outlives it. */
export function createAddressCommit(deps: AddressCommitDeps): AddressCommit {
  let pending: Array<() => void> | null = null;
  let depth = 0;
  const commit = <T>(key: string, work: () => T): T => {
    const outer = depth === 0;
    if (outer) pending = [];
    depth += 1;
    const store = outer ? deps.store.deferPublishing() : null;
    const queue = outer && deps.queue ? deps.queue() : null;
    let result: T;
    try {
      result = deps.run(key, work);
    } catch (error) {
      if (outer) {
        store?.discard();
        queue?.discard();
        pending = null;
      }
      throw error;
    } finally {
      depth -= 1;
    }
    if (!outer) return result;
    const actions = pending ?? [];
    pending = null;
    store?.install();
    queue?.install();
    store?.flush();
    queue?.flush();
    let failure: unknown;
    for (const action of actions) {
      try {
        action();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
    return result;
  };
  const after = (action: () => void): void => {
    if (pending) pending.push(action);
    else action();
  };
  return { commit, after };
}
