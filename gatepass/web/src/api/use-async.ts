import { useCallback, useEffect, useState } from 'react';

export type AsyncState<T> =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'success'; data: T };

/** Runs `load` on mount and whenever it changes. Wrap `load` in useCallback. */
export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    load(ctrl.signal).then(
      (data) => { if (!ctrl.signal.aborted) setState({ status: 'success', data }); },
      (error: unknown) => { if (!ctrl.signal.aborted) setState({ status: 'error', error: error instanceof Error ? error : new Error(String(error)) }); },
    );
    return () => ctrl.abort();
  }, [load, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { state, reload };
}
