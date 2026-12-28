import type { PullRequestActionSubject } from "@t3tools/client-runtime/pull-request-actions";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { mergeUnavailableReason } from "./pullRequestActions";
import { pullRequestListReviewStatus } from "./pullRequestList";
import { pullRequestChecksSummary } from "./pullRequestStatus";

export type MergeSubject = PullRequestActionSubject &
  Pick<PullRequestDetail, "provider" | "checks" | "headSha" | "mergeQueue" | "reviewDecision">;

/** Without the commit to name, a newer one could be merged unseen. */
export const UNKNOWN_COMMIT = msg("Its latest commit could not be read, so it can't be merged.");

interface Connection {
  readonly connected: boolean;
  readonly canWrite: boolean;
}

/** One thing that speaks against a merge. The key tells it from one that came up later. */
export interface MergeProblem {
  readonly key: string;
  readonly text: string;
}

/** What a pull request still lacks before one press may merge it; null when nothing is missing. */
export const mergeLacks = (
  pr: MergeSubject,
  connection: Connection,
  resolve: MessageResolver = mSource,
): string | null => mergeProblems(pr, connection, resolve)[0]?.text ?? null;

/** Everything it still lacks, what stands in the way most first. */
export function mergeProblems(
  pr: MergeSubject,
  connection: Connection,
  resolve: MessageResolver = mSource,
): ReadonlyArray<MergeProblem> {
  const problem = (text: string, key = text): MergeProblem => ({ key, text });
  if (!connection.connected) return [problem(resolve(msg("Reconnect to merge.")))];
  const unavailable = mergeUnavailableReason(
    pr,
    connection.canWrite,
    sourceControlClients.get(pr.provider).changeRequest,
    resolve,
  );
  if (unavailable !== null) return [problem(unavailable)];
  if (pr.mergeQueue || pr.autoMergeEnabled === true)
    return [problem(resolve(msg("It merges by itself once it is ready.")))];
  const review =
    pr.reviewDecision === "changes-requested" || pr.reviewDecision === "review-required"
      ? pullRequestListReviewStatus(
          { reviewDecision: pr.reviewDecision, viewerReviewRequested: false },
          resolve,
        )
      : null;
  const checks = BLOCKING_CHECKS.flatMap((statuses) => {
    const alike = pr.checks.filter((check) => statuses.includes(check.status));
    const text = pullRequestChecksSummary({ checks: alike }, resolve).title;
    return alike.map(({ name, status }) => problem(text, `${status}:${name}`));
  });
  return [
    // Runs held back for approval report no check at all yet.
    ...((pr.workflowApprovalsRequired ?? 0) > 0
      ? [problem(resolve(msg("Checks need attention")))]
      : []),
    ...checks,
    ...(review ? [problem(review.accessibleLabel)] : []),
    ...(pr.headSha === undefined ? [problem(resolve(UNKNOWN_COMMIT))] : []),
  ];
}

/** The checks that are told of in one sentence each, worst first. */
const BLOCKING_CHECKS: ReadonlyArray<ReadonlyArray<PullRequestDetail["checks"][number]["status"]>> =
  [["failure", "cancelled"], ["action-required"], ["pending"]];
