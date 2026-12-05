'use client';
// A button's command (#211): busy while it runs, and its refusal kept to show beside it. An
// unexpected failure (network, 5xx, a bug) goes to the page's Snackbar instead.
import { useCallback, useState } from 'react';
import { isUnexpected, reportFailure } from './notices';

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = useCallback(async <T>(command: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      return await command();
    } catch (failure) {
      if (isUnexpected(failure)) reportFailure(failure);
      else setError((failure as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}
