import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "./atom-registry";
import { abortComposerDraftOperations } from "./composerDraftOperations";
import type { QueuedThreadMessage } from "./thread-outbox";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  keepComposerDraftAdditions,
  scheduleUnusedComposerAttachmentCleanup,
} from "./use-composer-drafts";

const sendingDraftsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:new-task-sends"),
);

/** Whether the draft is on its way to the outbox, from whichever screen it was sent. */
export const newTaskSendingAtom = Atom.family((draftKey: string) =>
  Atom.make((get) => get(sendingDraftsAtom).has(draftKey)).pipe(
    Atom.withLabel("mobile:new-task-sending"),
  ),
);

function setSending(draftKey: string, sending: boolean) {
  const next = new Set(appAtomRegistry.get(sendingDraftsAtom));
  if (sending) next.add(draftKey);
  else next.delete(draftKey);
  appAtomRegistry.set(sendingDraftsAtom, next);
}

/**
 * Queues `message`, built from the draft as it is now, and takes what it carries out of the draft.
 * One draft sends one message at a time, however many screens show it, and what was added since
 * stays for the next. False when the draft was already on its way; throws when nothing was queued.
 */
export async function sendNewTaskDraft(
  draftKey: string,
  message: QueuedThreadMessage,
  enqueue: (message: QueuedThreadMessage) => Promise<void>,
  onQueued?: () => void,
): Promise<boolean> {
  if (appAtomRegistry.get(sendingDraftsAtom).has(draftKey)) return false;
  const sent = getComposerDraftSnapshot(draftKey);
  setSending(draftKey, true);
  try {
    await enqueue(message);
    onQueued?.();
    const { attachments } = getComposerDraftSnapshot(draftKey);
    if (!keepComposerDraftAdditions(draftKey, sent)) {
      // A pick still converting would otherwise resurrect this draft.
      abortComposerDraftOperations(draftKey);
      // The queued message owns the attachments now, so the sweep is deferred
      // until the write confirms it.
      clearComposerDraftContent(draftKey, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: true,
      });
    }
    scheduleUnusedComposerAttachmentCleanup(attachments);
    return true;
  } finally {
    setSending(draftKey, false);
  }
}
