'use client';
// ZP-1153: load one record for the active selection and keep it tied to that selection. A slow answer for an older
// selection (Monday's day, the previous report tab, the previous product) never replaces the record, the error or
// the loading state of the newer one. `record` is null until the record for exactly `key` has loaded, so a screen
// that prints, saves or signs off from `record` can only ever use the one the owner is looking at.
import { useCallback, useEffect, useRef, useState } from 'react';
import { LatestRequest, errorMessage, isAbort } from '@/lib/latest-request';

export interface LatestRecord<T> {
  /** The record for `key`, or null while it loads or after it failed. */
  record: T | null;
  /** True while the record for `key` is loading. */
  loading: boolean;
  /** Why the record for `key` failed to load, or ''. */
  error: string;
  /** Load the record for `key` again, showing the loading state. */
  reload: () => void;
  /** Load the record for `key` again in the background: the current record stays on screen until the new one is in. */
  refresh: () => void;
  /** Replace the record for `key` (with what a save returned). Ignored once the selection moved on. */
  replace: (forKey: string, next: T) => void;
}

/**
 * key: what is selected, for example JSON.stringify(['cash', '2026-12-14']); null loads nothing (no day yet).
 * load: fetch the record for that key, honouring the signal.
 */
export function useLatestRecord<T>(
  key: string | null,
  load: (key: string, signal: AbortSignal) => Promise<T>,
  fallbackError: string,
  hooks: {
    /** The record for the active key arrived: fill the form from it. */
    onLoad?: (record: T) => void;
    /** The active key failed to load: clear the form so nothing of the previous selection stays. */
    onFail?: () => void;
  } = {},
): LatestRecord<T> {
  const latest = useRef(new LatestRequest());
  const loadRef = useRef(load);
  const hooksRef = useRef(hooks);
  useEffect(() => {
    loadRef.current = load;
    hooksRef.current = hooks;
  });
  const [state, setState] = useState<{ key: string | null; record: T | null; loading: boolean; error: string }>({ key: null, record: null, loading: key !== null, error: '' });
  const [attempt, setAttempt] = useState(0);

  // A new key needs no "loading" write here: until its record arrives, state.key differs from key, which reads as loading.
  useEffect(() => {
    const requests = latest.current;
    if (key === null) {
      requests.cancel();
      return;
    }
    const ticket = requests.start(key);
    loadRef.current(key, ticket.signal).then(
      (record) => {
        if (!requests.isCurrent(ticket)) return;
        setState({ key, record, loading: false, error: '' });
        hooksRef.current.onLoad?.(record);
      },
      (err: unknown) => {
        if (!requests.isCurrent(ticket) || isAbort(err)) return;
        setState({ key, record: null, loading: false, error: errorMessage(err, fallbackError) });
        hooksRef.current.onFail?.();
      },
    );
    return () => requests.cancel();
  }, [key, attempt, fallbackError]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, record: null, loading: true, error: '' }));
    setAttempt((n) => n + 1);
  }, []);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const replace = useCallback((forKey: string, next: T) => {
    setState((s) => (s.key === forKey && forKey === key ? { ...s, record: next, error: '' } : s));
  }, [key]);

  const current = state.key === key;
  return {
    record: current ? state.record : null,
    loading: key !== null && (!current || state.loading),
    error: current ? state.error : '',
    reload,
    refresh,
    replace,
  };
}
