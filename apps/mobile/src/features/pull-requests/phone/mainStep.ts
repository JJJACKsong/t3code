import {
  pullRequestChecksStateOf,
  pullRequestStanding,
} from "@t3tools/client-runtime/pull-request-standing";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";

import type { MergeStage } from "../mergeHold";

/** The one thing the button at the bottom of a pull request does, or why it waits. */
export type MainStep =
  | "undo"
  | "sending"
  | "checking"
  | "merged"
  | "queued"
  | "working"
  | "offline"
  /** Marks a draft ready or opens a closed one again. */
  | "bring-back"
  | "merge"
  | "resolve-conflicts"
  | "fix"
  | "wait-for-checks"
  | "continue"
  | "nothing";

export function mainStepOf(input: {
  readonly pr: PullRequestDetail;
  readonly stage: MergeStage | null;
  readonly working: boolean;
  readonly connected: boolean;
  readonly canBringBack: boolean;
  readonly canMerge: boolean;
  /** Something is missing before one press may merge it. */
  readonly lacking: boolean;
  /** An agent can be asked, or its conversation opened. */
  readonly canAsk: boolean;
  readonly canContinue: boolean;
}): MainStep {
  const { pr, stage } = input;
  if (stage !== null) return stage === "holding" ? "undo" : stage;
  if (input.working) return "working";
  if (!input.connected) return "offline";
  if (input.canBringBack) return "bring-back";
  const standing = pullRequestStanding({ ...pr, checksState: pullRequestChecksStateOf(pr.checks) });
  if (standing === "conflicting" && input.canAsk) return "resolve-conflicts";
  if ((standing === "failing" || standing === "changes-requested") && input.canAsk) return "fix";
  if (standing === "running") return "wait-for-checks";
  if (input.canMerge && !input.lacking) return "merge";
  return input.canContinue ? "continue" : "nothing";
}
