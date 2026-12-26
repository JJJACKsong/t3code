import { useAtomRefresh } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { appAtomRegistry } from "../../../state/atom-registry";
import { composerPullRequests } from "../../../state/pull-requests";
import { usePullToRefresh } from "../../../state/use-pull-to-refresh";
import { pullRequestTarget, type PullRequestParams } from "../usePullRequestDiff";

/** Pulling any of its pages asks the host again for everything about the pull request. */
export function usePullRequestPull(params: PullRequestParams, also?: () => void) {
  const target = pullRequestTarget(params);
  const pull = usePullToRefresh(composerPullRequests.detail(target));
  const refreshActivity = useAtomRefresh(composerPullRequests.activity(target));
  const onRefresh = () =>
    void pull.onRefresh(async (signal) => {
      await runAtomCommand(
        appAtomRegistry,
        composerPullRequests.invalidate,
        { environmentId: target.environmentId, input: { reference: target.input } },
        { reportFailure: false },
      );
      if (signal.aborted) return;
      refreshActivity();
      also?.();
    });
  return { refreshing: pull.refreshing, onRefresh };
}
