import { homeReplyArrived, homeRequestKey } from "@t3tools/client-runtime/home-overview";
import {
  textAddedSince,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import { moveComposerDraftOperations } from "../../../state/composerDraftOperations";
import {
  markReplyReturned,
  placeWaitingFiles,
  returnFiles,
  waitingFilesAtom,
  watchWaitingFiles,
} from "../../../state/returned-files";
import { environmentThreadDetails } from "../../../state/threads";
import {
  clearComposerDraft,
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
} from "../../../state/use-composer-drafts";
import {
  returnedUserInputTexts,
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import {
  homeRepliesAtom,
  homeReplySentAs,
  readHomeReply,
  returnToThreadDraft,
  storeHomeReply,
  takeSentHomeReply,
  type HomeReply,
} from "./homeReplies";
import {
  answerDraftKey,
  homeSends,
  liveThread,
  mirrorHomeReply,
  read,
  refKey,
  shownRequestAtom,
} from "./homeRequests";

type Settlement = { readonly reply: HomeReply } & (
  | { readonly action: "forget" }
  /** The request no longer waits; `shown` while the sheet still has it open. */
  | {
      readonly action: "leave";
      readonly shown: boolean;
      readonly projection: Parameters<typeof homeReplyArrived>[2];
    }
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
    const { approvals, userInputs } = state.pending;
    const asked = userInputs.find((item) => item.requestId === request.id);
    if (asked || approvals.some((item) => item.requestId === request.id)) {
      const question = asked?.questions.find((item) => item.id === questionId);
      // The conversation keeps its answers in memory only, so a restart lost them there.
      return question !== undefined && answers[answerDraftKey(request)]?.[question.id] === undefined
        ? [{ reply, action: "show", question }]
        : [];
    }
    const { projection } = state;
    return [{ reply, action: "leave", shown: shown === refKey(request), projection }];
  });
}).pipe(Atom.withLabel("mobile:home-reply-settlements"));

/** Moves what is not there yet to the message box, once the user is done with it. */
function returnReply({ key: replyKey, request, questionId }: HomeReply, text: string) {
  const key = answerDraftKey(request);
  // The conversation moves by itself what a closed question did not take.
  const returned = questionId === null ? undefined : returnedUserInputTexts.get(key)?.[questionId];
  const left = textAddedSince(returned ?? "", text);
  const threadKey = scopedThreadKey(request.thread.environmentId, request.thread.threadId);
  // The words first: whatever changes a stored reply settles it again.
  moveComposerDraftOperations(replyKey, threadKey);
  storeHomeReply(replyKey, "");
  // The files of a question are moved by the conversation, as they are on every platform.
  if (questionId === null) returnFiles(replyKey, threadKey);
  const drafts = read(userInputDraftsByRequestKeyAtom);
  if (questionId !== null && drafts[key]?.[questionId] !== undefined) {
    // Left there, the conversation would move the same words a second time.
    const { [questionId]: _returned, ...others } = drafts[key];
    appAtomRegistry.set(userInputDraftsByRequestKeyAtom, { ...drafts, [key]: others });
  }
  if (left.trim() !== "") returnToThreadDraft(request.thread, left);
  markReplyReturned(threadKey, true);
}

function settleHomeReplies() {
  for (const settlement of read(settlementsAtom)) {
    const { reply } = settlement;
    const text = readHomeReply(reply.key);
    // Settling one reply runs this again, and may have taken care of the rest.
    if (text === "" && getComposerDraftSnapshot(reply.key).attachments.length === 0) continue;
    // Its files are all that is left of it.
    if (text === "" && read(waitingFilesAtom).has(reply.key)) continue;
    if (
      homeSends.snapshot().get(homeRequestKey(reply.request.thread, reply.request.id)) === "sending"
    ) {
      continue;
    }
    if (settlement.action === "forget") {
      clearComposerDraft(reply.key);
    } else if (settlement.action === "show") {
      setUserInputDraftCustomAnswer(answerDraftKey(reply.request), settlement.question, text);
    } else {
      const sent = homeReplySentAs(reply.key) ?? text;
      const { questionId, request } = reply;
      if (homeReplyArrived(request.id, { questionId, text: sent }, settlement.projection)) {
        takeSentHomeReply(reply.key, sent);
      } else if (!settlement.shown) {
        returnReply(reply, text);
      }
    }
  }
  // What the conversation moved only matters while a reply to it is still stored here.
  if (read(homeRepliesAtom).length === 0) returnedUserInputTexts.clear();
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

let mirrored: ReadonlyMap<string, HomeReply> = new Map();
/** The other way round: whatever writes the text of an answer, its question holds it too. */
function followReplies() {
  const before = mirrored;
  mirrored = new Map(read(homeRepliesAtom).map((reply) => [reply.key, reply]));
  for (const reply of before.values()) {
    if (!mirrored.has(reply.key)) mirrorHomeReply(reply.request, reply.questionId, "");
  }
  for (const reply of mirrored.values()) {
    if (before.get(reply.key)?.text !== reply.text) {
      mirrorHomeReply(reply.request, reply.questionId, reply.text);
    }
  }
}

let watchers = 0;
let unwatch = () => {};
/** Keeps every stored reply where the user can find it, for as long as a page can take one. */
export function watchHomeReplies(): () => void {
  if (watchers++ === 0) unwatch = watch();
  return () => {
    if (--watchers === 0) unwatch();
  };
}

function watch(): () => void {
  const stops = [
    watchWaitingFiles(),
    appAtomRegistry.subscribe(composerDraftsAtom, placeWaitingFiles, { immediate: true }),
    appAtomRegistry.subscribe(homeRepliesAtom, followReplies, { immediate: true }),
    appAtomRegistry.subscribe(userInputDraftsByRequestKeyAtom, followAnswerDrafts),
    appAtomRegistry.subscribe(settlementsAtom, settleHomeReplies, { immediate: true }),
    homeSends.subscribe(settleHomeReplies),
  ];
  return () => {
    for (const stop of stops) stop();
    mirrored = new Map();
  };
}
