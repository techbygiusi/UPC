import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 1.5.157: User settings and Portal settings save right away, without a Save button.
 * run(task, onError): the page has already shown the new value; task() stores it.
 * Tasks run one after another in click order. On an error onError(err) puts the old value back.
 * saved is true for a short moment after a successful save (short hint, no X).
 */
export function useLiveSave() {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const timer = useRef(null);
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const run = useCallback((task, onError) => {
    pending.current += 1;
    setSaving(true);
    setSaved(false);
    window.clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      try {
        await task();
        if (pending.current === 1) {
          setSaved(true);
          timer.current = window.setTimeout(() => setSaved(false), 2500);
        }
      } catch (err) {
        if (typeof onError === 'function') onError(err);
      } finally {
        pending.current -= 1;
        if (pending.current === 0) setSaving(false);
      }
    });
    return queue.current;
  }, []);
  return { run, saving, saved };
}
