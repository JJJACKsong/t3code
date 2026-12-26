import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { HomeRequestRef } from "@t3tools/client-runtime/home-overview";
import { appendUnsentAnswers, textAddedSince } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import { questionAttachmentDraftKey } from "../../../state/question-attachments";
import {
  clearComposerDraft,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  setComposerDraftText,
  type ComposerDraft,
} from "../../../state/use-composer-drafts";

/** What the user typed for a request, until its machine has it. */
export interface HomeReply {
  readonly key: string;
  readonly request: HomeRequestRef;
  /** The question the text answers; null when the request takes one text. */
  readonly questionId: string | null;
  readonly text: string;
  /** How many files wait with the text of a request that is not a question. */
  readonly files: number;
}

// Kept among the composer drafts, which are saved on the phone and go with their machine.
const MARK = ":home-reply-";
const QUESTION = /^(.+):question-(%22.*?%22)-(.+)$/;

/** The composer draft of one request, or of one question of it, for its text and its files. */
export function homeReplyKey(request: HomeRequestRef, questionId: string | null): string {
  const { environmentId, threadId } = request.thread;
  if (request.kind === "question" && questionId !== null) {
    return questionAttachmentDraftKey(environmentId, threadId, request.id, questionId);
  }
  const slot = [threadId, request.kind, request.id, questionId];
  return `${environmentId}${MARK}${encodeURIComponent(JSON.stringify(slot))}`;
}

function parseHomeReply(key: string, { text, attachments }: ComposerDraft): HomeReply | null {
  const at = key.lastIndexOf(MARK);
  if (at < 0) {
    // Files alone leave with their question, on every platform.
    const [, environment, thread, slot] = (text !== "" && QUESTION.exec(key)) || [];
    if (!environment || !thread || !slot) return null;
    const [id, questionId] = JSON.parse(decodeURIComponent(slot)) as [string, string];
    const threadId = JSON.parse(decodeURIComponent(thread)) as ThreadId;
    const request = {
      kind: "question" as const,
      thread: scopeThreadRef(EnvironmentId.make(environment), threadId),
      id,
    };
    return { key, request, questionId, text, files: 0 };
  }
  if (text === "" && attachments.length === 0) return null;
  const [threadId, kind, id, questionId] = JSON.parse(
    decodeURIComponent(key.slice(at + MARK.length)),
  ) as [ThreadId, HomeRequestRef["kind"], string, string | null];
  const thread = scopeThreadRef(EnvironmentId.make(key.slice(0, at)), threadId);
  return { key, request: { kind, thread, id }, questionId, text, files: attachments.length };
}

export const homeRepliesAtom = Atom.make((get): ReadonlyArray<HomeReply> =>
  Object.entries(get(composerDraftsAtom)).flatMap(
    ([key, draft]) => parseHomeReply(key, draft) ?? [],
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<HomeReply>>(
    (a, b) =>
      a.length === b.length &&
      a.every(
        (item, index) =>
          item.key === b[index]!.key &&
          item.text === b[index]!.text &&
          item.files === b[index]!.files,
      ),
  ),
  Atom.withLabel("mobile:home-replies"),
);

export const readHomeReply = (key: string): string => getComposerDraftSnapshot(key).text;

export function storeHomeReply(key: string, text: string): void {
  if (text === "" && getComposerDraftSnapshot(key).attachments.length === 0)
    clearComposerDraft(key);
  else if (text !== readHomeReply(key)) setComposerDraftText(key, text);
}

// Only for a send whose outcome never arrives, so a restart may forget it.
const sentAs = new Map<string, string>();

export const recordSentHomeReply = (key: string, text: string) => void sentAs.set(key, text);
export const homeReplySentAs = (key: string) => sentAs.get(key);

/** Leaves what was typed after the reply went out. */
export function takeSentHomeReply(key: string, sent: string): void {
  sentAs.delete(key);
  const added = textAddedSince(sent, readHomeReply(key));
  storeHomeReply(key, added.trim() === "" ? "" : added);
}

/** Conversations whose message box got words back that their request never took. */
export const returnedRepliesAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:returned-replies"),
);

export function markReplyReturned(threadKey: string, returned: boolean): void {
  if (appAtomRegistry.get(returnedRepliesAtom).has(threadKey) === returned) return;
  appAtomRegistry.update(returnedRepliesAtom, (all) => {
    const next = new Set(all);
    if (returned) next.add(threadKey);
    else next.delete(threadKey);
    return next;
  });
}

/** Text its request can no longer take waits in the message box of the thread that asked. */
export function returnToThreadDraft(thread: ScopedThreadRef, text: string): void {
  const key = scopedThreadKey(thread.environmentId, thread.threadId);
  setComposerDraftText(key, appendUnsentAnswers(getComposerDraftSnapshot(key).text, [text.trim()]));
}
