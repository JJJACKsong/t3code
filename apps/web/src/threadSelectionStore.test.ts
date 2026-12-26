import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useThreadSelectionStore } from "./threadSelectionStore";

const THREAD_A = ThreadId.make("thread-a");
const THREAD_B = ThreadId.make("thread-b");
const THREAD_C = ThreadId.make("thread-c");
const THREAD_D = ThreadId.make("thread-d");
const THREAD_E = ThreadId.make("thread-e");

const row = (threadKey: ThreadId) => ({ rowId: threadKey, threadKey });
const ROW_A = row(THREAD_A);
const ROW_B = row(THREAD_B);
const ROW_C = row(THREAD_C);
const ROW_D = row(THREAD_D);
const ROW_E = row(THREAD_E);
const ROWS = [ROW_A, ROW_B, ROW_C, ROW_D, ROW_E];

describe("threadSelectionStore", () => {
  beforeEach(() => {
    useThreadSelectionStore.getState().clearSelection();
  });

  describe("starting from the open thread", () => {
    it("Cmd-click and Shift-click select the same threads", () => {
      const store = useThreadSelectionStore.getState();
      store.toggleThread(ROW_C, THREAD_B);
      store.toggleThread(ROW_D, THREAD_B);
      const toggled = [...useThreadSelectionStore.getState().selectedThreadKeys].toSorted();

      store.clearSelection();
      store.rangeSelectTo(ROW_D, ROWS, ROW_B);
      const ranged = [...useThreadSelectionStore.getState().selectedThreadKeys].toSorted();

      expect(toggled).toEqual([THREAD_B, THREAD_C, THREAD_D]);
      expect(ranged).toEqual(toggled);
    });
  });

  describe("rangeSelectTo", () => {
    it("preserves previously selected threads outside the range", () => {
      const store = useThreadSelectionStore.getState();
      store.toggleThread(ROW_A);
      store.toggleThread(ROW_B);

      store.rangeSelectTo(ROW_D, ROWS);

      const state = useThreadSelectionStore.getState();
      expect(state.selectedThreadKeys.has(THREAD_A)).toBe(true);
      expect(state.selectedThreadKeys.has(THREAD_B)).toBe(true);
      expect(state.selectedThreadKeys.has(THREAD_C)).toBe(true);
      expect(state.selectedThreadKeys.has(THREAD_D)).toBe(true);
      expect(state.selectedThreadKeys.size).toBe(4);
    });

    it("does not reselect a thread that Cmd-click deselected", () => {
      const store = useThreadSelectionStore.getState();
      store.toggleThread(ROW_E, THREAD_A);
      store.toggleThread(ROW_E, THREAD_A);

      store.rangeSelectTo(ROW_C, ROWS, ROW_A);

      expect([...useThreadSelectionStore.getState().selectedThreadKeys].toSorted()).toEqual([
        THREAD_A,
        THREAD_C,
      ]);
    });
  });
});
