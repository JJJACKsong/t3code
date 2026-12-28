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
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects } from "../../state/entities";
import { pendingThreadCreationOutcomesAtom } from "../../state/pending-thread-creation";
import { projectEnvironment } from "../../state/projects";
import { useTaskboardPeerHosts } from "../../state/taskboard";
import { threadOutboxManager } from "../../state/thread-outbox";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  composerDraftsAtom,
  createNewTaskDraft,
  getComposerDraftSnapshot,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { linkedThreadRouteParams } from "../threads/linkedThreadRoute";
import { startedTask } from "./taskboard-mobile";

interface TaskHistory {
  readonly events?: ReadonlyArray<TaskboardEvent> | undefined;
  readonly links?: ReadonlyArray<TaskboardLinkedTask> | undefined;
}

/** Leads from a task to its thread, or to the draft of a new one. */
export function useTaskThreads() {
  const gt = useGT();
  const navigation = useNavigation();
  const phone = useAndroidPhone();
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
      const prepared = await prepareStart(task, history, environmentId, projectFor, phone);
      if (current !== attempt.current) return;
      setLaunching(null);
      if ("thread" in prepared) {
        onLeave();
        navigation.dispatch(StackActions.push("Thread", prepared.thread));
        return;
      }
      Dialog.alert(
        gt`Could not start task thread`,
        prepared.reason === "no_project"
          ? gt`No project is available in this environment.`
          : (prepared.message ?? gt`Failed to prepare draft thread.`),
      );
    },
    open: (
      board: TaskboardEnvironmentOption,
      thread: string,
      environment?: string,
      linkedLabel?: string,
    ) => {
      const threadId = thread.trim();
      const environmentId = environment?.trim() || board.environmentId;
      if (!threadId) return;
      const direct = directEnvironments.some((env) => env.environmentId === environmentId);
      navigation.dispatch(
        !direct &&
          (board.kind === "peer" ||
            (linkedLabel !== undefined && environmentId !== board.environmentId))
          ? StackActions.push(
              "LinkedThread",
              linkedThreadRouteParams(
                {
                  environmentId: EnvironmentId.make(environmentId),
                  threadId: ThreadId.make(threadId),
                },
                {
                  viaEnvironmentId: board.hostEnvironmentId ?? board.environmentId,
                  label: linkedLabel ?? board.label,
                },
                null,
              ),
            )
          : StackActions.push("Thread", { environmentId, threadId }),
      );
    },
  };
}

async function prepareStart(
  task: TaskboardTask,
  { events = [], links = [] }: TaskHistory,
  environmentId: EnvironmentId,
  projectFor: (
    task: TaskboardTask,
    environmentId: EnvironmentId,
  ) => Promise<EnvironmentProject | null>,
  /** The thread takes the task over once it starts, and what was begun for it is opened again. */
  claims: boolean,
): Promise<
  | { readonly thread: NonNullable<ReactNavigation.RootParamList["Thread"]> }
  | { readonly reason: "no_project" | "error"; readonly message?: string | undefined }
> {
  try {
    const title = buildTaskThreadTitle(task);
    const claimed = claims ? { environmentId, id: task.id, title } : undefined;
    const prompt = buildTaskRelayPrompt(task, events, { links });
    const draftOf = (
      draftId: string,
      at: { readonly environmentId: EnvironmentId; readonly projectId: string },
    ) => ({
      thread: {
        draft: {
          requestId: uuidv4(),
          environmentId: String(at.environmentId),
          projectId: at.projectId,
          title,
          draftId,
        },
      },
    });
    await waitForComposerDraftsLoaded();
    const begun = claimed && beganOn(claimed);
    if (begun?.kind === "thread") {
      const { environmentId: machine, threadId } = begun.creation;
      return { thread: { environmentId: String(machine), threadId: String(threadId) } };
    }
    if (begun) {
      const draft = getComposerDraftSnapshot(begun.draftId);
      if (draft.text.trim() === "" && draft.attachments.length === 0)
        setComposerDraftText(begun.draftId, prompt);
      return draftOf(begun.draftId, begun.project);
    }
    const project = await projectFor(task, environmentId);
    if (!project) return { reason: "no_project" };
    const draftId = createNewTaskDraft({ environmentId, projectId: project.id, task: claimed });
    setComposerDraftText(draftId, prompt);
    return draftOf(draftId, { environmentId, projectId: project.id });
  } catch (error) {
    return { reason: "error", message: error instanceof Error ? error.message : undefined };
  }
}

function beganOn(task: { readonly environmentId: EnvironmentId; readonly id: number }) {
  const queued = appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom);
  const outcomes = Object.values(appAtomRegistry.get(pendingThreadCreationOutcomesAtom));
  return startedTask(task, appAtomRegistry.get(composerDraftsAtom), [
    ...Object.values(queued).flat(),
    ...outcomes.flatMap((outcome) => (outcome.kind === "delivered" ? [outcome.message] : [])),
  ]);
}
