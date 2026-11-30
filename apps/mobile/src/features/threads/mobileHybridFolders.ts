import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  isThreadWorking,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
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
  type ThreadListV2CardGroupPosition,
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

/**
 * Steps `[null (All), ...environmentIds]` circularly for horizontal swipe navigation.
 * Returns `undefined` when fewer than 2 environments exist.
 */
export function stepMobileEnvironmentScope(
  selectedEnvironmentId: EnvironmentId | null,
  environmentIds: ReadonlyArray<EnvironmentId>,
  delta: 1 | -1,
): EnvironmentId | null | undefined {
  if (environmentIds.length < 2) return undefined;
  const scopes: ReadonlyArray<EnvironmentId | null> = [null, ...environmentIds];
  const currentIndex = selectedEnvironmentId === null ? 0 : scopes.indexOf(selectedEnvironmentId);
  const baseIndex = currentIndex === -1 ? 0 : currentIndex;
  const nextIndex = (baseIndex + delta + scopes.length) % scopes.length;
  return scopes[nextIndex];
}

export function isMobileHybridInProgressThread(thread: EnvironmentThreadShell): boolean {
  const status = resolveThreadListV2RowStatus(thread);
  if (status === "approval" || status === "input" || status === "request" || status === "working") {
    return true;
  }
  return isThreadWorking(thread);
}

export function partitionMobileHybridActiveThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly now: string;
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly includeNestedThreads?: boolean;
}): {
  readonly inProgressThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly inProgressThreadKeys: ReadonlySet<string>;
} {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const inProgressByKey = new Map<string, EnvironmentThreadShell>();

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    if (input.includeNestedThreads !== true && !isListedThreadLineage(thread.lineage)) continue;
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;

    const supportsSettlement = input.settlementEnvironmentIds?.has(thread.environmentId) ?? true;
    const supportsSnooze = input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true;
    const threadKey = `${thread.environmentId}:${thread.id}`;
    const hasQueued = queuedThreadKeys?.has(threadKey) === true;

    if (supportsSnooze && effectiveSnoozed(thread, { now: input.now })) continue;
    if (supportsSettlement && thread.settledOverride === "settled" && !hasQueued) continue;
    if (thread.pinnedAt != null) continue;
    if (!isMobileHybridInProgressThread(thread)) continue;

    if (!inProgressByKey.has(threadKey)) {
      inProgressByKey.set(threadKey, thread);
    }
  }

  return {
    inProgressThreads: sortWorkingThreadsBySend([...inProgressByKey.values()]),
    inProgressThreadKeys: new Set(inProgressByKey.keys()),
  };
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

  const { inProgressThreads, inProgressThreadKeys } = partitionMobileHybridActiveThreads({
    threads: input.threads,
    environmentId: input.environmentId,
    now: input.now,
    settlementEnvironmentIds: input.settlementEnvironmentIds,
    snoozeEnvironmentIds: input.snoozeEnvironmentIds,
    queuedThreadKeys: input.queuedThreadKeys,
    includeNestedThreads: input.includeNestedThreads,
  });

  if (folders.length === 0 && inProgressThreads.length === 0) {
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
      cardGroupPosition: hasExpandedChildren ? "first" : "solo",
    });

    if (hasExpandedChildren) {
      for (let childIndex = 0; childIndex < folder.activeThreads.length; childIndex += 1) {
        const thread = folder.activeThreads[childIndex]!;
        const isLastChild = childIndex === folder.activeThreads.length - 1;
        const cardGroupPosition: ThreadListV2CardGroupPosition = isLastChild ? "last" : "middle";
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
          showTrailingDivider: !isLastChild,
          hasQueuedMessages:
            input.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true,
          canMoveUp: false,
          canMoveDown: false,
          hideProjectAndEnvironment: true,
          cardGroupPosition,
        });
      }
    }
  }

  if (inProgressThreads.length > 0) {
    result.push({
      type: "hybrid-in-progress-header",
      key: "hybrid-in-progress-header",
    });
    for (let index = 0; index < inProgressThreads.length; index += 1) {
      const thread = inProgressThreads[index]!;
      const isLast = index === inProgressThreads.length - 1;
      const v2Item: ThreadListV2Item = {
        thread,
        variant: "card",
        snoozed: false,
        pinned: false,
        wokeAt: resolveThreadListV2WokeAt(thread, { now: input.now }),
        isLast,
      };
      result.push({
        type: "v2-thread",
        key: `hybrid-in-progress:${thread.environmentId}:${thread.id}`,
        item: v2Item,
        snoozeWakeLabelText: undefined,
        timeLabel: resolveThreadListV2ItemTimeLabel(v2Item, false, resolve),
        snoozePresetMinute: "",
        showTrailingDivider: !isLast,
        hasQueuedMessages:
          input.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true,
        canMoveUp: false,
        canMoveDown: false,
        cardGroupPosition: "solo",
      });
    }
  }

  const deduplicatedBaseItems: ThreadListV2ListItem[] = [];
  let insideWorkingShelf = false;
  for (const entry of input.baseItems) {
    if (entry.type === "v2-working-shelf") {
      insideWorkingShelf = true;
      continue;
    }
    if (entry.type === "v2-snoozed-shelf" || entry.type === "v2-settled-shelf") {
      insideWorkingShelf = false;
    }
    if (entry.type === "v2-thread") {
      if (insideWorkingShelf) continue;
      if (
        entry.item.variant === "card" &&
        !entry.item.pinned &&
        inProgressThreadKeys.has(`${entry.item.thread.environmentId}:${entry.item.thread.id}`)
      ) {
        continue;
      }
      deduplicatedBaseItems.push({ ...entry, cardGroupPosition: "solo" });
      continue;
    }
    if (entry.type === "v2-pending") {
      deduplicatedBaseItems.push({ ...entry, cardGroupPosition: "solo" });
      continue;
    }
    deduplicatedBaseItems.push(entry);
  }

  let seenPending = false;
  const remainingBaseItems = deduplicatedBaseItems.map((entry, index) => {
    const next = deduplicatedBaseItems[index + 1];
    if (entry.type === "v2-pending") {
      const showPendingDivider = !seenPending;
      seenPending = true;
      const showTrailingDivider = next?.type === "v2-thread" || next?.type === "v2-pending";
      return { ...entry, showPendingDivider, showTrailingDivider };
    }
    if (entry.type === "v2-thread") {
      const showTrailingDivider = next?.type === "v2-thread" || next?.type === "v2-pending";
      return { ...entry, showTrailingDivider };
    }
    return entry;
  });

  if (remainingBaseItems.length > 0) {
    const firstRemaining = remainingBaseItems[0]!;
    if (firstRemaining.type !== "v2-snoozed-shelf" && firstRemaining.type !== "v2-settled-shelf") {
      result.push({
        type: "hybrid-activity-header",
        key: "hybrid-activity-header",
      });
    }
    result.push(...remainingBaseItems);
  }

  return result;
}
