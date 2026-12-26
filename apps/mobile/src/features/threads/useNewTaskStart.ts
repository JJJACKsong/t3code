import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import { threadContextsOutsideEnvironment } from "@t3tools/shared/composerContextReferences";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { composerContextSendBlockReason } from "../../lib/composerContext";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveSelectableModelSelection,
} from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  composerAttachmentsStillUploading,
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import { abortComposerDraftOperations } from "../../state/composerDraftOperations";
import { useEnvironmentServerConfig } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { enqueueThreadOutboxMessage, type QueuedThreadMessage } from "../../state/thread-outbox";
import {
  clearComposerDraftContent,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  scheduleUnusedComposerAttachmentCleanup,
} from "../../state/use-composer-drafts";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { useNewTaskFlow } from "./new-task-flow-provider";

/** Sends the draft of the enclosing new-task flow to the project it shows. One draft per mount. */
export function useNewTaskStart() {
  const gt = useGT();
  const m = useMessages();
  const flow = useNewTaskFlow();
  const [creationMetadata] = useState(makeTurnCommandMetadata);
  const starting = useRef(false);
  const { selectedProject } = flow;
  const environmentId = selectedProject?.environmentId ?? null;
  const connected = useRemoteEnvironmentRuntime(environmentId)?.connectionState === "connected";
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const attachmentBlockReason = selectedProject
    ? composerAttachmentUploadBlockReason(
        {
          environmentId: selectedProject.environmentId,
          attachments: flow.attachments,
          connected,
          serverConfig,
          states: uploadStates,
        },
        m,
      )
    : null;
  const attachmentsUploading =
    connected &&
    selectedProject !== null &&
    composerAttachmentsStillUploading({
      environmentId: selectedProject.environmentId,
      attachments: flow.attachments,
      serverConfig,
      states: uploadStates,
    });
  const queuesInsteadOfStarting = !connected || attachmentsUploading;
  const worktreeBlockReason =
    flow.workspaceMode === "worktree" &&
    (!flow.isGitRepoKnown || (flow.isGitRepo && !flow.selectedBranchName))
      ? gt`Choose a base branch before creating a worktree.`
      : null;

  /** Null when nothing was sent; the draft then keeps its content. */
  const start = async (
    onQueued?: (message: QueuedThreadMessage) => void,
  ): Promise<QueuedThreadMessage | null> => {
    const draftKey = flow.draftKey;
    if (!selectedProject || !draftKey || starting.current) return null;
    if (
      connected &&
      !readEnvironmentScope(selectedProject.environmentId, AuthOrchestrationOperateScope)
    ) {
      return null;
    }
    const draft = getComposerDraftSnapshot(draftKey);
    if (appAtomRegistry.get(composerContextImportsAtom)[draftKey]) return null;
    const modelSelection =
      resolveSelectableModelSelection(
        serverConfig,
        draft.modelSelection ?? null,
        selectedProject.id,
      ) ?? flow.selectedModel;
    const workspaceSelection = flow.resolveWorkspaceSelection(draft.workspaceSelection);
    if (
      attachmentBlockReason !== null ||
      !modelSelection ||
      (draft.text.trim().length === 0 && draft.attachments.length === 0) ||
      flow.submitting ||
      (workspaceSelection.mode === "worktree" && flow.isGitRepo && !workspaceSelection.branch)
    ) {
      return null;
    }
    if (
      connected &&
      isModelSelectionUnavailable(serverConfig, modelSelection, selectedProject.id)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        modelSelection,
        selectedProject.id,
        m,
      );
      Dialog.alert(title, detail);
      return null;
    }
    // Recovery may retain over-cap attachments; block send before uploading a turn the server would reject.
    if (draft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        gt`Too many attachments`,
        gt`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
      );
      return null;
    }
    const contextBlockReason = composerContextSendBlockReason(draft.context, m);
    if (contextBlockReason) {
      Dialog.alert(gt`Too much context`, contextBlockReason);
      return null;
    }
    const strandedThread = threadContextsOutsideEnvironment({
      text: draft.text,
      records: draft.context?.records ?? [],
      environmentId: selectedProject.environmentId,
      linkedEnvironments: flow.linkedEnvironments,
    })[0];
    if (strandedThread) {
      const owner = flow.environments.find(
        (environment) => environment.environmentId === strandedThread.environmentId,
      )?.environmentLabel;
      Dialog.alert(
        gt`Attached thread unavailable`,
        owner === undefined
          ? gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to its machine or remove it from the draft.`
          : gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to ${{ owner }} or remove it from the draft.`,
      );
      return null;
    }

    const message = flow.buildPendingTaskMessage(creationMetadata, {
      currentCheckoutBranch: queuesInsteadOfStarting ? null : flow.currentCheckoutBranchName,
    });
    if (!message) return null;
    // Persist locally before clearing or leaving the draft; server setup runs on the thread.
    starting.current = true;
    flow.setSubmitting(true);
    const queued = await settlePromise(() => enqueueThreadOutboxMessage(message));
    flow.setSubmitting(false);
    starting.current = false;
    if (AsyncResult.isFailure(queued)) {
      const error = squashAtomCommandFailure(queued);
      Dialog.alert(
        gt`Could not queue task`,
        errorDisplayMessage(error, m) ?? gt`The task could not be saved to the outbox.`,
      );
      return null;
    }
    onQueued?.(message);
    // A pick still converting would otherwise resurrect this draft.
    abortComposerDraftOperations(draftKey);
    const draftSnapshot = getComposerDraftSnapshot(draftKey);
    // The queued message owns the attachments now, so the sweep is deferred
    // until the write confirms it.
    clearComposerDraftContent(draftKey, {
      clearModelSelection: true,
      clearWorkspaceSelection: true,
      deferAttachmentCleanup: true,
    });
    scheduleUnusedComposerAttachmentCleanup(draftSnapshot.attachments);
    return message;
  };

  return {
    attachmentBlockReason,
    creationMetadata,
    start,
    worktreeBlockReason,
  };
}
