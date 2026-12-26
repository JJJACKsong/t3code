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
  const markSeen = async (entry: HomeFinishedEntry, options?: { readonly quiet?: boolean }) => {
    const sequence = ThreadUndo.nextSequence();
    const result = await putHomeResultAway(entry);
    if (options?.quiet || result === "busy") return;
    const retry = gt`Check the connection to its machine and try again.`;
    if (result === "failed") {
      Dialog.alert(gt`Could not put this away`, retry);
      return;
    }
    showThreadUndoNotice({
      action: "PutAway",
      sequence,
      claim: ThreadUndo.begin("visit", entry.key),
      undo: async () => {
        if (!(await bringHomeResultBack(entry))) {
          Dialog.alert(gt`Could not bring this back`, retry);
        }
      },
    });
  };
  return { leaving, markSeen };
}
