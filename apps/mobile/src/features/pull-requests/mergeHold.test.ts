import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../state/atom-registry";
import { holdMerge, MERGE_UNDO_MS, mergeHoldsAtom, undoMerge } from "./mergeHold";

let nextKey = 0;
/** A merge of the commit `a`, with the pull request as the phone and the machine have it. */
function merge(options: { readonly answer?: Promise<string | null> } = {}) {
  const key = `mac:example/shop#${++nextKey}`;
  const state = { head: "a", sent: 0 };
  const press = () =>
    holdMerge({
      key,
      headSha: "a",
      headNow: () => state.head,
      send: () => {
        state.sent += 1;
        return options.answer ?? Promise.resolve(null);
      },
    });
  return { key, state, press, hold: () => appAtomRegistry.get(mergeHoldsAtom).get(key) };
}

describe("holdMerge", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("merges once the moment to take it back is over, however often it is pressed", async () => {
    const pr = merge();
    pr.press();
    pr.press();
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS - 1);
    pr.press();
    expect(pr.state.sent).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    pr.press();
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS);
    expect(pr.state.sent).toBe(1);
    expect(pr.hold()).toEqual({ phase: "merged" });
  });

  it("sends nothing after it was taken back, and can be pressed again", async () => {
    const pr = merge();
    pr.press();
    undoMerge(pr.key);
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS);
    expect(pr.state.sent).toBe(0);
    expect(pr.hold()).toBeUndefined();
    pr.press();
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS);
    expect(pr.state.sent).toBe(1);
  });

  it("drops the merge when a commit came in after the press", async () => {
    const pr = merge();
    pr.press();
    pr.state.head = "b";
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS);
    expect(pr.state.sent).toBe(0);
    expect(pr.hold()).toEqual({ phase: "dropped", why: "moved" });
  });

  it("does not merge when the phone wakes up long after the press", async () => {
    const pr = merge();
    pr.press();
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS);
    expect(pr.state.sent).toBe(0);
    expect(pr.hold()).toEqual({ phase: "dropped", why: "left" });
  });

  it("cannot be taken back or repeated on its way, and says why it failed", async () => {
    let answer!: (message: string | null) => void;
    const pr = merge({ answer: new Promise((resolve) => (answer = resolve)) });
    pr.press();
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS);
    undoMerge(pr.key);
    pr.press();
    expect(pr.hold()).toEqual({ phase: "sending" });
    answer("The branch is protected.");
    await vi.advanceTimersByTimeAsync(MERGE_UNDO_MS);
    expect(pr.state.sent).toBe(1);
    expect(pr.hold()).toEqual({ phase: "failed", message: "The branch is protected." });
  });
});
