import { useAtomValue } from "@effect/atom-react";
import type { HomeFinishedEntry } from "@t3tools/client-runtime/home-overview";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { useGT } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { showThreadUndoNotice } from "../thread-undo-notice";
import { bringHomeResultBack, homeResultsLeavingAtom, putHomeResultAway } from "./homeResults";

export function useHomeResults() {
  const gt = useGT();
  const leaving = useAtomValue(homeResultsLeavingAtom);
  /** Puts results away together, as the page shows those of one room. */
  const markSeen = async (
    entries: readonly [HomeFinishedEntry, ...HomeFinishedEntry[]],
    options?: { readonly quiet?: boolean },
  ) => {
    const sequence = ThreadUndo.nextSequence();
    const results = await Promise.all(entries.map(putHomeResultAway));
    const sent = entries.filter((_, index) => results[index] === "sent");
    const failed = results.includes("failed");
    if (options?.quiet || (sent.length === 0 && !failed)) return;
    const retry = gt`Check the connection to its machine and try again.`;
    if (failed) {
      Dialog.alert(gt`Could not put this away`, retry);
      return;
    }
    showThreadUndoNotice({
      action: "PutAway",
      sequence,
      claim: ThreadUndo.begin("visit", entries[0].key),
      undo: async () => {
        const back = await Promise.all(sent.map(bringHomeResultBack));
        if (back.includes(false)) {
          Dialog.alert(gt`Could not bring this back`, retry);
        }
      },
    });
  };
  return { leaving, markSeen };
}
