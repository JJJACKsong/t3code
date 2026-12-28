import {
  pullRequestStanding,
  type PullRequestStandingSubject,
} from "@t3tools/client-runtime/pull-request-standing";
import { msg } from "gt-react-native";

import type { StandingTone } from "../../../components/phone/StandingShape";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import type { MessageResolver } from "../../../i18n/messages";
import { PullRequestGlyph } from "../pullRequestGlyphs";

export interface StandingLook {
  readonly tone: StandingTone;
  readonly icon: AppSymbolName;
  readonly sentence: string;
}

/** What a pull request's shape and sentence say of it. */
export function pullRequestStandingLook(
  pr: PullRequestStandingSubject,
  m: MessageResolver,
): StandingLook {
  switch (pullRequestStanding(pr)) {
    case "merged":
      return { tone: "done", icon: PullRequestGlyph.merged, sentence: m(msg("It is merged")) };
    case "closed":
      return { tone: "calm", icon: "xmark", sentence: m(msg("Closed without merging")) };
    case "draft":
      return { tone: "calm", icon: "pencil", sentence: m(msg("Still a draft")) };
    case "conflicting":
      return {
        tone: "bad",
        icon: PullRequestGlyph.conflicting,
        sentence: m(msg("Clashes with newer code")),
      };
    case "failing":
      return {
        tone: "bad",
        icon: "exclamationmark.triangle",
        sentence: m(msg("A check didn't pass")),
      };
    case "changes-requested":
      return {
        tone: "bad",
        icon: "person.fill.xmark",
        sentence: m(msg("Someone asked for changes")),
      };
    case "running":
      return { tone: "calm", icon: "ellipsis", sentence: m(msg("Checks are still running")) };
    case "review-requested":
      return { tone: "yours", icon: "eye", sentence: m(msg("Waiting for your review")) };
    case "review-required":
      return {
        tone: "calm",
        icon: "person.badge.clock",
        sentence: m(msg("Waiting for a review")),
      };
    case "ready":
      return {
        tone: "good",
        icon: "checkmark",
        sentence:
          pr.checksState === "passing"
            ? m(msg("Checks passed, it can be merged"))
            : m(msg("It can be merged")),
      };
    case "open":
      return {
        tone: "calm",
        icon: PullRequestGlyph.pullRequest,
        sentence:
          pr.checksState === "passing"
            ? m(msg("Checks passed"))
            : m(msg({ context: "pull request state" })`Open`),
      };
  }
}
