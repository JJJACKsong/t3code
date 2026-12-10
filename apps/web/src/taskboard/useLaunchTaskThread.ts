import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ThreadId,
  type TaskboardEvent,
  type TaskboardTask,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useRouter } from "@tanstack/react-router";
import { msg } from "gt-react";
import { useContext, useState } from "react";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { m } from "~/i18n/messages";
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
import {
  buildTaskRelayPrompt,
  buildTaskThreadTitle,
  resolveTargetProjectForTask,
} from "./taskboard.logic";
import { taskboardEnvironment } from "./taskboardAtoms";

export function useNavigateToTaskThread(fallbackEnvironmentId: EnvironmentId | null) {
  const router = useRouter();
  return (threadId: string, eventEnvId?: string) => {
    const rawEnvId = eventEnvId?.trim() || fallbackEnvironmentId;
    if (!rawEnvId || !threadId.trim()) return;
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId: EnvironmentId.make(rawEnvId),
        threadId: ThreadId.make(threadId.trim()),
      }),
    });
  };
}

export function useLaunchTaskThread() {
  const registry = useContext(RegistryContext);
  const router = useRouter();
  const handleNewThread = useNewThreadHandler();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const [launchingTaskId, setLaunchingTaskId] = useState<number | null>(null);

  const launchTaskThread = async (
    environmentId: EnvironmentId,
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent> = [],
  ): Promise<boolean> => {
    if (launchingTaskId !== null) return false;
    setLaunchingTaskId(task.id);
    try {
      const projects = readProjects();
      let project = resolveTargetProjectForTask(task, projects, environmentId);

      if (!project) {
        const scratchResult = await runAtomCommand(
          registry,
          projectEnvironment.openScratch,
          { environmentId, input: {} },
          { label: "taskboard:open-scratch", reportFailure: false, reportDefect: true },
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
            title: m(msg("Could not start task thread")),
            description: m(msg("No project is available in this environment.")),
          }),
        );
        return false;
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

      const prompt = buildTaskRelayPrompt(task, events);
      const threadTitle = buildTaskThreadTitle(task);
      const hasUsableModel =
        modelSelection !== null &&
        modelSelection.model.trim().length > 0 &&
        modelSelection.instanceId !== NO_PROVIDER_MODEL_SELECTION.instanceId;

      if (!hasUsableModel) {
        await handleNewThread(scopeProjectRef(environmentId, project.id), { prompt });
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: m(msg("Opened pre-filled draft")),
            description: m(
              msg("No default model is configured in this environment. Pick a model to send."),
            ),
          }),
        );
        return true;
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
          titleSeed: threadTitle,
          runtimeMode: projectSettings.settings.defaultRuntimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          bootstrap: {
            createThread: {
              projectId: project.id,
              title: threadTitle,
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
        if (isAtomCommandInterrupted(startResult)) return false;
        const failure = squashAtomCommandFailure(startResult);
        await handleNewThread(scopeProjectRef(environmentId, project.id), { prompt });
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Switched to pre-filled draft")),
            description:
              thrownErrorMessage(failure, m) ??
              m(msg("Could not launch directly; opened a pre-filled draft instead.")),
          }),
        );
        return true;
      }

      const claimResult = await runAtomCommand(
        registry,
        taskboardEnvironment.claim,
        {
          environmentId,
          input: {
            id: task.id,
            threadId,
            threadTitle,
            actor: "user",
            envId: environmentId,
            ...(task.nextStep.trim() ? { nextStep: task.nextStep } : {}),
          },
        },
        { label: "taskboard:claim-launched", reportFailure: false, reportDefect: true },
      );
      if (claimResult._tag === "Failure" && !isAtomCommandInterrupted(claimResult)) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Thread started, but task claim failed")),
            description: thrownErrorMessage(squashAtomCommandFailure(claimResult), m) ?? undefined,
          }),
        );
      }

      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams({ environmentId, threadId }),
      });
      return true;
    } finally {
      setLaunchingTaskId(null);
    }
  };

  return { launchTaskThread, launchingTaskId };
}
