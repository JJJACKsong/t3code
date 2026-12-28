import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import { trimMessageText } from "@t3tools/shared/model";
import { getMessages, msg } from "gt-react-native";

import { makeQueuedMessageMetadata } from "../../../lib/commandMetadata";
import { resolveThreadModelSelection } from "../../../lib/modelOptions";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import { serverEnvironment } from "../../../state/server";
import { setThreadComposerError } from "../../../state/thread-composer-error";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
  type ComposerDraft,
} from "../../../state/use-composer-drafts";

/** Sends words to a conversation under its own settings, or leaves them in its message box. */
export async function sendAsMessage(
  thread: EnvironmentThreadShell,
  { text, attachments, context }: ComposerDraft,
): Promise<void> {
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  const settings = getComposerDraftSnapshot(threadKey);
  const serverConfig = appAtomRegistry.get(serverEnvironment.configValueAtom(thread.environmentId));
  const { messageId, commandId, createdAt } = makeQueuedMessageMetadata();
  try {
    await enqueueThreadOutboxMessage({
      environmentId: thread.environmentId,
      threadId: thread.id,
      messageId: MessageId.make(messageId),
      commandId: CommandId.make(commandId),
      text: trimMessageText(text),
      attachments,
      context,
      modelSelection: settings.modelSelection ?? resolveThreadModelSelection(serverConfig, thread),
      runtimeMode: settings.runtimeMode ?? thread.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      dispatchMode: "queue",
      createdAt,
    });
    scheduleUnusedComposerAttachmentCleanup(attachments);
  } catch {
    await mergeComposerDraftContent(threadKey, { text, context, attachments: [] }).catch(
      () => undefined,
    );
    appendComposerDraftAttachments(threadKey, attachments, { restore: true });
    const m = await getMessages();
    setThreadComposerError(threadKey, m(msg("Failed to save the queued message.")));
  }
}
