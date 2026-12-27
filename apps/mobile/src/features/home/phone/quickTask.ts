import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { newTaskSendingAtom } from "../../../state/new-task-sends";
import { readNewThreadProject } from "../../../state/new-thread-project";
import { mobilePreferencesAtom } from "../../../state/preferences";
import {
  composerDraftsAtom,
  createNewTaskDraft,
  getComposerDraftSnapshot,
  retargetNewTaskDraft,
  type ComposerDraft,
} from "../../../state/use-composer-drafts";
import { newTaskDestination } from "../../threads/new-task-project-selection";

/** One opening of the sheet. The draft outlives it, so text that was not sent is still there. */
export interface QuickTask {
  readonly flowKey: string;
  /** Null until a project is chosen. */
  readonly draftId: string | null;
}

type ProjectTarget = Pick<EnvironmentProject, "environmentId" | "id">;

const contentOf = (draft: ComposerDraft) =>
  [draft.text, ...draft.attachments.map(({ id }) => id)].join("\0");

/** Every draft opened in the sheet, with what it holds and when that last changed, as a count. */
const quickDrafts = new Map<string, { readonly content: string; readonly changed: number }>();
let changes = 0;

// Only writing makes a draft the latest one; the full page writes into the same drafts.
appAtomRegistry.subscribe(composerDraftsAtom, (drafts) => {
  for (const [id, known] of quickDrafts) {
    const draft = drafts[id];
    // A sent draft lost its project along with its text.
    if (!draft?.project) quickDrafts.delete(id);
    else if (contentOf(draft) !== known.content) {
      changes += 1;
      quickDrafts.set(id, { content: contentOf(draft), changed: changes });
    }
  }
});

const newFlowKey = () => `quick-task:${uuidv4()}`;

const openDraft = (draftId: string): QuickTask => {
  if (!quickDrafts.has(draftId)) {
    const content = contentOf(getComposerDraftSnapshot(draftId));
    quickDrafts.set(draftId, { content, changed: 0 });
  }
  return { flowKey: newFlowKey(), draftId };
};

const isWritten = (draft: ComposerDraft) =>
  draft.text.trim() !== "" || draft.attachments.length > 0;

/** Those that say something first, and of these the one written to last. */
const keptDrafts = () =>
  [...quickDrafts]
    .flatMap(([id, { changed }]) => {
      const draft = getComposerDraftSnapshot(id);
      return draft.project && !appAtomRegistry.get(newTaskSendingAtom(id))
        ? [{ id, changed, written: isWritten(draft), project: draft.project }]
        : [];
    })
    .sort((a, b) => Number(b.written) - Number(a.written) || b.changed - a.changed);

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

/**
 * Goes back to what was written last, for the machine on screen if there is one; with nothing
 * written, the last used project is preset, unless it is on another machine than that.
 */
export function openQuickTask(
  projects: ReadonlyArray<EnvironmentProject>,
  onlyOn: EnvironmentId | null,
): QuickTask {
  const drafts = keptDrafts().filter((draft) => draft.written);
  const written = drafts.find(({ project }) => project.environmentId === onlyOn) ?? drafts[0];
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
    onlyOn,
    onReadyMachine: readNewThreadProject,
  }).draft;
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  return project ? openQuickTaskIn(project) : { flowKey, draftId: null };
}
