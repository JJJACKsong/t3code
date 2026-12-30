import { RunId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../test-fixtures";
import {
  becameArchived,
  moveTab,
  neighborTab,
  tabSignal,
  threadTabShortcut,
} from "./threadTabs.logic";

const before = "2026-03-01T10:00:00Z";
const after = "2026-03-01T10:01:00Z";
const completed = makeThreadFixture({
  runtime: null,
  remoteWorking: false,
  lastVisitedAt: before,
  latestRun: {
    runId: RunId.make("run"),
    status: "completed",
    requestedAt: before,
    startedAt: before,
    completedAt: after,
    assistantMessageId: null,
  },
});
describe("thread tabs", () => {
  it("prioritizes requests over prior results, even in the active tab", () => {
    expect(tabSignal({ ...completed, hasPendingApprovals: true }, true)).toBe("attention");
    expect(tabSignal({ ...completed, hasPendingUserInput: true }, false)).toBe("attention");
    expect(tabSignal({ ...completed, pendingSubagentRequest: "user_input" }, false)).toBe(
      "attention",
    );
  });
  it("lights only an unseen successful background result", () => {
    expect(tabSignal(completed, false)).toBe("finished");
    expect(tabSignal(completed, true)).toBe("idle");
    expect(tabSignal({ ...completed, lastVisitedAt: after }, false)).toBe("idle");
    expect(tabSignal({ ...completed, remoteWorking: true }, false)).toBe("running");
    expect(tabSignal({ ...completed, latestRun: null }, false)).toBe("idle");
    expect(tabSignal({ ...completed, settledOverride: "settled" }, false)).toBe("idle");
  });
  it("keeps identical thread ids on different machines separate when moving or closing", () => {
    const keys = ["a:t", "b:t", "a:x"];
    expect(moveTab(keys, "a:t", "b:t")).toEqual(["b:t", "a:t", "a:x"]);
    expect(moveTab(keys, "missing", "a:t")).toBe(keys);
    expect(neighborTab(keys, "b:t")).toBe("a:x");
    expect(neighborTab(keys, "a:x")).toBe("b:t");
    expect(neighborTab(["a:t"], "a:t")).toBeUndefined();
  });
});

describe("thread tab shortcuts", () => {
  const alt = {
    altKey: true,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
    key: "1",
    code: "Digit1",
    isComposing: false,
    keyCode: 49,
  };
  it("maps the first nine positions and ignores zero", () => {
    for (let n = 1; n <= 9; n++) {
      expect(threadTabShortcut({ ...alt, key: String(n), code: "Digit" + n })).toBe(n - 1);
    }
    expect(threadTabShortcut({ ...alt, key: "0", code: "Digit0" })).toBeNull();
    expect(threadTabShortcut({ ...alt, key: "End", code: "Numpad1" })).toBe(0);
  });
  it("closes only with plain Ctrl+W and leaves IME and AltGr alone", () => {
    const close = { ...alt, altKey: false, ctrlKey: true, key: "w", code: "KeyW" };
    expect(threadTabShortcut(close)).toBe("close");
    expect(threadTabShortcut({ ...close, key: "W" })).toBe("close");
    expect(threadTabShortcut({ ...close, shiftKey: true })).toBeNull();
    expect(threadTabShortcut({ ...alt, ctrlKey: true })).toBeNull();
    expect(threadTabShortcut({ ...alt, isComposing: true })).toBeNull();
    expect(threadTabShortcut({ ...close, keyCode: 229 })).toBeNull();
    expect(threadTabShortcut({ ...alt, altKey: false })).toBeNull();
  });
});

it("only closes a previously active tab and preserves an archive visit", () => {
  expect(becameArchived(false, true)).toBe(true);
  expect(becameArchived(false, null)).toBe(false);
  expect(becameArchived(null, true)).toBe(false);
  expect(becameArchived(true, true)).toBe(false);
});
