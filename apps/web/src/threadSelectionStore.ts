import { create } from "zustand";

/** One drawn row. A thread can have two, such as one at the top and one in its project. */
export interface ThreadRow {
  readonly rowId: string;
  readonly threadKey: string;
}

export interface ThreadSelectionState {
  selectedThreadKeys: ReadonlySet<string>;
  /** The row a range starts from. */
  anchor: ThreadRow | null;
}

/**
 * The threads a range over drawn rows covers, each once. When either end is gone the range is only
 * the row it ends on: that thread's other row would widen it to rows nobody pointed at.
 */
export function threadKeysBetweenRows(
  rows: readonly ThreadRow[],
  fromRowId: string,
  target: ThreadRow,
): readonly string[] {
  const from = rows.findIndex((row) => row.rowId === fromRowId);
  const to = rows.findIndex((row) => row.rowId === target.rowId);
  if (from === -1 || to === -1) return [target.threadKey];
  const covered = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
  return [...new Set(covered.map((row) => row.threadKey))];
}

interface ThreadSelectionStore extends ThreadSelectionState {
  /** The open thread looks selected, so a new selection starts from it. */
  toggleThread: (row: ThreadRow, openThreadKey?: string | null) => void;
  /** `rows` are the drawn rows, top to bottom. */
  rangeSelectTo: (row: ThreadRow, rows: readonly ThreadRow[], openRow?: ThreadRow | null) => void;
  clearSelection: () => void;
  removeFromSelection: (threadKeys: readonly string[]) => void;
  hasSelection: () => boolean;
}

const EMPTY_SET = new Set<string>();

export function getThreadKeysToDeselectAfterDelete(
  selectedThreadKeys: readonly string[],
  deletedThreadKeys: ReadonlySet<string>,
  hasThread: (threadKey: string) => boolean,
): string[] {
  return selectedThreadKeys.filter((key) => deletedThreadKeys.has(key) || !hasThread(key));
}

export const useThreadSelectionStore = create<ThreadSelectionStore>((set, get) => ({
  selectedThreadKeys: EMPTY_SET,
  anchor: null,

  toggleThread: (row, openThreadKey = null) => {
    const { threadKey } = row;
    set((state) => {
      const next = new Set(state.selectedThreadKeys);
      if (next.size === 0 && openThreadKey !== null && openThreadKey !== threadKey) {
        next.add(openThreadKey);
        next.add(threadKey);
      } else if (next.has(threadKey)) {
        next.delete(threadKey);
      } else {
        next.add(threadKey);
      }
      const keptAnchor = state.anchor?.threadKey === threadKey ? null : state.anchor;
      return { selectedThreadKeys: next, anchor: next.has(threadKey) ? row : keptAnchor };
    });
  },

  rangeSelectTo: (row, rows, openRow = null) => {
    set((state) => {
      const start = state.selectedThreadKeys.size === 0 ? openRow : state.anchor;
      const anchor = rows.find((candidate) => candidate.rowId === start?.rowId) ?? row;
      return {
        selectedThreadKeys: new Set([
          ...state.selectedThreadKeys,
          ...(start === null ? [] : [start.threadKey]),
          ...threadKeysBetweenRows(rows, anchor.rowId, row),
        ]),
        anchor,
      };
    });
  },

  clearSelection: () => {
    const state = get();
    if (state.selectedThreadKeys.size === 0 && state.anchor === null) return;
    set({ selectedThreadKeys: EMPTY_SET, anchor: null });
  },

  removeFromSelection: (threadKeys) => {
    set((state) => {
      const toRemove = new Set(threadKeys);
      let changed = false;
      const next = new Set<string>();
      for (const key of state.selectedThreadKeys) {
        if (toRemove.has(key)) {
          changed = true;
        } else {
          next.add(key);
        }
      }
      if (!changed) return state;
      const anchor =
        state.anchor !== null && toRemove.has(state.anchor.threadKey) ? null : state.anchor;
      return { selectedThreadKeys: next, anchor };
    });
  },

  hasSelection: () => get().selectedThreadKeys.size > 0,
}));
