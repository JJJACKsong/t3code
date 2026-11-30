import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  resolveThreadActivityTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  isListedThreadLineage,
  type EnvironmentId,
  type ProjectId,
  type ServerConfig,
} from "@t3tools/contracts";

import { m, type MessageResolver } from "../../i18n/messages";
import {
  resolveThreadListV2ItemTimeLabel,
  resolveThreadListV2RowStatus,
  resolveThreadListV2WokeAt,
  threadHasUnseenCompletion,
  type MobileHybridFolderStatusDot,
  type MobileHybridProjectFolder,
  type ThreadListV2Item,
  type ThreadListV2ListItem,
} from "./threadListV2";

export function hybridProjectFolderExpansionKey(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): string {
  return `${environmentId}:${projectId}`;
}

export function shouldShowMobileThreadEnvironmentLabel(
  selectedEnvironmentId: EnvironmentId | null,
  environmentsCount: number,
): boolean {
  return selectedEnvironmentId === null && environmentsCount >= 2;
}

export function resolveMobileFolderStatusDot(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): MobileHybridFolderStatusDot {
  let hasFailed = false;
  let hasUnread = false;
  let hasWorking = false;

  for (const thread of threads) {
    const status = resolveThreadListV2RowStatus(thread);
    if (status === "approval" || status === "input" || status === "request") {
      return "attention";
    }
    if (status === "failed" || status === "limited") {
      hasFailed = true;
    } else if (status === "ready" && threadHasUnseenCompletion(thread)) {
      hasUnread = true;
    } else if (status === "working") {
      hasWorking = true;
    }
  }

  if (hasFailed) return "failed";
  if (hasUnread) return "unread";
  if (hasWorking) return "working";
  return null;
}

function activitySortTimestamp(thread: EnvironmentThreadShell): number {
  return (
    toSortableTimestamp(resolveThreadActivityTimestamp(thread) ?? thread.createdAt) ??
    Number.NEGATIVE_INFINITY
  );
}

function sortFolderThreadsByActivity(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return [...threads].sort((left, right) => {
    const timeDiff = activitySortTimestamp(right) - activitySortTimestamp(left);
    if (timeDiff !== 0) return timeDiff;
    return `${left.environmentId}:${left.id}`.localeCompare(`${right.environmentId}:${right.id}`);
  });
}

export function buildMobileHybridProjectFolders(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly environmentsCount: number;
  readonly environmentLabelsById: Readonly<Record<string, string | undefined>>;
  readonly scratchWorkspaceRootsByEnvironmentId?: ReadonlyMap<
    EnvironmentId,
    string | null | undefined
  >;
  readonly expandedByKey: Readonly<Record<string, boolean>>;
  readonly now: string;
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly includeNestedThreads?: boolean;
}): ReadonlyArray<MobileHybridProjectFolder> {
  const showEnvironmentLabel = shouldShowMobileThreadEnvironmentLabel(
    input.environmentId,
    input.environmentsCount,
  );
  const projectByKey = new Map<string, EnvironmentProject>();
  for (const project of input.projects) {
    if (input.environmentId !== null && project.environmentId !== input.environmentId) continue;
    if (project.archivedAt != null) continue;
    const scratchRoot = input.scratchWorkspaceRootsByEnvironmentId?.get(project.environmentId);
    if (isScratchProject(project, scratchRoot)) continue;
    projectByKey.set(hybridProjectFolderExpansionKey(project.environmentId, project.id), project);
  }
  if (projectByKey.size === 0) return [];

  const threadsByProjectKey = new Map<string, EnvironmentThreadShell[]>();
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    if (input.includeNestedThreads !== true && !isListedThreadLineage(thread.lineage)) continue;
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;

    const projectKey = hybridProjectFolderExpansionKey(thread.environmentId, thread.projectId);
    if (!projectByKey.has(projectKey)) continue;

    const supportsSettlement = input.settlementEnvironmentIds?.has(thread.environmentId) ?? true;
    const supportsSnooze = input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true;
    const hasQueued = queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true;

    if (supportsSnooze && effectiveSnoozed(thread, { now: input.now })) continue;
    if (supportsSettlement && thread.settledOverride === "settled" && !hasQueued) continue;

    const bucket = threadsByProjectKey.get(projectKey);
    if (bucket) bucket.push(thread);
    else threadsByProjectKey.set(projectKey, [thread]);
  }

  const folders: Array<{
    readonly folder: MobileHybridProjectFolder;
    readonly latestActivityMs: number;
  }> = [];

  for (const [key, project] of projectByKey) {
    const activeThreads = sortFolderThreadsByActivity(threadsByProjectKey.get(key) ?? []);
    const isPinned = project.pinnedAt != null;
    if (!isPinned && activeThreads.length === 0) continue;

    const latestActivityMs =
      activeThreads.length > 0
        ? activitySortTimestamp(activeThreads[0]!)
        : Number.NEGATIVE_INFINITY;

    folders.push({
      latestActivityMs,
      folder: {
        key,
        project,
        activeThreads,
        activeCount: activeThreads.length,
        expanded: input.expandedByKey[key] === true,
        statusDot: resolveMobileFolderStatusDot(activeThreads),
        environmentLabel: showEnvironmentLabel
          ? (input.environmentLabelsById[project.environmentId] ?? null)
          : null,
      },
    });
  }

  folders.sort((left, right) => {
    const leftPinned = left.folder.project.pinnedAt != null ? 1 : 0;
    const rightPinned = right.folder.project.pinnedAt != null ? 1 : 0;
    if (leftPinned !== rightPinned) return rightPinned - leftPinned;
    if (left.latestActivityMs !== right.latestActivityMs) {
      return right.latestActivityMs - left.latestActivityMs;
    }
    const titleDiff = left.folder.project.title.localeCompare(right.folder.project.title);
    if (titleDiff !== 0) return titleDiff;
    return left.folder.key.localeCompare(right.folder.key);
  });

  return folders.map((entry) => entry.folder);
}

