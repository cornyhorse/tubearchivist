import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './APIClient';

type Answer<T> = { key: unknown; data?: T; error?: ApiError };

type LoadOptions = {
  /** what the data is about: when it changes, the old data isn't shown while the new loads */
  key?: string | null;
  /** load again when this changes too */
  again?: unknown;
};

/**
 * Load something for a page. `load` comes from useCallback; a new one is a new
 * question, and answers to an older question are dropped. What was loaded stays
 * while it loads again.
 */
const useLoad = <T>(load: () => Promise<T>, { key = null, again }: LoadOptions = {}) => {
  const [answer, setAnswer] = useState<Answer<T>>();
  const [round, setRound] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    let current = true;
    busy.current = true;
    load().then(
      data => {
        if (!current) return;
        busy.current = false;
        setAnswer({ key, data });
      },
      error => {
        if (!current) return;
        busy.current = false;
        console.error('could not load', error);
        setAnswer(old => ({ key, data: old?.key === key ? old.data : undefined, error }));
      },
    );
    return () => {
      current = false;
    };
  }, [load, key, again, round]);

  const reload = useCallback(() => setRound(count => count + 1), []);
  /** reload for a timer: a slow answer is waited for, not dropped */
  const poll = useCallback(() => {
    if (!busy.current) reload();
  }, [reload]);

  const mine = answer?.key === key ? answer : undefined;
  return { data: mine?.data, error: mine?.error, reload, poll };
};

export default useLoad;
