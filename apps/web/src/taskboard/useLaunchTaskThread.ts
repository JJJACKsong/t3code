import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardEvent,
  TaskboardLinkedTask,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import { useRouter } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useContext, useState } from "react";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useLaunchEnvironmentThread } from "~/hooks/useLaunchEnvironmentThread";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { readProjects } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  buildTaskRelayPrompt,
  buildTaskThreadTitle,
  resolveTargetProjectForTask,
} from "@t3tools/client-runtime/taskboard";
import { taskboardEnvironment } from "./taskboardAtoms";

export function useNavigateToTaskThread(
  fallbackEnvironmentId: EnvironmentId | null,
  viaEnvironmentId?: EnvironmentId | null,
) {
  const router = useRouter();
  const connected = useConnectedEnvironmentIds();
  return (threadId: string, eventEnvId?: string, linkedLabel?: string) => {
    const rawEnvId = eventEnvId?.trim() || fallbackEnvironmentId;
    const trimmedThreadId = threadId.trim();
    if (!rawEnvId || !trimmedThreadId) return;
    const via =
      viaEnvironmentId ??
      (linkedLabel !== undefined && !connected.includes(EnvironmentId.make(rawEnvId))
        ? fallbackEnvironmentId
        : null);
    if (via && rawEnvId !== via) {
      void router.navigate({
        to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
        params: {
          viaEnvironmentId: via,
          linkedEnvironmentId: EnvironmentId.make(rawEnvId),
          linkedThreadId: ThreadId.make(trimmedThreadId),
        },
      });
      return;
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId: EnvironmentId.make(rawEnvId),
        threadId: ThreadId.make(trimmedThreadId),
      }),
    });
  };
}

interface LaunchTaskOptions {
  readonly preferredProject?: EnvironmentProject | null;
  readonly extraInstruction?: string;
  readonly prompt?: string;
  readonly links?: ReadonlyArray<TaskboardLinkedTask>;
}

export function useLaunchTaskThread() {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const router = useRouter();
  const { launchEnvironmentThread } = useLaunchEnvironmentThread();
  const [launchingTaskId, setLaunchingTaskId] = useState<number | null>(null);

  const runLaunchTaskThread = async (
    environmentId: EnvironmentId,
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent>,
    options?: LaunchTaskOptions,
  ): Promise<boolean> => {
    const preferredProject =
      options?.preferredProject ?? resolveTargetProjectForTask(task, readProjects(), environmentId);
    const threadTitle = buildTaskThreadTitle(task);
    const prompt = options?.prompt ?? buildTaskRelayPrompt(task, events, options);

    const launchResult = await launchEnvironmentThread({
      environmentId,
      title: threadTitle,
      prompt,
      preferredProject,
      navigateOnDirectStart: false,
      errorTitle: m(msg`Could not start task thread`),
    });

    if (!launchResult.ok) return false;
    if (!launchResult.startedDirectly || !launchResult.threadId) {
      return true;
    }

    const claimResult = await runAtomCommand(
      registry,
      taskboardEnvironment.claim,
      {
        environmentId,
        input: {
          id: task.id,
          threadId: launchResult.threadId,
          threadTitle,
          actor: "user",
          envId: environmentId,
        },
      },
      { label: "taskboard:claim-launched", reportFailure: false, reportDefect: true },
    );
    if (claimResult._tag === "Failure" && !isAtomCommandInterrupted(claimResult)) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg`Thread started, but task claim failed`),
          description: thrownErrorMessage(squashAtomCommandFailure(claimResult), m) ?? undefined,
        }),
      );
    }

    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId: launchResult.threadId }),
    });
    return true;
  };

  const launchTaskThread = (
    environmentId: EnvironmentId,
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent> = [],
    options?: LaunchTaskOptions,
  ): Promise<boolean> => {
    if (launchingTaskId !== null) return Promise.resolve(false);
    setLaunchingTaskId(task.id);
    return runLaunchTaskThread(environmentId, task, events, options).finally(() =>
      setLaunchingTaskId(null),
    );
  };

  return { launchTaskThread, launchingTaskId };
}
