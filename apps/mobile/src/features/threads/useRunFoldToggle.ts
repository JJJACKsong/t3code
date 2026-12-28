import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import { useEffect, useEffectEvent, useState } from "react";

import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/** Opens a turn's work, fetching what the server kept back of it. */
export function useRunFoldToggle(props: {
  readonly entry: Extract<ThreadFeedEntry, { type: "run-fold" }>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onToggle: (runId: RunId) => void;
}) {
  const { entry, environmentId, threadId } = props;
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const anchorsKey = entry.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey) return;
    void Promise.all(
      anchorsKey
        .split("\n")
        .map((workAnchorId) => loadWork({ environmentId, input: { threadId, workAnchorId } })),
    ).then((results) =>
      setFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  };
  const loadOnExpand = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restored expanded folds load their deferred server history on mount.
  useEffect(() => {
    if (entry.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [entry.expanded, anchorsKey, environmentId, threadId]);
  const loadFailed = anchorsKey !== "" && failed;
  return {
    loadFailed,
    loading: entry.expanded && anchorsKey !== "" && !failed,
    toggle: () => {
      setFailed(false);
      if (loadFailed && entry.expanded) load();
      else props.onToggle(entry.runId);
    },
  };
}
