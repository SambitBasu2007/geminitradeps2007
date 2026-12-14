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
/** One entry larger than this is kept in memory only. */
const MAX_ENTRY_CHARS = 200_000;
/** The whole session-storage mirror stays under about 2 MB. */
const MAX_TOTAL_CHARS = 2_000_000;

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

/** Drop the oldest mirrored entries until the mirror fits the size budget. */
function trim(target: CacheStorageLike, incoming: number): void {
  try {
    const entries: Array<{ key: string; expiresAt: number; size: number }> = [];
    let total = 0;
    for (let index = 0; index < target.length; index++) {
      const key = target.key(index);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      const raw = target.getItem(key);
      if (!raw) continue;
      const size = raw.length;
      total += size;
      let expiresAt = Number.MAX_SAFE_INTEGER;
      try {
        const parsed = JSON.parse(raw) as { expiresAt?: unknown };
        if (typeof parsed.expiresAt === "number") expiresAt = parsed.expiresAt;
      } catch {
        expiresAt = 0;
      }
      entries.push({ key, expiresAt, size });
    }

    entries.sort((a, b) => a.expiresAt - b.expiresAt);
    for (const entry of entries) {
      if (total + incoming <= MAX_TOTAL_CHARS) break;
      target.removeItem(entry.key);
      total -= entry.size;
    }
  } catch {
    // Cache trimming is optional; the fetched value remains usable in memory.
  }
}

/**
 * Reuse a successful result for a short period. `persist: false` keeps the
 * value in memory only, so a page reload always reads the server again.
 */
export function cached<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  opts: { persist?: boolean } = {},
): Promise<T> {
  const target = opts.persist === false ? null : storage();
  const hit = read<T>(key, target);
  if (hit) return Promise.resolve(hit.value);

  const existing = pending.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const request = load().then((value) => {
    const entry = { expiresAt: Date.now() + ttlMs, value };
    memory.set(key, entry);
    if (!target) return value;
    try {
      const serialized = JSON.stringify(entry);
      if (serialized.length <= MAX_ENTRY_CHARS) {
        trim(target, serialized.length);
        target.setItem(`${STORAGE_PREFIX}${key}`, serialized);
      }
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
