import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { TaskboardLinkedTask, TaskboardTask } from "@t3tools/contracts/taskboard";

function basenameOfWorkspacePath(path: string): string {
  const normalized = path.replace(/[\\/]+$/u, "");
  const index = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

function projectIdentityMatchesRepo(
  repo: string,
  project: Pick<OrchestrationProjectShell, "title" | "workspaceRoot" | "repositoryIdentity">,
): boolean {
  const needle = repo.trim().toLowerCase();
  if (!needle) return false;
  if (project.title.trim().toLowerCase() === needle) return true;
  if (basenameOfWorkspacePath(project.workspaceRoot).toLowerCase() === needle) return true;
  const identity = project.repositoryIdentity;
  if (!identity) return false;
  if (identity.canonicalKey.toLowerCase() === needle) return true;
  if (
    identity.owner &&
    identity.name &&
    `${identity.owner}/${identity.name}`.toLowerCase() === needle
  ) {
    return true;
  }
  if (identity.displayName?.trim().toLowerCase() === needle) return true;
  if (identity.name?.trim().toLowerCase() === needle) return true;
  return false;
}

function isSameProjectRepository(
  left: Pick<OrchestrationProjectShell, "id" | "workspaceRoot" | "repositoryIdentity">,
  right: Pick<OrchestrationProjectShell, "id" | "workspaceRoot" | "repositoryIdentity">,
): boolean {
  if (left.id === right.id) return true;
  const leftKey = left.repositoryIdentity?.canonicalKey.trim();
  const rightKey = right.repositoryIdentity?.canonicalKey.trim();
  if (leftKey && rightKey) return leftKey === rightKey;
  return left.workspaceRoot.replace(/[\\/]+$/u, "") === right.workspaceRoot.replace(/[\\/]+$/u, "");
}

/**
 * Returns true only when `task` can be positively proven to belong to the same repository as
 * `activeProject`. Cross-repo or indeterminate tasks (e.g. a control-plane thread claiming a
 * business-repo task, or a task with neither `projectId` nor `repo`) return false so close
 * dialogs never prefill the control-plane repo's HEAD commit or PRs.
 */
export function isTaskMatchingThreadRepository(input: {
  readonly task: Pick<TaskboardTask, "projectId" | "repo">;
  readonly activeProject:
    | (Pick<OrchestrationProjectShell, "id" | "title" | "workspaceRoot" | "repositoryIdentity"> & {
        readonly isScratch?: boolean;
      })
    | null;
  readonly projects: ReadonlyArray<
    Pick<OrchestrationProjectShell, "id" | "title" | "workspaceRoot" | "repositoryIdentity">
  >;
  readonly boundSubagentProjectIds?: ReadonlyArray<string>;
}): boolean {
  const { task, activeProject, projects, boundSubagentProjectIds = [] } = input;
  if (!activeProject || activeProject.isScratch) return false;

  for (const subagentProjectId of boundSubagentProjectIds) {
    const trimmed = subagentProjectId.trim();
    if (!trimmed) continue;
    const subProject = projects.find((candidate) => candidate.id === trimmed);
    if (!subProject || !isSameProjectRepository(subProject, activeProject)) {
      return false;
    }
  }

  const taskProjectId = task.projectId.trim();
  const taskRepo = task.repo.trim();
  if (!taskProjectId && !taskRepo) return false;

  if (taskProjectId) {
    const taskProject = projects.find((candidate) => candidate.id === taskProjectId);
    if (taskProject) {
      if (!isSameProjectRepository(taskProject, activeProject)) return false;
    } else if (taskProjectId !== activeProject.id) {
      return false;
    }
    if (taskRepo && !projectIdentityMatchesRepo(taskRepo, activeProject)) {
      return false;
    }
    return true;
  }

  if (!projectIdentityMatchesRepo(taskRepo, activeProject)) return false;
  const conflictingMatch = projects.some(
    (candidate) =>
      projectIdentityMatchesRepo(taskRepo, candidate) &&
      !isSameProjectRepository(candidate, activeProject),
  );
  return !conflictingMatch;
}

/**
 * Finds all taskboard items bound to a given thread, ordered by priority:
 * 1) Active (non-done) tasks where `currentThreadId === threadId` (doing first, then most recently updated).
 * 2) Closed (`done`) tasks where `closedThreadId === threadId` (most recently closed first).
 */
export function matchTasksForThread<T extends TaskboardTask>(
  tasks: ReadonlyArray<T>,
  threadId: string,
): T[] {
  const needle = threadId.trim();
  if (!needle) return [];

  const activeMatches = tasks
    .filter((task) => task.status !== "done" && task.currentThreadId.trim() === needle)
    .sort((a, b) => {
      const aDoing = a.status === "doing" ? 0 : 1;
      const bDoing = b.status === "doing" ? 0 : 1;
      if (aDoing !== bDoing) return aDoing - bDoing;
      return b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id;
    });

  const closedMatches = tasks
    .filter((task) => task.status === "done" && task.closedThreadId.trim() === needle)
    .sort(
      (a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt) || b.id - a.id,
    );

  return [...activeMatches, ...closedMatches];
}

/** Finds the primary taskboard item bound to a given thread. */
export function matchTaskForThread<T extends TaskboardTask>(
  tasks: ReadonlyArray<T>,
  threadId: string,
): T | null {
  return matchTasksForThread(tasks, threadId)[0] ?? null;
}

/**
 * Formats linked-task summary lines for agent relay prompts.
 * Prefers full `links` and falls back to `task.linkSummary` when detail links are unavailable.
 */
export function formatTaskboardLinksSummary(
  task: Pick<TaskboardTask, "linkSummary">,
  links?: ReadonlyArray<TaskboardLinkedTask>,
): string[] {
  if (links && links.length > 0) {
    return links.map((link) => {
      const title = link.title.trim();
      const suffix = title ? `: ${title}` : "";
      if (link.kind === "depends_on") {
        return link.direction === "outgoing"
          ? // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
            `- Blocked by #${link.taskId} (${link.status})${suffix}`
          : // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
            `- Blocks #${link.taskId} (${link.status})${suffix}`;
      }
      if (link.kind === "mutual") {
        // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
        return `- Mutual with #${link.taskId} (${link.status})${suffix}`;
      }
      // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt text stays English
      return `- Related #${link.taskId} (${link.status})${suffix}`;
    });
  }
  const summary = task.linkSummary;
  if (!summary) return [];
  const lines: string[] = [];
  for (const id of summary.unresolvedBlockerIds) {
    lines.push(`- Blocked by #${id} (active)`);
  }
  for (const id of summary.mutualIds) {
    lines.push(`- Mutual with #${id}`);
  }
  if (summary.blocksCount > 0) {
    lines.push(`- Blocks ${summary.blocksCount} task(s)`);
  }
  if (summary.relatedCount > 0) {
    lines.push(`- Related ${summary.relatedCount} task(s)`);
  }
  return lines;
}
