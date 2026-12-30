export interface CacheStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const STORAGE_PREFIX = "nse-day-trader-cache:";
const memory = new Map<string, CacheEntry<unknown>>();
const pending = new Map<string, Promise<unknown>>();

function storage(): CacheStorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function read<T>(key: string, target: CacheStorageLike | null): CacheEntry<T> | null {
  const cached = memory.get(key) as CacheEntry<T> | undefined;
  if (cached && cached.expiresAt > Date.now()) return cached;

  if (!target) return null;
  try {
    const raw = target.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const entry = JSON.parse(raw) as CacheEntry<T>;
    if (typeof entry.expiresAt !== "number" || entry.expiresAt <= Date.now()) {
      target.removeItem(`${STORAGE_PREFIX}${key}`);
      return null;
    }
    memory.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

/**
 * Reuse a successful result for a short period, including across page reloads.
 * Pass `persist: false` for a large value that should stay in memory only.
 */
export function cached<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  options: { persist?: boolean } = {},
): Promise<T> {
  const target = options.persist === false ? null : storage();
  const hit = read<T>(key, target);
  if (hit) return Promise.resolve(hit.value);

  const existing = pending.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const request = load().then((value) => {
    const entry = { expiresAt: Date.now() + ttlMs, value };
    memory.set(key, entry);
    try {
      target?.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(entry));
    } catch {
      // Cache storage is optional; the fetched value remains usable in memory.
    }
    return value;
  });

  pending.set(key, request);
  void request.finally(() => pending.delete(key)).catch(() => undefined);
  return request;
}

/** Remove entries whose cache keys start with the supplied prefix. */
export function invalidateCache(prefix: string): void {
  for (const key of memory.keys()) {
    if (key.startsWith(prefix)) memory.delete(key);
  }

  const target = storage();
  if (!target) return;
  try {
    for (let index = target.length - 1; index >= 0; index--) {
      const key = target.key(index);
      if (key?.startsWith(STORAGE_PREFIX) && key.slice(STORAGE_PREFIX.length).startsWith(prefix)) {
        target.removeItem(key);
      }
    }
  } catch {
    // Cache invalidation must not break the operation that changed the data.
  }
}
