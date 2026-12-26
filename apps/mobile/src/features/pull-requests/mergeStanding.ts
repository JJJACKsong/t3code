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

/** What a pull request still lacks before one press may merge it; null when nothing is missing. */
export function mergeLacks(
  pr: MergeSubject,
  connection: { readonly connected: boolean; readonly canWrite: boolean },
  resolve: MessageResolver = mSource,
): string | null {
  if (!connection.connected) return resolve(msg("Reconnect to merge."));
  const unavailable = mergeUnavailableReason(
    pr,
    connection.canWrite,
    sourceControlClients.get(pr.provider).changeRequest,
    resolve,
  );
  if (unavailable !== null) return unavailable;
  if (pr.mergeQueue || pr.autoMergeEnabled === true)
    return resolve(msg("It merges by itself once it is ready."));
  // Runs held back for approval report no check at all yet.
  if ((pr.workflowApprovalsRequired ?? 0) > 0) return resolve(msg("Checks need attention"));
  if (pr.checks.some((check) => BLOCKING_CHECKS.has(check.status)))
    return pullRequestChecksSummary(pr, resolve).title;
  if (pr.reviewDecision === "changes-requested" || pr.reviewDecision === "review-required")
    return (
      pullRequestListReviewStatus(
        { reviewDecision: pr.reviewDecision, viewerReviewRequested: false },
        resolve,
      )?.accessibleLabel ?? null
    );
  // Without the commit to name, a newer one could be merged unseen.
  if (pr.headSha === undefined) return resolve(msg("Open it to merge"));
  return null;
}

const BLOCKING_CHECKS: ReadonlySet<PullRequestDetail["checks"][number]["status"]> = new Set([
  "failure",
  "cancelled",
  "action-required",
  "pending",
]);
