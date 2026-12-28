import { describe, expect, it } from "vite-plus/test";

import { mergeLacks, mergeProblems, type MergeSubject } from "./mergeStanding";

const ready: MergeSubject = {
  provider: "github",
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  headSha: "a",
  checks: [{ name: "test", status: "success" }],
  capabilities: { actions: ["merge"], mergeMethods: ["squash"] },
  viewerPermissions: { actions: ["merge"] },
  mergeCapabilities: { merge: true, squash: true, rebase: true },
} as unknown as MergeSubject;
const online = { connected: true, canWrite: true };
const checks = (...statuses: ReadonlyArray<MergeSubject["checks"][number]["status"]>) =>
  statuses.map((status, index) => ({
    name: `check ${index}`,
    status,
  })) as unknown as MergeSubject["checks"];

describe("mergeLacks", () => {
  it("lets a press merge only what has passed everything", () => {
    expect(mergeLacks(ready, online)).toBeNull();
    expect(
      mergeLacks({ ...ready, checks: checks("success", "skipped", "neutral") }, online),
    ).toBeNull();
    expect(mergeLacks({ ...ready, checks: [] }, online)).toBeNull();
  });

  it.each([
    ["offline", ready, { connected: false, canWrite: true }, "Reconnect to merge."],
    ["a failed check", { checks: checks("success", "failure") }, online, "1 check failing"],
    ["a running check", { checks: checks("success", "pending") }, online, "Checks running"],
    ["held-back runs", { workflowApprovalsRequired: 1 }, online, "Checks need attention"],
    ["asked-for changes", { reviewDecision: "changes-requested" }, online, "Changes requested"],
    ["a missing review", { reviewDecision: "review-required" }, online, "Review required"],
    [
      "an unnamed commit",
      { headSha: undefined },
      online,
      "Its latest commit could not be read, so it can't be merged.",
    ],
  ] as const)("names %s", (_name, change, connection, text) => {
    expect(mergeLacks({ ...ready, ...change } as MergeSubject, connection)).toBe(text);
  });

  it("names a running check next to a failed one", () => {
    const pr = { ...ready, checks: checks("pending", "failure", "action-required") };
    expect(mergeProblems(pr, online).map((problem) => problem.text)).toEqual([
      "1 check failing",
      "Checks need attention",
      "Checks running",
    ]);
  });
});
