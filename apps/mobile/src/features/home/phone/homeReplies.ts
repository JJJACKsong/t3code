import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { homeUnfinishedApproval, type HomeRequestRef } from "@t3tools/client-runtime/home-overview";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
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

/** What the user typed for a request, or the approval of a plan, until its machine has it. */
export interface HomeReply {
  readonly key: string;
  readonly request: HomeRequestRef;
  /** The question the text answers; null when the request takes one text. */
  readonly questionId: string | null;
  readonly approval: boolean;
  readonly text: string;
}

type Slot = Pick<HomeReply, "request" | "questionId" | "approval">;

// Kept among the composer drafts, which are saved on the phone and go with their machine.
const MARK = ":home-reply-";

export function homeReplyKey({ request, questionId, approval }: Slot): string {
  const slot = [request.thread.threadId, request.kind, request.id, questionId, approval];
  return `${request.thread.environmentId}${MARK}${encodeURIComponent(JSON.stringify(slot))}`;
}

function parseHomeReply(key: string, text: string): HomeReply | null {
  const at = key.lastIndexOf(MARK);
  if (at < 0) return null;
  const [threadId, kind, id, questionId, approval] = JSON.parse(
    decodeURIComponent(key.slice(at + MARK.length)),
  ) as [ThreadId, HomeRequestRef["kind"], string, string | null, boolean];
  const thread = scopeThreadRef(EnvironmentId.make(key.slice(0, at)), threadId);
  return { key, request: { kind, thread, id }, questionId, approval, text };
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

/** Threads whose plan was approved here without knowing yet that the agent got it. */
export const homeUnfinishedApprovalsAtom = Atom.make(
  (get): ReadonlySet<string> =>
    new Set(
      get(homeRepliesAtom).flatMap(({ approval, request: { thread } }) =>
        approval ? [scopedThreadKey(thread.environmentId, thread.threadId)] : [],
      ),
    ),
).pipe(Atom.withLabel("mobile:home-unfinished-approvals"));

export const withUnfinishedApprovals = (
  threads: ReadonlyArray<EnvironmentThreadShell>,
  approving: ReadonlySet<string>,
): ReadonlyArray<EnvironmentThreadShell> =>
  approving.size === 0
    ? threads
    : threads.map((thread) =>
        approving.has(scopedThreadKey(thread.environmentId, thread.id))
          ? homeUnfinishedApproval(thread)
          : thread,
      );

export const readHomeReply = (key: string): string => getComposerDraftSnapshot(key).text;

export function storeHomeReply(key: string, text: string): void {
  if (text === "") clearComposerDraft(key);
  else if (text !== readHomeReply(key)) setComposerDraftText(key, text);
}

/** Leaves what was typed after `sent` went out. */
export function takeSentHomeReply(key: string, sent: string): void {
  const added = textAddedSince(sent, readHomeReply(key));
  storeHomeReply(key, added.trim() === "" ? "" : added);
}

/** Text its request can no longer take waits in the message box of the thread that asked. */
export function returnToThreadDraft(thread: ScopedThreadRef, text: string): void {
  const key = scopedThreadKey(thread.environmentId, thread.threadId);
  const draft = getComposerDraftSnapshot(key).text;
  // The conversation's own cleanup may have put the same words there already.
  if (draft.includes(text.trim())) return;
  setComposerDraftText(key, appendUnsentAnswers(draft, [text.trim()]));
}
