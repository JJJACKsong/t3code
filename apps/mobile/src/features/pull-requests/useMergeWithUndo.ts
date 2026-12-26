import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { allowedPullRequestMergeMethods } from "@t3tools/client-runtime/pull-request-actions";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadPullRequestKeyOf } from "@t3tools/client-runtime/thread-pull-requests";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";

import { doneHaptic, errorHaptic } from "../../components/phone/phoneTheme";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { composerPullRequests } from "../../state/pull-requests";
import { holdMerge, mergeHoldsAtom, undoMerge, type MergeHold } from "./mergeHold";
import { mergeLacks } from "./mergeStanding";
import { resolveMergeMethod } from "./pullRequestActions";
import { singlePullRequestMergeAllowed } from "./pullRequestStack";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import type { PullRequestStackState } from "./usePullRequestStack";

/** Merges one pull request at a press, as the user sees it, with a moment to take it back. */
export function useMergeWithUndo(
  params: PullRequestParams & { readonly host: string },
  pr: PullRequestDetail | null,
  stack: PullRequestStackState,
) {
  const gt = useGT();
  const m = useMessages();
  const target = pullRequestTarget(params);
  const key = `${params.environmentId}:${threadPullRequestKeyOf(params)}`;
  const hold: MergeHold | null = useAtomValue(mergeHoldsAtom).get(key) ?? null;
  const permissions = usePullRequestPermissions(params, pr);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const settings = useEnvironmentServerConfig(target.environmentId)?.settings;
  const method =
    pr === null
      ? undefined
      : resolveMergeMethod(
          pr,
          null,
          settings
            ? resolveProjectSettings(settings, target.input.projectId).settings
                .pullRequestMergeMethod
            : null,
          AsyncResult.isSuccess(preferences) ? preferences.value.pullRequestMergeMethod : undefined,
        );
  const stackLacks = stack.stack
    ? gt`Open it to merge its stack`
    : singlePullRequestMergeAllowed({
          supportsStackActions: stack.supportsStackActions,
          hasStack: false,
          isFresh: stack.isFresh,
        })
      ? null
      : stack.error
        ? gt`Open it to merge`
        : gt`Checking stack…`;
  /** What it still lacks before it can be merged from here. */
  const lacks = pr === null ? null : (mergeLacks(pr, permissions, m) ?? stackLacks);
  const headSha = pr?.headSha;

  const merge = () => {
    if (lacks !== null || method === undefined || headSha === undefined) return;
    const detail = composerPullRequests.detail(target);
    holdMerge({
      key,
      headSha,
      // The page may have taken its answer with it; the machine refuses a moved head as well.
      headNow: () => {
        const now = appAtomRegistry.get(detail);
        return AsyncResult.isSuccess(now) ? now.value.headSha : headSha;
      },
      send: async () => {
        const result = await runAtomCommand(
          appAtomRegistry,
          composerPullRequests.runAction,
          {
            ...target,
            input: {
              ...target.input,
              action: "merge",
              expectedHeadSha: headSha,
              resolveMergeMethod: (fresh: PullRequestDetail) => {
                const now = mergeLacks(fresh, { connected: true, canWrite: true }, m);
                if (now !== null) throw new Error(now);
                if (!allowedPullRequestMergeMethods(fresh).includes(method))
                  throw new Error(gt`Open it to merge`);
                return method;
              },
            },
          },
          { label: "mobile merge with undo", reportFailure: false },
        );
        appAtomRegistry.refresh(detail);
        if (AsyncResult.isSuccess(result)) {
          doneHaptic();
          return null;
        }
        errorHaptic();
        const cause = squashAtomCommandFailure(result);
        return cause instanceof Error
          ? (errorDisplayMessage(cause, m) ?? cause.message)
          : gt`Try again.`;
      },
    });
  };

  /** How the last try ended, when nothing was merged. */
  const ended =
    hold?.phase === "failed"
      ? gt`Not merged. ${{ reason: hold.message }}`
      : hold?.phase === "dropped"
        ? hold.why === "moved"
          ? gt`Not merged: new commits came in. Take another look.`
          : gt`Not merged: you left the app before it went out.`
        : null;
  return { phase: hold?.phase ?? null, lacks, ended, merge, undo: () => undoMerge(key) };
}
