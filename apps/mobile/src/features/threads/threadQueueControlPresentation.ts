import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-react-native";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import {
  composerFileLinksToPlainText,
  SKILL_MENTION_PATTERN,
} from "@t3tools/shared/composerInlineTokens";
import { isSlashCommand } from "@t3tools/shared/composerTrigger";
import type { ThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";

export const REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL = msg("Remove queued message");

export interface ThreadQueueRowControls {
  readonly canDismiss: boolean;
  readonly canEdit: boolean;
  readonly canSend: boolean;
  readonly dismissAccessibilityLabel: string;
  readonly displayText: string;
  readonly isEditing: boolean;
}

export function resolveThreadQueueRowControls(input: {
  readonly busy: boolean;
  readonly canPromoteToSteer: boolean;
  readonly canSendNow: boolean;
  /** Something else holds the composer, such as an open question. */
  readonly editBlocked?: boolean;
  readonly isEditing?: boolean;
  /** An edit save is in flight, so switching edits would discard the saving draft. */
  readonly isSavingEdit?: boolean;
  /** A guest's message keeps the guest's words; the owner can cancel it, not rewrite it. */
  readonly isGuestMessage?: boolean;
  readonly text: string;
}): ThreadQueueRowControls {
  const mutationEnabled = !input.busy;
  const isEditing = input.isEditing === true;

  return {
    canDismiss: !input.busy,
    // Re-opening the row already in the composer would reload it and throw
    // away whatever has been typed since.
    canEdit:
      mutationEnabled &&
      !isEditing &&
      input.isSavingEdit !== true &&
      input.isGuestMessage !== true &&
      input.editBlocked !== true,
    canSend: mutationEnabled && (input.canPromoteToSteer || input.canSendNow) && !isEditing,
    dismissAccessibilityLabel: REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL,
    // Editing and sending keep the original text so quoted citations stay linked.
    displayText: isAttachmentOnlyBootstrapPrompt(input.text)
      ? ""
      : assistantCitationsToPlainText(
          composerFileLinksToPlainText(
            replaceComposerContextReferences(input.text, (reference) => reference.label),
          ),
        ).trim(),
    isEditing,
  };
}

/** What sending a queued message now does, as the server decides it. */
export type QueuedMessageWay =
  | "start"
  | "skip-compaction"
  | "restart"
  | "live"
  /** The turn is still starting, and takes the message as soon as it runs without stopping. */
  | "when-ready"
  /** Only its place changes: it waits for a turn of its own. */
  | "first"
  | "is-first";

/** Null when nothing but waiting is possible. */
export function queuedMessageWay(
  workflow: Pick<
    ThreadQueueWorkflowState,
    | "activeRun"
    | "canPromoteToSteer"
    | "canSendNow"
    | "promoteSkipsCompaction"
    | "queuedRuns"
    | "takesLive"
    | "takesLiveOnceRunning"
  >,
  index: number,
  provider: {
    /** The provider the message goes to, which may be another than the running turn's. */
    readonly instanceId: string;
    readonly skills: ReadonlyArray<{ readonly name: string }>;
  },
): QueuedMessageWay | null {
  const { activeRun } = workflow;
  const queued = workflow.queuedRuns[index];
  if (queued === undefined) return null;
  if (workflow.canSendNow) return "start";
  if (workflow.promoteSkipsCompaction) return "skip-compaction";
  if (activeRun === null || !workflow.canPromoteToSteer || queued.stopBlocksPromotion) return null;
  if (queued.startsOwnTurn) return null;
  if (queued.stopsTurn) return "restart";
  const message = { text: queued.message?.text ?? queued.text, attachments: queued.attachments };
  const names = new Set(provider.skills.map((skill) => skill.name));
  const namesSkill = [...message.text.matchAll(SKILL_MENTION_PATTERN)].some((match) =>
    names.has(match[2] ?? ""),
  );
  if (isSlashCommand(message) || namesSkill) return index === 0 ? "is-first" : "first";
  const running = activeRun.status === "running";
  const takes = running ? workflow.takesLive : workflow.takesLiveOnceRunning;
  // The server would stop the turn or not, and nothing here says which.
  if (takes === null) return null;
  const live = takes === "anything" || (takes === "words" && message.attachments.length === 0);
  if (!live || provider.instanceId !== activeRun.providerInstanceId) return "restart";
  return running ? "live" : "when-ready";
}

export function buildCancelQueuedRunCommand(input: {
  readonly environmentId: EnvironmentId;
  readonly runId: RunId;
  readonly threadId: ThreadId;
}): {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly runId: RunId;
    readonly threadId: ThreadId;
  };
} {
  return {
    environmentId: input.environmentId,
    input: {
      runId: input.runId,
      threadId: input.threadId,
    },
  };
}
