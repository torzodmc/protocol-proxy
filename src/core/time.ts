export interface MonotonicClock {
  /** Milliseconds since an arbitrary monotonic epoch. */
  now(): number;
  /** Milliseconds since this clock was created. */
  elapsed(): number;
}

export function createMonotonicClock(now: () => number = () => performance.now()): MonotonicClock {
  const startedAt = now();
  return {
    now,
    elapsed: () => Math.max(0, Math.round(now() - startedAt)),
  };
}

export function isoNow(): string {
  return new Date().toISOString();
}
