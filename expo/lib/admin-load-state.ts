export interface LoadSource {
  loading: boolean;
  failed: boolean;
  reload: () => void;
}

export interface CombinedLoadState {
  loading: boolean;
  failed: boolean;
  blocked: boolean;
}

/** Combines one or more load sources (such as a local `useLoad` and `useAdmin`) into a single status. */
export function combineLoadState(
  ...sources: ReadonlyArray<Pick<LoadSource, "loading" | "failed">>
): CombinedLoadState {
  const loading = sources.some((source) => source.loading);
  const failed = sources.some((source) => source.failed);
  return {
    loading,
    failed,
    blocked: loading || failed,
  };
}

/** Calls `reload` on every source currently in a failed state and returns how many sources were retried. */
export function retryFailedSources(
  ...sources: ReadonlyArray<Pick<LoadSource, "failed" | "reload">>
): number {
  let retried = 0;
  for (const source of sources) {
    if (source.failed) {
      source.reload();
      retried += 1;
    }
  }
  return retried;
}
