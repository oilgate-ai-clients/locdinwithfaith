import { useCallback, useEffect, useState } from "react";

/** Runs a read, and again on `reload`; `failed` is for the screen's own plain message and Retry. */
export function useLoad<T>(
  load: () => Promise<T>,
  deps: readonly unknown[],
): {
  data: T | undefined;
  loading: boolean;
  failed: boolean;
  reload: () => void;
  setData: (next: T | ((prev: T | undefined) => T | undefined)) => void;
} {
  const [data, setData] = useState<T | undefined>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setFailed(false);
    load()
      .then((next) => {
        if (!live) return;
        setData(next);
        setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setFailed(true);
        setLoading(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, loading, failed, reload, setData };
}
