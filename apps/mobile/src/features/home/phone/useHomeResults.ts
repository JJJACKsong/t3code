import { homeResultSeenAt, type HomeFinishedEntry } from "@t3tools/client-runtime/home-overview";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";

// A later run of the same thread is a new result.
const resultKey = (entry: HomeFinishedEntry) => `${entry.key}:${entry.finishedMs}`;

/** Results leave the page as they are opened or put away, and come back if that did not reach their machine. */
export function useHomeResults(finished: ReadonlyArray<HomeFinishedEntry>) {
  const gt = useGT();
  const visit = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const markSeen = async (entry: HomeFinishedEntry, options?: { readonly quiet?: boolean }) => {
    const key = resultKey(entry);
    if (seen.has(key)) return;
    setSeen((current) => new Set(current).add(key));
    const result = await visit({
      environmentId: entry.environmentId,
      input: { threadId: entry.threadId, visitedAt: homeResultSeenAt(entry.thread) },
    });
    if (result._tag === "Success") return;
    setSeen((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    if (!options?.quiet) {
      Dialog.alert(
        gt`Could not put this away`,
        gt`Check the connection to its machine and try again.`,
      );
    }
  };
  return { results: finished.filter((entry) => !seen.has(resultKey(entry))), markSeen };
}
