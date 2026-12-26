import {
  buildTaskRelayPrompt,
  buildTaskThreadTitle,
  resolveTargetProjectForTask,
  type TaskboardEnvironmentOption,
} from "@t3tools/client-runtime/taskboard";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardEvent,
  TaskboardLinkedTask,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useTaskboardPeerHosts } from "../../state/taskboard";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { linkedThreadRouteParams } from "../threads/linkedThreadRoute";

interface TaskHistory {
  readonly events?: ReadonlyArray<TaskboardEvent> | undefined;
  readonly links?: ReadonlyArray<TaskboardLinkedTask> | undefined;
}

/** Leads from a task to its thread, or to the draft of a new one. */
export function useTaskThreads() {
  const gt = useGT();
  const navigation = useNavigation();
  const projects = useProjects();
  const { directEnvironments } = useTaskboardPeerHosts();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const [launching, setLaunching] = useState<{
    readonly environmentId: EnvironmentId;
    readonly taskId: number;
  } | null>(null);
  const attempt = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a draft that is ready after the board closed must not open over another page
  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );

  const projectFor = async (task: TaskboardTask, environmentId: EnvironmentId) => {
    const known = resolveTargetProjectForTask(task, projects, environmentId);
    if (known) return known;
    const scratch = await openScratch({ environmentId, input: {} });
    return scratch._tag === "Success"
      ? scratch.value
      : (projects.find((project) => project.environmentId === environmentId) ?? null);
  };

  return {
    launching,
    /** Drops a launch that is still being prepared. */
    forget: () => {
      attempt.current += 1;
      setLaunching(null);
    },
    launch: async (
      board: TaskboardEnvironmentOption,
      task: TaskboardTask,
      history: TaskHistory,
      onLeave: () => void,
    ) => {
      if (board.kind !== "direct" || launching !== null) return;
      const { environmentId } = board;
      const current = attempt.current + 1;
      attempt.current = current;
      setLaunching({ environmentId, taskId: task.id });
      const prepared = await prepareDraft(task, history, environmentId, projectFor);
      if (current !== attempt.current) return;
      setLaunching(null);
      if ("draft" in prepared) {
        onLeave();
        navigation.dispatch(StackActions.push("Thread", { draft: prepared.draft }));
        return;
      }
      Dialog.alert(
        gt`Could not start task thread`,
        prepared.reason === "no_project"
          ? gt`No project is available in this environment.`
          : (prepared.message ?? gt`Failed to prepare draft thread.`),
      );
    },
    open: (board: TaskboardEnvironmentOption, thread: string, environment?: string) => {
      const threadId = thread.trim();
      const environmentId = environment?.trim() || board.environmentId;
      if (!threadId) return;
      const direct = directEnvironments.some((env) => env.environmentId === environmentId);
      navigation.dispatch(
        !direct && board.kind === "peer"
          ? StackActions.push(
              "LinkedThread",
              linkedThreadRouteParams(
                {
                  environmentId: EnvironmentId.make(environmentId),
                  threadId: ThreadId.make(threadId),
                },
                { viaEnvironmentId: board.hostEnvironmentId, label: board.label },
                null,
              ),
            )
          : StackActions.push("Thread", { environmentId, threadId }),
      );
    },
  };
}

async function prepareDraft(
  task: TaskboardTask,
  { events = [], links = [] }: TaskHistory,
  environmentId: EnvironmentId,
  projectFor: (
    task: TaskboardTask,
    environmentId: EnvironmentId,
  ) => Promise<EnvironmentProject | null>,
): Promise<
  | { readonly draft: NonNullable<ReactNavigation.RootParamList["Thread"]>["draft"] }
  | { readonly reason: "no_project" | "error"; readonly message?: string | undefined }
> {
  try {
    const project = await projectFor(task, environmentId);
    if (!project) return { reason: "no_project" };
    await waitForComposerDraftsLoaded();
    const draftId = createNewTaskDraft({ environmentId, projectId: project.id });
    setComposerDraftText(draftId, buildTaskRelayPrompt(task, events, { links }));
    return {
      draft: {
        requestId: uuidv4(),
        environmentId: String(environmentId),
        projectId: String(project.id),
        title: buildTaskThreadTitle(task),
        draftId,
      },
    };
  } catch (error) {
    return { reason: "error", message: error instanceof Error ? error.message : undefined };
  }
}
