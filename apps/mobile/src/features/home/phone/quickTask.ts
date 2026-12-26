import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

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

type ProjectTarget = Pick<EnvironmentProject, "environmentId" | "id">;

/** The drafts written in the sheet, last opened first. A foldable drops Home when it opens. */
const quickDraftIdsAtom = Atom.make<ReadonlyArray<string>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:quick-draft-ids"),
);

const newFlowKey = () => `quick-task:${uuidv4()}`;

const openDraft = (draftId: string): QuickTask => {
  appAtomRegistry.update(quickDraftIdsAtom, (ids) => [
    draftId,
    ...ids.filter((id) => id !== draftId),
  ]);
  return { flowKey: newFlowKey(), draftId };
};

/** A sent draft lost its project along with its text. */
const keptDrafts = () =>
  appAtomRegistry.get(quickDraftIdsAtom).flatMap((id) => {
    const draft = getComposerDraftSnapshot(id);
    return draft.project ? [{ id, draft, project: draft.project }] : [];
  });

/** Opens what was written for a project before, or a new draft; those of others stay as they are. */
export function openQuickTaskIn(project: ProjectTarget): QuickTask {
  const kept = keptDrafts().find(
    (draft) =>
      draft.project.environmentId === project.environmentId &&
      draft.project.projectId === project.id,
  );
  return openDraft(
    kept?.id ?? createNewTaskDraft({ environmentId: project.environmentId, projectId: project.id }),
  );
}

/** The user chose where the open task goes, and its text goes along. */
export function pointQuickTask(task: QuickTask, project: ProjectTarget): QuickTask {
  if (task.draftId === null) return openQuickTaskIn(project);
  retargetNewTaskDraft(task.draftId, {
    environmentId: project.environmentId,
    projectId: project.id,
  });
  return task;
}

/** Goes on with what was added to a task after it was sent; each send needs an opening of its own. */
export function continueQuickTask(task: QuickTask): QuickTask {
  return { ...task, flowKey: newFlowKey() };
}

/** Goes back to what was written last; with nothing written, the last used project is preset. */
export function openQuickTask(projects: ReadonlyArray<EnvironmentProject>): QuickTask {
  const written = keptDrafts().find(
    ({ draft }) => draft.text.trim() !== "" || draft.attachments.length > 0,
  );
  if (written) return openDraft(written.id);
  const flowKey = newFlowKey();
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
  return project ? openQuickTaskIn(project) : { flowKey, draftId: null };
}
