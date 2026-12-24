import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useRouter } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useContext } from "react";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { newMessageId, newThreadId } from "~/lib/utils";
import {
  NO_PROVIDER_MODEL_SELECTION,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProjects } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { environmentServerConfigsAtom } from "~/state/server";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "~/types";

export interface LaunchEnvironmentThreadResult {
  readonly ok: boolean;
  readonly startedDirectly: boolean;
  readonly threadId?: ThreadId;
  readonly threadTitle?: string;
}

export interface LaunchEnvironmentThreadInput {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly prompt: string;
  readonly preferredProject?: EnvironmentProject | null;
  readonly navigateOnDirectStart?: boolean;
  readonly errorTitle?: string;
}

/**
 * Shared thread launcher for taskboard & canvas: starts a turn directly using the
 * project's resolved default model, or falls back to a pre-filled draft when no
 * model is configured or direct launch fails.
 */
export function useLaunchEnvironmentThread() {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const router = useRouter();
  const handleNewThread = useNewThreadHandler();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const launchEnvironmentThread = async (
    input: LaunchEnvironmentThreadInput,
  ): Promise<LaunchEnvironmentThreadResult> => {
    const { environmentId, prompt, title, navigateOnDirectStart = true } = input;
    const projects = readProjects();
    let project: EnvironmentProject | null = input.preferredProject ?? null;

    if (!project) {
      const scratchResult = await runAtomCommand(
        registry,
        projectEnvironment.openScratch,
        { environmentId, input: {} },
        { label: "thread-launch:open-scratch", reportFailure: false, reportDefect: true },
      );
      if (scratchResult._tag === "Success") {
        project = scratchResult.value;
      } else {
        project = projects.find((candidate) => candidate.environmentId === environmentId) ?? null;
      }
    }

    if (!project) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: input.errorTitle ?? m(msg`Could not start thread`),
          description: m(msg`No project is available in this environment.`),
        }),
      );
      return { ok: false, startedDirectly: false };
    }

    const envConfig = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    const serverSettings = envConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
    const providers = envConfig?.providers ?? [];
    const projectSettings = resolveProjectSettings(serverSettings, project.id, project);
    const configuredDefault = projectSettings.settings.defaultModelSelection ?? null;
    const fallbackResolution = resolveNewThreadModelSelection({
      defaultSelection:
        configuredDefault ??
        resolveProjectDefaultProviderModelSelection(providers, serverSettings, project.id),
      fallbackSelection: serverSettings.fallbackModelSelection ?? null,
      providers,
      settings: serverSettings,
      projectId: project.id,
      now: Date.now(),
    });
    const modelSelection = fallbackResolution.fallback
      ? fallbackResolution.selection
      : configuredDefault;

    const hasUsableModel =
      modelSelection !== null &&
      modelSelection.model.trim().length > 0 &&
      modelSelection.instanceId !== NO_PROVIDER_MODEL_SELECTION.instanceId;

    if (!hasUsableModel) {
      await handleNewThread(scopeProjectRef(environmentId, project.id as ProjectId), { prompt });
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: m(msg`Opened pre-filled draft`),
          description: m(
            msg`No default model is configured in this environment. Pick a model to send.`,
          ),
        }),
      );
      return { ok: true, startedDirectly: false };
    }

    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const startResult = await startThreadTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: prompt,
          attachments: [],
        },
        modelSelection,
        titleSeed: title,
        runtimeMode: projectSettings.settings.defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        bootstrap: {
          createThread: {
            projectId: project.id,
            title,
            modelSelection,
            runtimeMode: projectSettings.settings.defaultRuntimeMode,
            interactionMode: DEFAULT_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        resendAfterSocketLoss: false,
      },
    });

    if (startResult._tag === "Failure") {
      if (isAtomCommandInterrupted(startResult)) {
        return { ok: false, startedDirectly: false };
      }
      const failure = squashAtomCommandFailure(startResult);
      await handleNewThread(scopeProjectRef(environmentId, project.id as ProjectId), { prompt });
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg`Switched to pre-filled draft`),
          description:
            thrownErrorMessage(failure, m) ??
            m(msg`Could not launch directly; opened a pre-filled draft instead.`),
        }),
      );
      return { ok: true, startedDirectly: false };
    }

    if (navigateOnDirectStart) {
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams({ environmentId, threadId }),
      });
    }

    return {
      ok: true,
      startedDirectly: true,
      threadId,
      threadTitle: title,
    };
  };

  return { launchEnvironmentThread };
}
