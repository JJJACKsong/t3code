/** A large miss must not evict the entire working set only to be evicted itself. */
export function makeWeightedCache<A>(maxEntries: number, maxWeight: number) {
  const entries = new Map<string, { value: A; weight: number }>();
  let total = 0;
  const remove = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    total -= entry.weight;
    entries.delete(key);
  };
  return {
    get(key: string) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key: string, value: A, weight: number) {
      remove(key);
      if (weight > maxWeight) return;
      entries.set(key, { value, weight });
      total += weight;
      for (const oldest of entries.keys()) {
        if (total <= maxWeight && entries.size <= maxEntries) break;
        remove(oldest);
      }
    },
    removeWhere(predicate: (value: A, key: string) => boolean) {
      for (const [key, { value }] of entries) if (predicate(value, key)) remove(key);
    },
  };
}
