import {
  isThreadWorking,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  getThreadSortTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { SidebarProjectSortOrder } from "@t3tools/contracts/settings";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { Project } from "../../types";

const HYBRID_FOLDER_EXPANSION_PREFIX = "hybrid-folder:";

export function hybridProjectFolderExpansionKey(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): string {
  return `${HYBRID_FOLDER_EXPANSION_PREFIX}${environmentId}:${projectId}`;
}

export function shouldShowThreadEnvironmentLabel(
  activeEnvironmentScopeId: EnvironmentId | null,
  totalEnvironmentsCount: number,
): boolean {
  return activeEnvironmentScopeId === null && totalEnvironmentsCount >= 2;
}

export interface HybridProjectFolder {
  readonly project: Project;
  readonly group: SidebarProjectSnapshot;
  readonly expansionKey: string;
  readonly environmentLabel: string | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly latestActivityMs: number;
  readonly pinned: boolean;
}

export function buildHybridProjectFolders(input: {
  readonly projects: ReadonlyArray<Project>;
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  readonly isScratch: (project: Project) => boolean;
  readonly sortOrder?: SidebarProjectSortOrder;
}): HybridProjectFolder[] {
  const threadsByProjectKey = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of input.activeThreads) {
    const key = `${thread.environmentId}:${thread.projectId}`;
    const list = threadsByProjectKey.get(key);
    if (list) list.push(thread);
    else threadsByProjectKey.set(key, [thread]);
  }

  const timestampMode = input.sortOrder === "created_at" ? "created_at" : "updated_at";
  const folders: HybridProjectFolder[] = [];

  for (const project of input.projects) {
    if (input.isScratch(project)) continue;
    const key = `${project.environmentId}:${project.id}`;
    const threads = threadsByProjectKey.get(key) ?? [];
    const pinned = project.pinnedAt != null;
    const archived = project.archivedAt != null;
    if (archived && threads.length === 0) continue;
    if (!pinned && threads.length === 0) continue;

    const environmentLabel = input.environmentLabelById.get(project.environmentId) ?? null;
    const latestActivityMs =
      threads.length > 0
        ? threads.reduce(
            (latest, thread) => Math.max(latest, getThreadSortTimestamp(thread, timestampMode)),
            Number.NEGATIVE_INFINITY,
          )
        : (toSortableTimestamp(project.updatedAt ?? project.createdAt) ?? Number.NEGATIVE_INFINITY);

    const physicalProjectKey = `${project.environmentId}:${project.id}`;
    const group: SidebarProjectSnapshot = {
      ...project,
      projectKey: physicalProjectKey,
      displayName: project.title,
      groupedProjectCount: 1,
      environmentPresence: "local-only",
      allRemoteMembersAreDesktopLocal: false,
      allRemoteMembersAreWsl: false,
      memberProjects: [
        {
          ...project,
          physicalProjectKey,
          environmentLabel,
        },
      ],
      memberProjectRefs: [{ environmentId: project.environmentId, projectId: project.id }],
      remoteEnvironmentLabels: environmentLabel ? [environmentLabel] : [],
      pinned,
      archived,
    };

    folders.push({
      project,
      group,
      expansionKey: hybridProjectFolderExpansionKey(project.environmentId, project.id),
      environmentLabel,
      threads,
      latestActivityMs,
      pinned,
    });
  }

  return folders.toSorted((left, right) => {
    const byPinned = Number(right.pinned) - Number(left.pinned);
    if (byPinned !== 0) return byPinned;
    if (right.latestActivityMs !== left.latestActivityMs) {
      return right.latestActivityMs > left.latestActivityMs ? 1 : -1;
    }
    return (
      left.project.title.localeCompare(right.project.title) ||
      (left.environmentLabel ?? "").localeCompare(right.environmentLabel ?? "") ||
      left.project.id.localeCompare(right.project.id)
    );
  });
}

export function isHybridInProgressThread(thread: EnvironmentThreadShell): boolean {
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest === "approval" ||
    thread.pendingSubagentRequest === "user_input" ||
    (thread.pendingGuestMessageCount ?? 0) > 0 ||
    thread.remoteWorking ||
    thread.runtime?.status === "preparing" ||
    thread.runtime?.status === "starting" ||
    thread.runtime?.status === "queued" ||
    thread.runtime?.status === "running" ||
    thread.runtime?.status === "waiting"
  ) {
    return true;
  }
  return isThreadWorking(thread);
}

export function partitionHybridActiveThreads(input: {
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly workingThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pinnedThreads?: ReadonlyArray<EnvironmentThreadShell>;
}): {
  readonly inProgressThreads: readonly EnvironmentThreadShell[];
  readonly recentActiveThreads: readonly EnvironmentThreadShell[];
} {
  const pinnedKeys = new Set(
    (input.pinnedThreads ?? []).map((thread) => `${thread.environmentId}:${thread.id}`),
  );
  const inProgressByKey = new Map<string, EnvironmentThreadShell>();

  for (const thread of input.workingThreads) {
    const key = `${thread.environmentId}:${thread.id}`;
    if (pinnedKeys.has(key) || inProgressByKey.has(key)) continue;
    inProgressByKey.set(key, thread);
  }
  for (const thread of input.activeThreads) {
    const key = `${thread.environmentId}:${thread.id}`;
    if (pinnedKeys.has(key) || inProgressByKey.has(key)) continue;
    if (isHybridInProgressThread(thread)) {
      inProgressByKey.set(key, thread);
    }
  }

  const inProgressThreads = sortWorkingThreadsBySend([...inProgressByKey.values()]);
  const recentActiveThreads = input.activeThreads.filter(
    (thread) => !inProgressByKey.has(`${thread.environmentId}:${thread.id}`),
  );

  return {
    inProgressThreads,
    recentActiveThreads,
  };
}
