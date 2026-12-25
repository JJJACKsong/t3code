import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";
import { useRightPanelStore } from "~/rightPanelStore";

const useTaskTreeRevealStore = create<{ readonly byThreadKey: Record<string, number> }>(() => ({
  byThreadKey: {},
}));

/** Opens the thread's details card and marks one task in its task card panel. */
export function revealTaskInTree(ref: ScopedThreadRef, taskId: number, view: Document) {
  useTaskTreeRevealStore.setState((state) => ({
    byThreadKey: { ...state.byThreadKey, [scopedThreadKey(ref)]: taskId },
  }));
  // The card moves this flag to its inline slot when it sits beside the chat.
  useRightPanelStore.getState().setThreadPanelOpen(ref, "popover", true);
  view.getElementById(`task-tree-row-${taskId}`)?.scrollIntoView({ block: "nearest" });
}

export function useLocatedTaskId(ref: ScopedThreadRef): number | null {
  return useTaskTreeRevealStore((state) => state.byThreadKey[scopedThreadKey(ref)] ?? null);
}
