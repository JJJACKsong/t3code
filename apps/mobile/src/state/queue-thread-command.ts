import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import type { ServerConfig } from "@t3tools/contracts/server";

import * as Dialog from "../components/ui/Dialog";
import type { MessageResolver } from "../i18n/messages";
import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveThreadModelSelection,
} from "../lib/modelOptions";
import { readEnvironmentScope } from "./session";
import { enqueueThreadOutboxMessage } from "./thread-outbox";

/**
 * Queues a standalone text command such as `/goal clear`. It belongs to the thread itself, so it
 * leaves the composer draft alone, with the model and modes picked there.
 */
export async function queueThreadCommand(input: {
  readonly thread: EnvironmentThreadShell;
  readonly serverConfig: ServerConfig | null | undefined;
  readonly connected: boolean;
  readonly text: string;
  /** Waits for the work that runs, where steering it with the command is refused. */
  readonly afterRun?: boolean;
  readonly resolve: MessageResolver;
}): Promise<MessageId | null> {
  const { connected, resolve, serverConfig, thread } = input;
  if (connected && !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
    return null;
  }
  const modelSelection = resolveThreadModelSelection(serverConfig, thread);
  if (connected && isModelSelectionUnavailable(serverConfig, modelSelection, thread.projectId)) {
    const { title, detail } = describeUnavailableModelSelection(
      serverConfig,
      modelSelection,
      thread.projectId,
      resolve,
    );
    Dialog.alert(title, detail);
    return null;
  }
  const metadata = makeQueuedMessageMetadata();
  const messageId = MessageId.make(metadata.messageId);
  await enqueueThreadOutboxMessage({
    environmentId: thread.environmentId,
    threadId: thread.id,
    messageId,
    commandId: CommandId.make(metadata.commandId),
    text: input.text,
    restoreToDraft: false,
    attachments: [],
    modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    ...(input.afterRun ? { dispatchMode: "queue" as const } : {}),
    createdAt: metadata.createdAt,
  });
  return messageId;
}
