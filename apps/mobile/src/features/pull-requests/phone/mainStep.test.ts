import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { expect, it } from "vite-plus/test";

import { mainStepOf } from "./mainStep";

const ready = {
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  checks: [{ name: "test", status: "success" }],
} as unknown as PullRequestDetail;
const checked = (status: "failure" | "pending"): PullRequestDetail => ({
  ...ready,
  checks: [{ name: "test", status, description: null, url: null }],
});
const failing = checked("failure");
const running = checked("pending");
const usual = {
  pr: ready,
  stage: null,
  working: false,
  connected: true,
  canBringBack: false,
  canMerge: true,
  lacking: false,
  canAsk: true,
  canContinue: true,
} satisfies Parameters<typeof mainStepOf>[0];

it.each([
  ["merges what lacks nothing", {}, "merge"],
  ["takes a merge back before anything else", { stage: "holding", connected: false }, "undo"],
  ["does not merge while a line is down", { connected: false }, "offline"],
  ["has an agent fix a failed check", { pr: failing, lacking: true }, "fix"],
  [
    "never offers to merge past a failed check itself",
    { pr: failing, lacking: true, canAsk: false, canContinue: false },
    "nothing",
  ],
  [
    "has conflicts resolved before checks",
    { pr: { ...failing, mergeability: "conflicting" }, canMerge: false, lacking: true },
    "resolve-conflicts",
  ],
  ["waits for running checks", { pr: running, lacking: true }, "wait-for-checks"],
  ["goes on with the work while a review is missing", { lacking: true }, "continue"],
  ["marks a draft ready", { pr: { ...ready, isDraft: true }, canBringBack: true }, "bring-back"],
] as const)("%s", (_name, given, step) => {
  expect(mainStepOf({ ...usual, ...given } as typeof usual)).toBe(step);
});
