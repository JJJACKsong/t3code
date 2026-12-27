import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  homeApprovalChoices,
  homeRequestRef,
  type HomeActiveRequest,
} from "@t3tools/client-runtime/home-overview";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  composerContextImportsAtom,
  composerDraftsAtom,
  type ComposerDraft,
} from "../../../state/use-composer-drafts";
import { homeReplyKey } from "../../home/phone/homeReplies";
import {
  homeSendStatesAtom,
  openTypedReply,
  questionStepAtom,
  type AskedInWords,
} from "../../home/phone/homeRequests";
import { nextAsk, threadAsksAtom } from "./askEntry";

/** The one request, and the one question of it, that the message box of a conversation answers. */
export interface AskTarget {
  readonly request: AskedInWords;
  /** Null when the request takes one text. */
  readonly question: ThreadUserInputQuestion | null;
  /** The words go into the refusal itself, which holds nothing else. */
  readonly wordsOnly: boolean;
  readonly draftKey: string;
}

export interface MessageTarget {
  /** Null when the box holds an ordinary message. */
  readonly ask: AskTarget | null;
  /** Something the box could answer waits, so an ordinary message is not taken for an answer. */
  readonly waits: boolean;
  /** The user pressed the button on the card, rather than finding the box aimed at it. */
  readonly pressed: boolean;
  /** Another request waits as well, so which one the box answers has to be said. */
  readonly several: boolean;
}

/**
 * How much to say over the box about whom it speaks to. Blank, the box says so itself, so only
 * words in it need a line, and the button on the card needs what it does in full.
 */
export const targetNotice = (
  { ask, pressed }: MessageTarget,
  written: boolean,
): "none" | "line" | "full" =>
  ask === null ? "none" : pressed ? "full" : written ? "line" : "none";

/** What the user aimed the box at. Holds until something is sent. */
type Choice =
  | { readonly ask: string; readonly draftKey: string; readonly pressed: boolean }
  /** An ordinary message, whatever these ask. */
  | { readonly over: ReadonlyArray<string> };

const choicesAtom = Atom.make<ReadonlyMap<string, Choice>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:message-target-choices"),
);

const isBlank = (draft: ComposerDraft | undefined) =>
  !draft || (draft.text === "" && draft.attachments.length === 0);

/** What a request takes the user's words for now; null when it only takes its own choices. */
function targetIn(request: AskedInWords, step: number): AskTarget | null {
  const ref = homeRequestRef(request);
  if (request.kind === "approval") {
    const { decline, takesFeedback } = homeApprovalChoices(request.approval);
    return request.approval.responseCapability === "live" && decline !== null
      ? { request, question: null, wordsOnly: takesFeedback, draftKey: homeReplyKey(ref, null) }
      : null;
  }
  const { questions, responseCapability } = request.question;
  const question = questions[Math.min(step, questions.length - 1)];
  return question && question.allowCustomAnswer !== false && responseCapability !== "not_resumable"
    ? { request, question, wordsOnly: false, draftKey: homeReplyKey(ref, question.id) }
    : null;
}

/** A subagent is answered in its own conversation, and a plan with its button. */
const isAnsweredHere = (request: HomeActiveRequest): request is AskedInWords =>
  request.child === null && request.kind !== "plan";

const targetAtoms = Atom.family((key: string) => {
  const thread = scopeThreadRef(...(JSON.parse(key) as Parameters<typeof scopeThreadRef>));
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const requests = threadAsksAtom(thread);
  return Atom.make((get): MessageTarget => {
    const open = get(requests).get(threadKey)?.requests ?? [];
    const asked = open.filter(isAnsweredHere);
    const waits = asked.length > 0;
    const states = get(homeSendStatesAtom);
    const several = asked.filter((request) => nextAsk([request], states)).length > 1;
    const drafts = get(composerDraftsAtom);
    const choice = get(choicesAtom).get(threadKey);
    if (choice && "ask" in choice) {
      const chosen = asked.find((request) => request.key === choice.ask);
      if (chosen) {
        const ask = targetIn(chosen, get(questionStepAtom(chosen.key)));
        return { ask, waits, pressed: ask !== null && choice.pressed, several };
      }
      // Words left over from it are on their way to the ordinary message.
      if (!isBlank(drafts[choice.draftKey])) return { ask: null, waits, pressed: false, several };
    }
    if (!isBlank(drafts[threadKey]) || get(composerContextImportsAtom)[threadKey]) {
      return { ask: null, waits, pressed: false, several };
    }
    const over = choice && "over" in choice ? choice.over : [];
    const next = nextAsk(open, states, over);
    const ask =
      next && isAnsweredHere(next) ? targetIn(next, get(questionStepAtom(next.key))) : null;
    return { ask, waits, pressed: false, several };
  }).pipe(
    Atom.withEquality<MessageTarget>(
      (a, b) =>
        a.waits === b.waits &&
        a.pressed === b.pressed &&
        a.several === b.several &&
        a.ask?.request === b.ask?.request &&
        a.ask?.draftKey === b.ask?.draftKey,
    ),
    Atom.withLabel("mobile:message-target"),
  );
});

/** What the message box of a conversation speaks to. */
export const messageTargetAtom = ({ environmentId, threadId }: ScopedThreadRef) =>
  targetAtoms(JSON.stringify([environmentId, threadId]));

function choose(thread: ScopedThreadRef, choice: Choice | null) {
  const key = scopedThreadKey(thread.environmentId, thread.threadId);
  appAtomRegistry.update(choicesAtom, (all) => {
    const next = new Map(all);
    if (choice) next.set(key, choice);
    else next.delete(key);
    return next;
  });
}

/** Aims the message box at the request whose card was pressed. */
export function aimAtRequest(
  thread: ScopedThreadRef,
  request: AskedInWords,
  questionId: string | null,
): void {
  choose(thread, {
    ask: request.key,
    draftKey: openTypedReply(request, questionId),
    pressed: true,
  });
}

/** Aims the message box at an ordinary message, past everything that waits now. */
export function aimAtConversation(thread: ScopedThreadRef): void {
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const asked = appAtomRegistry.get(threadAsksAtom(thread)).get(threadKey)?.requests ?? [];
  choose(thread, { over: asked.map((request) => request.key) });
}

/**
 * What the box speaks to stays that while it is written in, whatever else starts to wait. `ask` is
 * what the user saw it speak to, whose draft the words go into; by now something else may wait.
 */
export function holdTarget(thread: ScopedThreadRef, ask: AskTarget | null): void {
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const held = appAtomRegistry.get(choicesAtom).get(threadKey);
  if (ask) {
    if (!held || !("ask" in held) || held.draftKey !== ask.draftKey)
      choose(thread, { ask: ask.request.key, draftKey: ask.draftKey, pressed: false });
  } else if (appAtomRegistry.get(messageTargetAtom(thread)).waits) {
    aimAtConversation(thread);
  }
}

/** What was written for `ask`, or for nothing, is out, so the box speaks to whatever waits next. */
export function releaseTarget(thread: ScopedThreadRef, ask: string | null): void {
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const held = appAtomRegistry.get(choicesAtom).get(threadKey);
  if (held && (("ask" in held && held.ask) || null) === ask) choose(thread, null);
}
