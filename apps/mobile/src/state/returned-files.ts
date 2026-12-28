import * as Atom from "effect/reactivity/Atom";

import type { DraftComposerAttachment } from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";
import {
  moveComposerDraftOperations,
  startComposerDraftOperation,
} from "./composerDraftOperations";
import {
  changeQuestionAttachmentPreparation,
  isQuestionAttachmentDraftKey,
} from "./question-attachments";
import {
  appendComposerDraftAttachments,
  clearComposerDraft,
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  replaceComposerDraftAttachments,
} from "./use-composer-drafts";

/** Conversations whose message box got something back that its request never took. */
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

/**
 * The drafts of closed requests whose files found no room in the message box, each with its
 * conversation. They never enter a message by themselves: it could go out with files its author
 * no longer thinks of.
 */
export const waitingFilesAtom = Atom.make<ReadonlyMap<string, string>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:waiting-files"),
);

export const waitingFileCountAtom = Atom.family((threadKey: string) =>
  Atom.make((get) => {
    const waiting = [...get(waitingFilesAtom)].filter(([, thread]) => thread === threadKey);
    if (waiting.length === 0) return 0;
    const drafts = get(composerDraftsAtom);
    return waiting.reduce((sum, [key]) => sum + (drafts[key]?.attachments.length ?? 0), 0);
  }).pipe(Atom.withLabel("mobile:waiting-file-count")),
);

let showsWaitingFiles = false;
/** Files an earlier run of the app left in a draft without words, which may have waited there. */
let leftBefore: ReadonlySet<string> | null = null;

/** Lets files wait for the user, which only a page that says so may ask for. */
export function watchWaitingFiles(): () => void {
  showsWaitingFiles = true;
  const stop = appAtomRegistry.subscribe(
    composerDraftsLoadedAtom,
    (loaded) => {
      if (!loaded || leftBefore !== null) return;
      leftBefore = new Set(
        Object.entries(appAtomRegistry.get(composerDraftsAtom)).flatMap(([key, draft]) =>
          draft.text === "" && draft.attachments.length > 0 ? [key] : [],
        ),
      );
    },
    { immediate: true },
  );
  return () => {
    showsWaitingFiles = false;
    stop();
  };
}

/** Puts the files that wait into the message, as the user asked. False when some did not fit. */
export function placeWaitingFiles(threadKey: string): boolean {
  let fitted = true;
  for (const [key, waitsFor] of appAtomRegistry.get(waitingFilesAtom)) {
    if (waitsFor !== threadKey) continue;
    if (!moveQuestionAttachmentsToThread(key, threadKey)) {
      fitted = false;
      continue;
    }
    appAtomRegistry.update(
      waitingFilesAtom,
      (all) => new Map([...all].filter(([waiting]) => waiting !== key)),
    );
  }
  return fitted;
}

export function appendUnsentQuestionAttachments(
  threadKey: string,
  attachments: Parameters<typeof appendComposerDraftAttachments>[1],
  allOrNothing = false,
): number {
  const { text } = getComposerDraftSnapshot(threadKey);
  // Chips go after the draft's text, never over a selection the user left in it.
  return appendComposerDraftAttachments(threadKey, attachments, {
    appendReference: true,
    insertion: { text, start: text.length, end: text.length },
    allOrNothing,
  });
}

/**
 * Moves a question draft's attachments to the thread draft. When the thread draft has no room
 * for all of them it moves none and returns false: what it rejects would be deleted.
 */
export function moveQuestionAttachmentsToThread(key: string, threadKey: string): boolean {
  const { attachments } = getComposerDraftSnapshot(key);
  if (attachments.length === 0) return true;
  if (appendUnsentQuestionAttachments(threadKey, attachments, true) > 0) return false;
  clearComposerDraft(key);
  return true;
}

/** Gives the files of a closed request back to its conversation, with those still being added. */
export function returnFiles(key: string, threadKey: string): void {
  moveComposerDraftOperations(key, threadKey);
  const { attachments, text } = getComposerDraftSnapshot(key);
  if (attachments.length === 0) {
    if (text === "") clearComposerDraft(key);
    return;
  }
  markReplyReturned(threadKey, true);
  if (
    showsWaitingFiles &&
    (leftBefore?.has(key) === true ||
      appendUnsentQuestionAttachments(threadKey, attachments, true) > 0)
  ) {
    appAtomRegistry.update(waitingFilesAtom, (all) => new Map(all).set(key, threadKey));
    return;
  }
  if (!showsWaitingFiles) appendUnsentQuestionAttachments(threadKey, attachments);
  // Words that are drafted beside the files are settled with the reply they belong to.
  if (text === "") clearComposerDraft(key);
  else replaceComposerDraftAttachments(key, []);
}

/** Files on their way into a draft, which its request may leave before they are ready. */
export function startAddingFiles(key: string) {
  const operation = startComposerDraftOperation(key, { follows: true });
  const answers = isQuestionAttachmentDraftKey(key);
  // The answer waits for them, as it does for an upload.
  if (answers) changeQuestionAttachmentPreparation(key, 1);
  return {
    signal: operation.signal,
    add: (files: ReadonlyArray<DraftComposerAttachment>, append: () => number): number => {
      const now = operation.draftKey();
      if (now === key) return append();
      const rejected = appendComposerDraftAttachments(key, files);
      returnFiles(key, now);
      return rejected;
    },
    finish: () => {
      operation.finish();
      if (answers) changeQuestionAttachmentPreparation(key, -1);
    },
  };
}
