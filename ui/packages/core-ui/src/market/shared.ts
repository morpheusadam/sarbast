interface Slot {
  at: number;
  job: Promise<unknown>;
}

const slots = new Map<string, Slot>();
const REUSE_MS = 4000;

/** Run `job` once for all widgets asking for the same group within a few seconds. */
export function shared<T>(key: string, job: () => Promise<T>): Promise<T> {
  const hit = slots.get(key);
  if (hit && Date.now() - hit.at < REUSE_MS) return hit.job as Promise<T>;
  const p = job();
  slots.set(key, { at: Date.now(), job: p });
  p.catch(() => slots.delete(key));
  return p;
}
