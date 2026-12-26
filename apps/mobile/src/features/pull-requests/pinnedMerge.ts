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
import type { HeldMerge, MergeAnswer, MergeHold } from "./mergeHold";
import { mergeProblems } from "./mergeStanding";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";

const ONLINE = { connected: true, canWrite: true };

/** One pull request on its host, the same from every page, machine and name of its repository. */
export function mergeKeyOf(params: PullRequestParams, pr: PullRequestDetail | null): string {
  const link = pr === null ? undefined : sourceControlClients.parseChangeRequestUrl(pr.url)?.link;
  const { host = "unknown", repository, number } = params;
  return threadPullRequestKeyOf(link ?? { host, repository, number });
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
  const shownProblems = new Set(mergeProblems(pr, ONLINE, resolve).map((problem) => problem.key));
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
      const added = mergeProblems(now, ONLINE, resolve).find(({ key }) => !shownProblems.has(key));
      if (added) return added.text;
      return allowedPullRequestMergeMethods(now).includes(method)
        ? null
        : resolve(msg("It can no longer be merged that way."));
    },
    send: async (stops): Promise<MergeAnswer> => {
      let wentOut = stack !== undefined;
      let stopped: MergeHold | null = null;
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
                  resolveMergeMethod: (now) => {
                    stopped = stops(now);
                    if (stopped !== null) throw new Error("It is no longer what was shown.");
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
      if (stopped !== null) return { kind: "stopped", hold: stopped };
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
