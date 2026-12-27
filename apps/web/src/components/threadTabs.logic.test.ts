import { RunId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../test-fixtures";
import { moveTab, neighborTab, tabSignal } from "./threadTabs.logic";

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
