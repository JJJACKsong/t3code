import { errorI18nMessage, resolveMarkedText } from "@t3tools/client-runtime/errors";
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
import { pullRequestLayerParams } from "./pullRequestStack";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";

const ONLINE = { connected: true, canWrite: true };

/** One pull request on its host, the same from every page, machine and name of its repository. */
export function mergeKeyOf(params: PullRequestParams, pr: PullRequestDetail | null): string {
  const link = pr === null ? undefined : sourceControlClients.parseChangeRequestUrl(pr.url)?.link;
  const { host = "unknown", repository, number } = params;
  return threadPullRequestKeyOf(link ?? { host, repository, number });
}

/** Reads one past every cache; null when that did not work. */
export async function readPullRequestAnew(
  params: PullRequestParams,
  number: number,
): Promise<PullRequestDetail | null> {
  const now = await runAtomCommand(
    appAtomRegistry,
    composerPullRequests.readAnew,
    pullRequestTarget(pullRequestLayerParams(params, number)),
    { label: "mobile read before merge", reportFailure: false },
  );
  return AsyncResult.isSuccess(now) ? now.value : null;
}

/** What came up since it was shown. */
function newProblem(
  shown: PullRequestDetail,
  now: PullRequestDetail,
  resolve: MessageResolver,
): string | null {
  const known = new Set(mergeProblems(shown, ONLINE, resolve).map(({ key }) => key));
  return mergeProblems(now, ONLINE, resolve).find(({ key }) => !known.has(key))?.text ?? null;
}

/** What speaks against merging a layer below along with the one that was pressed. */
function layerStops(
  shown: PullRequestDetail,
  now: PullRequestDetail | null,
  resolve: MessageResolver,
): string | null {
  if (now === null) return resolve(msg("its current state could not be read"));
  if (now.headSha === undefined || now.headSha !== shown.headSha)
    return resolve(msg("new commits came in"));
  if (now.baseBranch !== shown.baseBranch) return resolve(msg("it goes into another branch now"));
  return newProblem(shown, now, resolve);
}

/** The merge of what the user sees: this commit, into this branch, in this way. */
export function pinnedMerge(input: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail;
  readonly method: PullRequestMergeMethod;
  readonly stack?: {
    readonly stackNumber: number;
    readonly expectedStackHeads: ReadonlyArray<PullRequestStackHead>;
    /** The layers that go with it, as the user saw them. */
    readonly below: ReadonlyArray<PullRequestDetail>;
  };
  readonly resolve: MessageResolver;
}): HeldMerge {
  const { params, pr, method, stack, resolve } = input;
  const target = pullRequestTarget(params);
  const detail = composerPullRequests.detail(target);
  const below = stack?.below ?? [];
  let belowNow: ReadonlyArray<PullRequestDetail | null> = [];
  return {
    key: mergeKeyOf(params, pr),
    shown: { headSha: pr.headSha, baseBranch: pr.baseBranch },
    read: async () => {
      const [now, ...others] = await Promise.all(
        [pr, ...below].map(({ number }) => readPullRequestAnew(params, number)),
      );
      belowNow = others;
      return now ?? null;
    },
    against: (now) => {
      for (const [index, layer] of below.entries()) {
        const why = layerStops(layer, belowNow[index] ?? null, resolve);
        if (why !== null) return `#${layer.number}: ${why}`;
      }
      const added = newProblem(pr, now, resolve);
      if (added !== null) return added;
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
              : {
                  stackNumber: stack.stackNumber,
                  expectedStackHeads: stack.expectedStackHeads,
                  mergeMethod: method,
                }),
          },
        },
        { label: "mobile merge", reportFailure: false },
      );
      if (AsyncResult.isSuccess(result))
        return result.value ? { kind: "read", reading: result.value } : { kind: "unknown" };
      if (stopped !== null) return { kind: "stopped", hold: stopped };
      if (wentOut && isAtomCommandOutcomeUnknown(result)) return { kind: "unknown" };
      const kind = wentOut ? "refused" : "unsent";
      const cause = squashAtomCommandFailure(result);
      const said = errorI18nMessage(cause);
      if (said !== undefined) return { kind, message: resolveMarkedText(said, resolve) };
      return {
        kind,
        message: resolve(
          wentOut
            ? msg("The machine or the code host refused it.")
            : msg("It did not go out. Try again."),
        ),
        ...(cause instanceof Error && cause.message.trim() !== "" ? { detail: cause.message } : {}),
      };
    },
    ended: (went) => {
      if (went) doneHaptic();
      else errorHaptic();
      appAtomRegistry.refresh(detail);
    },
  };
}
