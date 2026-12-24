import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";
import { useRightPanelStore } from "~/rightPanelStore";

const useTaskTreeRevealStore = create<{ readonly byThreadKey: Record<string, number> }>(() => ({
  byThreadKey: {},
}));

export function taskTreeRowId(taskId: number): string {
  return `task-tree-row-${taskId}`;
}

/** Stable ref callback: a row scrolls into view once, when it becomes the located one. */
export function scrollLocatedTaskRowIntoView(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

/** Opens the thread's details card and marks one task in its task tree. */
export function revealTaskInTree(ref: ScopedThreadRef, taskId: number, view: Document) {
  useTaskTreeRevealStore.setState((state) => ({
    byThreadKey: { ...state.byThreadKey, [scopedThreadKey(ref)]: taskId },
  }));
  // The card moves this flag to its inline slot when it sits beside the chat.
  useRightPanelStore.getState().setThreadPanelOpen(ref, "popover", true);
  view.getElementById(taskTreeRowId(taskId))?.scrollIntoView({ block: "nearest" });
}

export function clearTaskTreeReveal(ref: ScopedThreadRef) {
  const key = scopedThreadKey(ref);
  useTaskTreeRevealStore.setState((state) => {
    if (!(key in state.byThreadKey)) return state;
    const { [key]: _cleared, ...rest } = state.byThreadKey;
    return { byThreadKey: rest };
  });
}

export function useLocatedTaskId(ref: ScopedThreadRef): number | null {
  return useTaskTreeRevealStore((state) => state.byThreadKey[scopedThreadKey(ref)] ?? null);
}
