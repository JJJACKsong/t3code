import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { homeApprovalChoices, homeRequestRef } from "@t3tools/client-runtime/home-overview";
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
import { threadAsksAtom } from "./askEntry";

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
}

/** What the user aimed the box at. Holds until something is sent. */
type Choice =
  | { readonly ask: string; readonly draftKey: string }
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

const waitingSince = (request: AskedInWords) =>
  Date.parse((request.kind === "approval" ? request.approval : request.question).createdAt);

const targetAtoms = Atom.family((key: string) => {
  const thread = scopeThreadRef(...(JSON.parse(key) as Parameters<typeof scopeThreadRef>));
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const requests = threadAsksAtom(thread);
  return Atom.make((get): MessageTarget => {
    const asked = (get(requests).get(threadKey)?.requests ?? [])
      // A subagent is answered in its own conversation.
      .filter((request) => request.child === null)
      .filter((request) => request.kind !== "plan")
      .sort((a, b) => waitingSince(a) - waitingSince(b));
    const waits = asked.length > 0;
    const drafts = get(composerDraftsAtom);
    const choice = get(choicesAtom).get(threadKey);
    if (choice && "ask" in choice) {
      const chosen = asked.find((request) => request.key === choice.ask);
      if (chosen) return { ask: targetIn(chosen, get(questionStepAtom(chosen.key))), waits };
      // Words left over from it are on their way to the ordinary message.
      if (!isBlank(drafts[choice.draftKey])) return { ask: null, waits };
    }
    if (!isBlank(drafts[threadKey]) || get(composerContextImportsAtom)[threadKey]) {
      return { ask: null, waits };
    }
    const over = choice && "over" in choice ? choice.over : [];
    const states = get(homeSendStatesAtom);
    const first = asked.find(
      ({ key: ask }) => !over.includes(ask) && !["sending", "sent"].includes(states.get(ask) ?? ""),
    );
    return { ask: first ? targetIn(first, get(questionStepAtom(first.key))) : null, waits };
  }).pipe(
    Atom.withEquality<MessageTarget>(
      (a, b) =>
        a.waits === b.waits &&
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
  choose(thread, { ask: request.key, draftKey: openTypedReply(request, questionId) });
}

/** Aims the message box at an ordinary message, past everything that waits now. */
export function aimAtConversation(thread: ScopedThreadRef): void {
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const asked = appAtomRegistry.get(threadAsksAtom(thread)).get(threadKey)?.requests ?? [];
  choose(thread, { over: asked.map((request) => request.key) });
}

/** What the box speaks to stays that while it is written in, whatever else starts to wait. */
export function holdTarget(thread: ScopedThreadRef): void {
  const { ask, waits } = appAtomRegistry.get(messageTargetAtom(thread));
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const held = appAtomRegistry.get(choicesAtom).get(threadKey);
  if (ask) {
    if (!held || !("ask" in held) || held.draftKey !== ask.draftKey)
      choose(thread, { ask: ask.request.key, draftKey: ask.draftKey });
  } else if (waits) {
    aimAtConversation(thread);
  }
}

/** What was written for `ask`, or for nothing, is out, so the box speaks to whatever waits next. */
export function releaseTarget(thread: ScopedThreadRef, ask: string | null): void {
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const held = appAtomRegistry.get(choicesAtom).get(threadKey);
  if (held && (("ask" in held && held.ask) || null) === ask) choose(thread, null);
}
