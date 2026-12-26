import type { PullRequestDetail, PullRequestSummary } from "@t3tools/contracts/pullRequest";

export type PullRequestStanding =
  | "merged"
  | "closed"
  | "draft"
  | "conflicting"
  | "failing"
  | "changes-requested"
  | "running"
  | "review-requested"
  | "review-required"
  | "ready"
  /** Open, and nothing said yet whether it can be merged. */
  | "open";

export type PullRequestStandingSubject = Pick<
  PullRequestSummary,
  "state" | "isDraft" | "mergeability" | "checksState" | "reviewDecision"
> & { readonly viewerReviewRequested?: boolean | undefined };

/** The one thing about a pull request that matters most to whoever wants it merged. */
export function pullRequestStanding(pr: PullRequestStandingSubject): PullRequestStanding {
  if (pr.state !== "open") return pr.state;
  if (pr.isDraft === true) return "draft";
  if (pr.mergeability === "conflicting") return "conflicting";
  if (pr.checksState === "failing") return "failing";
  if (pr.reviewDecision === "changes-requested") return "changes-requested";
  if (pr.checksState === "pending") return "running";
  if (pr.viewerReviewRequested === true && pr.reviewDecision !== "approved")
    return "review-requested";
  if (pr.reviewDecision === "review-required") return "review-required";
  return pr.mergeability === "mergeable" ? "ready" : "open";
}

/** A detail names each check, where a list has only what they come to. */
export function pullRequestChecksStateOf(
  checks: PullRequestDetail["checks"],
): NonNullable<PullRequestSummary["checksState"]> | null {
  const has = (...statuses: ReadonlyArray<PullRequestDetail["checks"][number]["status"]>) =>
    checks.some(({ status }) => statuses.includes(status));
  if (has("failure", "cancelled", "action-required")) return "failing";
  if (has("pending")) return "pending";
  return checks.length > 0 ? "passing" : null;
}
