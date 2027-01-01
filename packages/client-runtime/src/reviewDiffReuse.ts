import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

export interface ReviewDiffCache<Diff> {
  /** The kept diff while its text and locale are unchanged, otherwise what `parse` returns. */
  readonly getOrParse: (input: {
    readonly key: string;
    readonly text: string | null | undefined;
    readonly locale: string;
    readonly parse: () => Diff;
  }) => Diff;
  readonly clear: () => void;
}

/**
 * Keeps recently shown diffs parsed. Native diff rows and word highlights are cached on the parsed
 * object, so returning the same object keeps those too.
 */
export function createReviewDiffCache<Diff>(options: {
  readonly empty: Diff;
  readonly maxDiffs: number;
  /** Bounds the source text of all kept diffs together. A longer diff is never kept. */
  readonly maxCharacters: number;
}): ReviewDiffCache<Diff> {
  // Least recently used first.
  const kept = new Map<
    string,
    { readonly text: string; readonly locale: string; readonly diff: Diff }
  >();
  let characters = 0;
  const remove = (key: string) => {
    characters -= kept.get(key)?.text.length ?? 0;
    kept.delete(key);
  };

  return {
    getOrParse: ({ key, text, locale, parse }) => {
      // A section has no text while it loads again; its kept diff may still match what arrives.
      if (!text) return options.empty;
      const previous = kept.get(key);
      const entry =
        previous?.text === text && previous.locale === locale
          ? previous
          : { text, locale, diff: parse() };
      remove(key);
      if (text.length > options.maxCharacters) return entry.diff;
      kept.set(key, entry);
      characters += text.length;
      for (const oldest of kept.keys()) {
        if (kept.size <= options.maxDiffs && characters <= options.maxCharacters) break;
        remove(oldest);
      }
      return entry.diff;
    },
    clear: () => {
      kept.clear();
      characters = 0;
    },
  };
}

/**
 * Remembers the last result of applying a preview's metadata to each parsed diff. `version`
 * identifies the file totals: the server's `diffHash` covers them, so they are not compared.
 */
export function createReviewMetadataCache<Diff extends object>() {
  const applied = new WeakMap<
    Diff,
    { readonly version: unknown; readonly notice: string | null; readonly result: Diff }
  >();
  return (diff: Diff, version: unknown, notice: string | null, apply: () => Diff): Diff => {
    const previous = applied.get(diff);
    if (previous && previous.version === version && previous.notice === notice) {
      return previous.result;
    }
    const result = apply();
    applied.set(diff, { version, notice, result });
    return result;
  };
}

/** One LRU across turn and worktree sections. A live query owns any text too large to retain. */
export function createReviewSourceCache<Value>(maxBytes: number, notify: (group: string) => void) {
  type Entry = {
    environmentId: EnvironmentId;
    group: string;
    section: string;
    bytes: number;
  };
  const entries = new Map<string, Entry>();
  const groups = new Map<string, Map<string, Value>>();
  const readers = new Map<string, number>();
  let bytes = 0;
  const keyOf = (group: string, section: string) => JSON.stringify([group, section]);
  const remove = (key: string, entry: Entry) => {
    bytes -= entry.bytes;
    entries.delete(key);
    const group = groups.get(entry.group)!;
    group.delete(entry.section);
    if (!group.size) groups.delete(entry.group);
  };
  return {
    read: (group: string): ReadonlyMap<string, Value> | undefined => groups.get(group),
    watch(group: string, section: string) {
      const key = keyOf(group, section);
      const entry = entries.get(key);
      if (entry) {
        entries.delete(key);
        entries.set(key, entry);
      }
      readers.set(key, (readers.get(key) ?? 0) + 1);
      return () => {
        const count = readers.get(key) ?? 0;
        if (count <= 1) readers.delete(key);
        else readers.set(key, count - 1);
      };
    },
    write(
      environmentId: EnvironmentId,
      group: string,
      section: string,
      value: Value | null,
      characters: number,
    ) {
      const key = keyOf(group, section);
      const previous = entries.get(key);
      if (previous) remove(key, previous);
      const changed = new Set<string>();
      // Charge two bytes per UTF-16 code unit, and bound empty/metadata-only answers too.
      const size = characters * 2;
      if (value !== null && size <= maxBytes) {
        for (const [oldKey, entry] of entries) {
          if (bytes + size <= maxBytes && entries.size < 512) break;
          if (readers.has(oldKey)) continue;
          remove(oldKey, entry);
          changed.add(entry.group);
        }
        if (bytes + size <= maxBytes && entries.size < 512) {
          const sections = groups.get(group) ?? new Map<string, Value>();
          sections.set(section, value);
          groups.set(group, sections);
          entries.set(key, { environmentId, group, section, bytes: size });
          bytes += size;
          changed.add(group);
        }
      }
      if (previous) changed.add(group);
      for (const id of changed) notify(id);
    },
    clear(environmentId?: EnvironmentId) {
      const changed = new Set<string>();
      for (const [key, entry] of entries) {
        if (environmentId !== undefined && entry.environmentId !== environmentId) continue;
        remove(key, entry);
        changed.add(entry.group);
      }
      for (const group of changed) notify(group);
    },
  };
}
