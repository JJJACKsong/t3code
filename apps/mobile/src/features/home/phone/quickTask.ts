import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { readNewThreadProject } from "../../../state/new-thread-project";
import { mobilePreferencesAtom } from "../../../state/preferences";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  retargetNewTaskDraft,
} from "../../../state/use-composer-drafts";
import { newTaskDestination } from "../../threads/new-task-project-selection";

/** One opening of the sheet. The draft outlives it, so text that was not sent is still there. */
export interface QuickTask {
  readonly flowKey: string;
  /** Null until a project is chosen. */
  readonly draftId: string | null;
}

const newFlowKey = () => `quick-task:${uuidv4()}`;

/** Points the task's draft at a project, taking its text along. */
export function pointQuickTask(
  task: QuickTask,
  project: Pick<EnvironmentProject, "environmentId" | "id">,
): QuickTask {
  const target = { environmentId: project.environmentId, projectId: project.id };
  if (task.draftId === null) return { ...task, draftId: createNewTaskDraft(target) };
  retargetNewTaskDraft(task.draftId, target);
  return task;
}

/** Goes on with what was added to a task after it was sent; each send needs an opening of its own. */
export function continueQuickTask(task: QuickTask): QuickTask {
  return { ...task, flowKey: newFlowKey() };
}

/** Text left from last time stays with its project; otherwise the last used project is preset. */
export function openQuickTask(
  previous: QuickTask | null,
  projects: ReadonlyArray<EnvironmentProject>,
): QuickTask {
  const flowKey = newFlowKey();
  const draft = previous?.draftId ? getComposerDraftSnapshot(previous.draftId) : null;
  // A sent draft is gone, and its id with it.
  const task = { flowKey, draftId: draft?.project ? previous!.draftId : null };
  if (draft?.project && (draft.text.trim() !== "" || draft.attachments.length > 0)) return task;
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const { environmentId, projectId } = newTaskDestination({
    projects,
    requestId: flowKey,
    useLastProject: saved?.useLastProjectForNewThreads,
    currentProject: undefined,
    filteredProject: undefined,
    lastProject: saved?.lastThreadProject,
    onReadyMachine: readNewThreadProject,
  }).draft;
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  return project ? pointQuickTask(task, project) : task;
}