export function prependHybridFoldersToThreadListV2Items(
  input: {
    readonly baseItems: ReadonlyArray<ThreadListV2ListItem>;
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    readonly environmentId: EnvironmentId | null;
    readonly projectFiltered: boolean;
    readonly searchQuery: string;
    readonly environmentsCount: number;
    readonly environmentLabelsById: Readonly<Record<string, string | undefined>>;
    readonly serverConfigs?: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "scratchWorkspaceRoot">>;
    readonly expandedByKey: Readonly<Record<string, boolean>>;
    readonly now: string;
    readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
    readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
    readonly queuedThreadKeys?: ReadonlySet<string>;
    readonly includeNestedThreads?: boolean;
    readonly shelfPreferencesLoading?: boolean;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<ThreadListV2ListItem> {
  if (input.projectFiltered || input.searchQuery.trim().length > 0) {
    return input.baseItems;
  }

  const scratchRoots =
    input.serverConfigs === undefined
      ? undefined
      : new Map(
          [...input.serverConfigs].map(([envId, config]) => [envId, config.scratchWorkspaceRoot]),
        );

  const folders = buildMobileHybridProjectFolders({
    projects: input.projects,
    threads: input.threads,
    environmentId: input.environmentId,
    environmentsCount: input.environmentsCount,
    environmentLabelsById: input.environmentLabelsById,
    scratchWorkspaceRootsByEnvironmentId: scratchRoots,
    expandedByKey: input.expandedByKey,
    now: input.now,
    settlementEnvironmentIds: input.settlementEnvironmentIds,
    snoozeEnvironmentIds: input.snoozeEnvironmentIds,
    queuedThreadKeys: input.queuedThreadKeys,
    includeNestedThreads: input.includeNestedThreads,
  });

  if (folders.length === 0) {
    return input.baseItems;
  }

  const disabled = input.shelfPreferencesLoading === true;
  const result: ThreadListV2ListItem[] = [];

  for (let folderIndex = 0; folderIndex < folders.length; folderIndex += 1) {
    const folder = folders[folderIndex]!;
    const hasExpandedChildren = folder.expanded && folder.activeThreads.length > 0;
    const isLastFolder = folderIndex === folders.length - 1;

    result.push({
      type: "hybrid-folder",
      key: `hybrid-folder:${folder.key}`,
      folder,
      disabled,
      showTrailingDivider: hasExpandedChildren || !isLastFolder,
    });

    if (hasExpandedChildren) {
      for (let childIndex = 0; childIndex < folder.activeThreads.length; childIndex += 1) {
        const thread = folder.activeThreads[childIndex]!;
        const isLastChild = childIndex === folder.activeThreads.length - 1;
        const v2Item: ThreadListV2Item = {
          thread,
          variant: "card",
          snoozed: false,
          pinned: thread.pinnedAt != null,
          wokeAt: resolveThreadListV2WokeAt(thread, { now: input.now }),
          isLast: isLastChild,
        };
        result.push({
          type: "v2-thread",
          key: `hybrid-thread:${folder.key}:${thread.environmentId}:${thread.id}`,
          item: v2Item,
          snoozeWakeLabelText: undefined,
          timeLabel: resolveThreadListV2ItemTimeLabel(v2Item, false, resolve),
          snoozePresetMinute: "",
          showTrailingDivider: !isLastChild || !isLastFolder,
          hasQueuedMessages:
            input.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true,
          canMoveUp: false,
          canMoveDown: false,
          hideProjectAndEnvironment: true,
        });
      }
    }
  }

  if (input.baseItems.length > 0) {
    result.push({
      type: "hybrid-activity-header",
      key: "hybrid-activity-header",
    });
    result.push(...input.baseItems);
  }

  return result;
}
