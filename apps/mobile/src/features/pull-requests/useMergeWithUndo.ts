import { useAtomValue } from "@effect/atom-react";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";

import { useEnvironmentServerConfig } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { holdMerge, mergeHoldsAtom, mergeStage, undoMerge } from "./mergeHold";
import { mergeLacks } from "./mergeStanding";
import { mergeKeyOf, pinnedMerge } from "./pinnedMerge";
import { resolveMergeMethod } from "./pullRequestActions";
import { singlePullRequestMergeAllowed } from "./pullRequestStack";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import type { PullRequestStackState } from "./usePullRequestStack";

/** The one merge of this pull request the app has under way, whichever page it started on. */
export function useSharedMerge(params: PullRequestParams, pr: PullRequestDetail | null) {
  const gt = useGT();
  const key = mergeKeyOf(params, pr);
  const hold = useAtomValue(mergeHoldsAtom).get(key) ?? null;
  const stage = mergeStage(pr, hold);
  /** How the last try ended, when nothing was merged. */
  const ended =
    stage !== null
      ? null
      : hold?.phase === "failed"
        ? hold.message === null
          ? gt`Not merged: the machine never confirmed it. Take another look.`
          : gt`Not merged. ${{ reason: hold.message }}`
        : hold?.phase === "dropped"
          ? hold.why === "moved"
            ? gt`Not merged: new commits came in. Take another look.`
            : hold.why === "retargeted"
              ? gt`Not merged: it goes into another branch now. Take another look.`
              : hold.why === "unread"
                ? gt`Not merged: its current state could not be read. Try again.`
                : gt`Not merged: you left the app before it went out.`
          : null;
  const endedDetail = ended !== null && hold?.phase === "failed" ? hold.detail : undefined;
  return { stage, ended, endedDetail, undo: () => undoMerge(key) };
}

/** Merges one pull request at a press, as the user sees it, with a moment to take it back. */
export function useMergeWithUndo(
  params: PullRequestParams & { readonly host: string },
  pr: PullRequestDetail | null,
  stack: PullRequestStackState,
) {
  const gt = useGT();
  const m = useMessages();
  const target = pullRequestTarget(params);
  const shared = useSharedMerge(params, pr);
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
  const merge = () => {
    if (pr === null || lacks !== null || method === undefined) return;
    holdMerge(pinnedMerge({ params, pr, method, resolve: m }));
  };
  return { ...shared, lacks, method, merge };
}
