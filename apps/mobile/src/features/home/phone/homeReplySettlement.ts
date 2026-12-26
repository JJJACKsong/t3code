import {
  homeApprovalNeedsUndo,
  homeReplyArrived,
  homeRequestKey,
  homeRequestWaits,
} from "@t3tools/client-runtime/home-overview";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentThreadDetails } from "../../../state/threads";
import { composerDraftsLoadedAtom } from "../../../state/use-composer-drafts";
import {
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import {
  homeRepliesAtom,
  readHomeReply,
  returnToThreadDraft,
  storeHomeReply,
  type HomeReply,
} from "./homeReplies";
import {
  answerDraftKey,
  homeSends,
  liveThread,
  read,
  refKey,
  setPlanMode,
  showHomeReply,
  shownRequestAtom,
} from "./homeRequests";

type Settlement = { readonly reply: HomeReply } & (
  | { readonly action: "forget" | "return" | "undo-approval" }
  | { readonly action: "show"; readonly question: ThreadUserInputQuestion }
);

/** What is due for each stored reply, by what its machine reports now. */
const settlementsAtom = Atom.make((get): ReadonlyArray<Settlement> => {
  if (!get(composerDraftsLoadedAtom)) return [];
  const shown = get(shownRequestAtom);
  const answers = get(userInputDraftsByRequestKeyAtom);
  return get(homeRepliesAtom).flatMap((reply): ReadonlyArray<Settlement> => {
    const { request, questionId } = reply;
    // A deleted thread takes its unsent text with it, as it does with its own draft.
    if (get(environmentThreadDetails.statusAtom(request.thread)) === "deleted") {
      return [{ reply, action: "forget" }];
    }
    const state = liveThread(get, request.thread);
    if (state === null) return [];
    if (reply.approval) {
      return [
        { reply, action: homeApprovalNeedsUndo(request.id, state) ? "undo-approval" : "forget" },
      ];
    }
    if (homeRequestWaits(request, state)) {
      const question = state.pending.userInputs
        .find((item) => item.requestId === request.id)
        ?.questions.find((item) => item.id === questionId);
      // The conversation keeps its answers in memory only, so a restart lost them there.
      return question !== undefined && answers[answerDraftKey(request)]?.[question.id] === undefined
        ? [{ reply, action: "show", question }]
        : [];
    }
    if (homeReplyArrived(request, reply, state.projection)) return [{ reply, action: "forget" }];
    return shown === refKey(request) ? [] : [{ reply, action: "return" }];
  });
}).pipe(Atom.withLabel("mobile:home-reply-settlements"));

const undoing = new Set<string>();

/** Puts plan mode back, so the plan waits on its machine as it did before the approval. */
async function undoApproval({ key, request: { thread } }: HomeReply) {
  if (undoing.has(key)) return;
  undoing.add(key);
  await setPlanMode(thread, "plan");
  undoing.delete(key);
}

function returnReply({ request, questionId }: HomeReply, text: string) {
  const key = answerDraftKey(request);
  const drafts = read(userInputDraftsByRequestKeyAtom);
  if (questionId !== null && drafts[key]?.[questionId] !== undefined) {
    // Left there, the conversation's own cleanup would put the same words back a second time.
    const { [questionId]: _returned, ...others } = drafts[key];
    appAtomRegistry.set(userInputDraftsByRequestKeyAtom, { ...drafts, [key]: others });
  }
  returnToThreadDraft(request.thread, text);
}

function settleHomeReplies() {
  for (const settlement of read(settlementsAtom)) {
    const { reply, action } = settlement;
    const text = readHomeReply(reply.key);
    // Settling one reply runs this again, and may have taken care of the rest.
    if (text === "") continue;
    if (
      homeSends.snapshot().get(homeRequestKey(reply.request.thread, reply.request.id)) === "sending"
    ) {
      continue;
    }
    if (action === "undo-approval") {
      void undoApproval(reply);
    } else if (action === "show") {
      setUserInputDraftCustomAnswer(answerDraftKey(reply.request), settlement.question, text);
    } else {
      storeHomeReply(reply.key, "");
      if (action === "return") returnReply(reply, text);
    }
  }
}

/** Follows answers edited or replaced by an option in the conversation or on the card. */
function followAnswerDrafts() {
  const answers = read(userInputDraftsByRequestKeyAtom);
  for (const { key, request, questionId } of read(homeRepliesAtom)) {
    if (questionId === null) continue;
    const draft = answers[answerDraftKey(request)]?.[questionId];
    if (draft !== undefined) storeHomeReply(key, draft.customAnswer ?? "");
  }
}

/** Keeps every stored reply where the user can find it, for as long as Home exists. */
export function watchHomeReplies(): () => void {
  const stops = [
    appAtomRegistry.subscribe(userInputDraftsByRequestKeyAtom, followAnswerDrafts),
    appAtomRegistry.subscribe(settlementsAtom, settleHomeReplies, { immediate: true }),
    homeSends.subscribe(settleHomeReplies),
  ];
  return () => {
    for (const stop of stops) stop();
    showHomeReply(null);
  };
}
