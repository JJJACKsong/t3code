import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { HomeRequestRef } from "@t3tools/client-runtime/home-overview";
import { appendUnsentAnswers, textAddedSince } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import {
  clearComposerDraft,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../../../state/use-composer-drafts";

/** What the user typed for a request, until its machine has it. */
export interface HomeReply {
  readonly key: string;
  readonly request: HomeRequestRef;
  /** The question the text answers; null when the request takes one text. */
  readonly questionId: string | null;
  readonly text: string;
}

// Kept among the composer drafts, which are saved on the phone and go with their machine.
const MARK = ":home-reply-";

export function homeReplyKey(request: HomeRequestRef, questionId: string | null): string {
  const slot = [request.thread.threadId, request.kind, request.id, questionId];
  return `${request.thread.environmentId}${MARK}${encodeURIComponent(JSON.stringify(slot))}`;
}

function parseHomeReply(key: string, text: string): HomeReply | null {
  const at = key.lastIndexOf(MARK);
  if (at < 0) return null;
  const [threadId, kind, id, questionId] = JSON.parse(
    decodeURIComponent(key.slice(at + MARK.length)),
  ) as [ThreadId, HomeRequestRef["kind"], string, string | null];
  const thread = scopeThreadRef(EnvironmentId.make(key.slice(0, at)), threadId);
  return { key, request: { kind, thread, id }, questionId, text };
}

export const homeRepliesAtom = Atom.make((get): ReadonlyArray<HomeReply> =>
  Object.entries(get(composerDraftsAtom)).flatMap(
    ([key, draft]) => parseHomeReply(key, draft.text) ?? [],
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<HomeReply>>(
    (a, b) =>
      a.length === b.length &&
      a.every((item, index) => item.key === b[index]!.key && item.text === b[index]!.text),
  ),
  Atom.withLabel("mobile:home-replies"),
);

export const readHomeReply = (key: string): string => getComposerDraftSnapshot(key).text;

export function storeHomeReply(key: string, text: string): void {
  if (text === "") clearComposerDraft(key);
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

/** Text its request can no longer take waits in the message box of the thread that asked. */
export function returnToThreadDraft(thread: ScopedThreadRef, text: string): void {
  const key = scopedThreadKey(thread.environmentId, thread.threadId);
  setComposerDraftText(key, appendUnsentAnswers(getComposerDraftSnapshot(key).text, [text.trim()]));
}
