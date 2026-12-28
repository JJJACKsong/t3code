import { describe, expect, it } from "vite-plus/test";

import { pullRequestStanding, type PullRequestStandingSubject } from "./pullRequestStanding.ts";

const open: PullRequestStandingSubject = { state: "open", mergeability: "mergeable" };

describe("pullRequestStanding", () => {
  it("names what stands in the way most first", () => {
    const everything: PullRequestStandingSubject = {
      state: "open",
      isDraft: true,
      mergeability: "conflicting",
      checksState: "failing",
      reviewDecision: "changes-requested",
      viewerReviewRequested: true,
    };
    expect(pullRequestStanding(everything)).toBe("draft");
    expect(pullRequestStanding({ ...everything, isDraft: false })).toBe("conflicting");
    expect(pullRequestStanding({ ...everything, isDraft: false, mergeability: "mergeable" })).toBe(
      "failing",
    );
    expect(
      pullRequestStanding({ ...open, checksState: "pending", reviewDecision: "changes-requested" }),
    ).toBe("changes-requested");
    expect(pullRequestStanding({ ...everything, state: "merged" })).toBe("merged");
  });

  it("says it can be merged only where the host said so", () => {
    expect(pullRequestStanding({ ...open, checksState: "passing" })).toBe("ready");
    expect(pullRequestStanding({ ...open, mergeability: "unknown", checksState: "passing" })).toBe(
      "open",
    );
  });

  it("asks the viewer until someone approved", () => {
    const asked = { ...open, viewerReviewRequested: true };
    expect(pullRequestStanding({ ...asked, reviewDecision: "review-required" })).toBe(
      "review-requested",
    );
    expect(pullRequestStanding({ ...asked, reviewDecision: "approved" })).toBe("ready");
  });
});
