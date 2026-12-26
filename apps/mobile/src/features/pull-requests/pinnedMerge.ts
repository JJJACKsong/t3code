import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { allowedPullRequestMergeMethods } from "@t3tools/client-runtime/pull-request-actions";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  isAtomCommandOutcomeUnknown,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadPullRequestKeyOf } from "@t3tools/client-runtime/thread-pull-requests";
import type {
  PullRequestDetail,
  PullRequestMergeMethod,
  PullRequestStackHead,
} from "@t3tools/contracts/pullRequest";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-react-native";

import { doneHaptic, errorHaptic } from "../../components/phone/phoneTheme";
import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { composerPullRequests } from "../../state/pull-requests";
import type { HeldMerge, MergeAnswer } from "./mergeHold";
import { mergeLacks } from "./mergeStanding";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";

const ONLINE = { connected: true, canWrite: true };

/** One pull request on one machine, the same from the conversation and from its own page. */
export function mergeKeyOf(params: PullRequestParams, pr: PullRequestDetail | null): string {
  const host =
    params.host ??
    (pr === null ? undefined : sourceControlClients.parseChangeRequestUrl(pr.url)?.link.host) ??
    "unknown";
  const { repository, number } = params;
  return `${params.environmentId}:${threadPullRequestKeyOf({ host, repository, number })}`;
}

/** The merge of what the user sees: this commit, into this branch, in this way. */
export function pinnedMerge(input: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail;
  readonly method: PullRequestMergeMethod;
  readonly stack?: {
    readonly stackNumber: number;
    readonly expectedStackHeads: ReadonlyArray<PullRequestStackHead>;
  };
  readonly resolve: MessageResolver;
}): HeldMerge {
  const { params, pr, method, stack, resolve } = input;
  const target = pullRequestTarget(params);
  const detail = composerPullRequests.detail(target);
  const shownLacks = mergeLacks(pr, ONLINE, resolve);
  return {
    key: mergeKeyOf(params, pr),
    shown: { headSha: pr.headSha, baseBranch: pr.baseBranch },
    read: async () => {
      const now = await runAtomCommand(appAtomRegistry, composerPullRequests.readAnew, target, {
        label: "mobile read before merge",
        reportFailure: false,
      });
      return AsyncResult.isSuccess(now) ? now.value : null;
    },
    against: (now) => {
      const lacks = mergeLacks(now, ONLINE, resolve);
      if (lacks !== null && lacks !== shownLacks) return lacks;
      return allowedPullRequestMergeMethods(now).includes(method)
        ? null
        : resolve(msg("It can no longer be merged that way."));
    },
    send: async (): Promise<MergeAnswer> => {
      let wentOut = stack !== undefined;
      const result = await runAtomCommand(
        appAtomRegistry,
        composerPullRequests.runAction,
        {
          ...target,
          input: {
            ...target.input,
            action: "merge",
            ...(pr.headSha === undefined ? {} : { expectedHeadSha: pr.headSha }),
            ...(stack === undefined
              ? {
                  resolveMergeMethod: () => {
                    wentOut = true;
                    return method;
                  },
                }
              : { ...stack, mergeMethod: method }),
          },
        },
        { label: "mobile merge", reportFailure: false },
      );
      if (AsyncResult.isSuccess(result))
        return result.value ? { kind: "read", reading: result.value } : { kind: "unknown" };
      if (wentOut && isAtomCommandOutcomeUnknown(result)) return { kind: "unknown" };
      const cause = squashAtomCommandFailure(result);
      return {
        kind: wentOut ? "refused" : "unsent",
        message:
          cause instanceof Error
            ? (errorDisplayMessage(cause, resolve) ?? cause.message)
            : resolve(msg("Try again.")),
      };
    },
    ended: (went) => {
      if (went) doneHaptic();
      else errorHaptic();
      appAtomRegistry.refresh(detail);
    },
  };
}
