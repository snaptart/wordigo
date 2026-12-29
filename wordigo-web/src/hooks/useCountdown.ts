import { useEffect, useRef, useState } from 'react';

/**
 * The app's one timer: how many seconds are left until a moment on this
 * device's clock.
 *
 * It is for display only. The server keeps the real clock for a timed game
 * and refuses answers after time is up; this just shows the player how long
 * they have, and tells the screen when to ask the server for the results.
 *
 * Returns null when there is no deadline. `onZero` is called once when the
 * deadline passes (straight away, if it already has).
 */
export function useCountdown(deadline: number | null, onZero?: () => void, tickMs: number = 250): number | null {
  const [now, setNow] = useState(() => Date.now());
  const zeroCalledFor = useRef<number | null>(null);
  const onZeroRef = useRef(onZero);

  useEffect(() => {
    onZeroRef.current = onZero;
  });

  useEffect(() => {
    if (deadline === null) return;

    const tick = () => {
      const current = Date.now();
      setNow(current);

      if (current >= deadline && zeroCalledFor.current !== deadline) {
        zeroCalledFor.current = deadline;
        onZeroRef.current?.();
      }
    };

    tick();
    const interval = window.setInterval(tick, tickMs);
    return () => window.clearInterval(interval);
  }, [deadline, tickMs]);

  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** "2:05" for 125 seconds. */
export function formatClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

/** "5 h 12 min" for a long wait, "12 min" or "40 s" for a short one. */
export function formatWait(seconds: number): string {
  if (seconds >= 3600) {
    return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  }
  if (seconds >= 60) return `${Math.floor(seconds / 60)} min`;
  return `${seconds} s`;
}
