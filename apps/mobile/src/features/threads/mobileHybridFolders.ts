import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  isThreadWorking,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import { createThreadListTimeLabelResolver } from "@t3tools/client-runtime/state/thread-list";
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
import { mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { ThreadListCardGroupPosition } from "./thread-list-row-appearance";
import {
  isThreadListRowItem,
  resolveThreadListRowStatus,
  resolveThreadListWokeAt,
  threadHasUnseenCompletion,
  threadListRowsAreEqual,
  type ThreadListItem,
  type ThreadListRowItem,
} from "./threadList";

export type MobileHybridFolderStatusDot = "attention" | "failed" | "unread" | "working" | null;

export interface MobileHybridProjectFolder {
  readonly key: string;
  readonly project: EnvironmentProject;
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly activeCount: number;
  readonly expanded: boolean;
  readonly statusDot: MobileHybridFolderStatusDot;
  readonly environmentLabel: string | null;
}

export interface MobileHybridFolderRowItem {
  readonly type: "hybrid-folder";
  readonly key: string;
  readonly folder: MobileHybridProjectFolder;
  readonly disabled: boolean;
  readonly showTrailingDivider: boolean;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
}

export interface MobileHybridInProgressHeaderItem {
  readonly type: "hybrid-in-progress-header";
  readonly key: "hybrid-in-progress-header";
}

export interface MobileHybridActivityHeaderItem {
  readonly type: "hybrid-activity-header";
  readonly key: "hybrid-activity-header";
}

export type MobileHybridHeaderOrFolderItem =
  | MobileHybridFolderRowItem
  | MobileHybridInProgressHeaderItem
  | MobileHybridActivityHeaderItem;

export type HybridThreadListRowItem = ThreadListRowItem | MobileHybridHeaderOrFolderItem;

export function hybridThreadListRowsAreEqual(
  previous: HybridThreadListRowItem,
  item: HybridThreadListRowItem,
): boolean {
  if (isThreadListRowItem(previous) && isThreadListRowItem(item)) {
    return threadListRowsAreEqual(previous, item);
  }
  if (previous.type === "hybrid-in-progress-header" && item.type === "hybrid-in-progress-header") {
    return true;
  }
  if (previous.type === "hybrid-activity-header" && item.type === "hybrid-activity-header") {
    return true;
  }
  if (previous.type === "hybrid-folder" && item.type === "hybrid-folder") {
    return (
      previous.key === item.key &&
      previous.disabled === item.disabled &&
      previous.showTrailingDivider === item.showTrailingDivider &&
      previous.cardGroupPosition === item.cardGroupPosition &&
      previous.folder.project === item.folder.project &&
      previous.folder.activeCount === item.folder.activeCount &&
      previous.folder.expanded === item.folder.expanded &&
      previous.folder.statusDot === item.folder.statusDot &&
      previous.folder.environmentLabel === item.folder.environmentLabel &&
      previous.folder.activeThreads.length === item.folder.activeThreads.length &&
      previous.folder.activeThreads.every(
        (thread, index) => thread === item.folder.activeThreads[index],
      )
    );
  }
  return false;
}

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

export function isMobileHybridInProgressThread(thread: EnvironmentThreadShell): boolean {
  const status = resolveThreadListRowStatus(thread);
  if (
    status === "approval" ||
    status === "input" ||
    status === "action" ||
    status === "request" ||
    status === "preparing" ||
    status === "working"
  ) {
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
    const status = resolveThreadListRowStatus(thread);
    if (
      status === "approval" ||
      status === "input" ||
      status === "action" ||
      status === "request"
    ) {
      return "attention";
    }
    if (status === "failed" || status === "limited") {
      hasFailed = true;
    } else if (status === "ready" && threadHasUnseenCompletion(thread)) {
      hasUnread = true;
    } else if (status === "working" || status === "preparing") {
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
  readonly environmentLabelsById: ReadonlyMap<EnvironmentId, string>;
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
          ? (input.environmentLabelsById.get(project.environmentId) ?? null)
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

export function prependHybridFoldersToThreadListItems(
  input: {
    readonly enabled?: boolean;
    readonly baseItems: ReadonlyArray<ThreadListRowItem>;
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    readonly environmentId: EnvironmentId | null;
    readonly projectFiltered: boolean;
    readonly searchQuery: string;
    readonly environmentsCount: number;
    readonly environmentLabelsById: ReadonlyMap<EnvironmentId, string>;
    readonly serverConfigs?: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "scratchWorkspaceRoot">>;
    readonly expandedByKey: Readonly<Record<string, boolean>>;
    readonly now: string;
    readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
    readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
    readonly queuedThreadKeys?: ReadonlySet<string>;
    readonly includeNestedThreads?: boolean;
    readonly shelfPreferencesLoading?: boolean;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<HybridThreadListRowItem> {
  if (input.enabled === false || input.projectFiltered || input.searchQuery.trim().length > 0) {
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

  const timeLabel = createThreadListTimeLabelResolver(resolve);
  const disabled = input.shelfPreferencesLoading === true;
  const result: HybridThreadListRowItem[] = [];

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
        const cardGroupPosition: ThreadListCardGroupPosition = isLastChild ? "last" : "middle";
        const listItem: ThreadListItem = {
          thread,
          variant: "card",
          snoozed: false,
          pinned: thread.pinnedAt != null,
          wokeAt: resolveThreadListWokeAt(thread, { now: input.now }),
          isLast: isLastChild,
        };
        result.push({
          type: "list-thread",
          key: `hybrid-thread:${folder.key}:${thread.environmentId}:${thread.id}`,
          item: listItem,
          snoozeWakeLabelText: undefined,
          timeLabel: timeLabel(listItem, false),
          snoozePresetMinute: undefined,
          showTrailingDivider: !isLastChild,
          hasQueuedMessages:
            input.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true,
          reorderSupported: false,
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
      const listItem: ThreadListItem = {
        thread,
        variant: "card",
        snoozed: false,
        pinned: false,
        wokeAt: resolveThreadListWokeAt(thread, { now: input.now }),
        isLast,
      };
      result.push({
        type: "list-thread",
        key: `hybrid-in-progress:${thread.environmentId}:${thread.id}`,
        item: listItem,
        snoozeWakeLabelText: undefined,
        timeLabel: timeLabel(listItem, false),
        snoozePresetMinute: undefined,
        showTrailingDivider: !isLast,
        hasQueuedMessages:
          input.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true,
        reorderSupported: false,
        canMoveUp: false,
        canMoveDown: false,
        cardGroupPosition: "solo",
      });
    }
  }

  const rawDeduplicatedBaseItems: ThreadListRowItem[] = [];
  let insideWorkingShelf = false;
  for (const entry of input.baseItems) {
    if (entry.type === "list-working-shelf") {
      insideWorkingShelf = true;
      continue;
    }
    if (entry.type === "list-snoozed-shelf" || entry.type === "list-settled-shelf") {
      insideWorkingShelf = false;
    }
    if (insideWorkingShelf) continue;
    if (entry.type === "list-thread") {
      if (
        entry.item.variant === "card" &&
        !entry.item.pinned &&
        inProgressThreadKeys.has(`${entry.item.thread.environmentId}:${entry.item.thread.id}`)
      ) {
        continue;
      }
      rawDeduplicatedBaseItems.push({ ...entry, cardGroupPosition: "solo" });
      continue;
    }
    if (entry.type === "list-pending") {
      rawDeduplicatedBaseItems.push({ ...entry, cardGroupPosition: "solo" });
      continue;
    }
    rawDeduplicatedBaseItems.push(entry);
  }

  // Drop group headings whose member rows were all moved into the In progress section.
  const deduplicatedBaseItems = rawDeduplicatedBaseItems.filter((entry, index) => {
    if (entry.type !== "list-group") return true;
    const next = rawDeduplicatedBaseItems[index + 1];
    return next?.type === "list-thread" && next.item.outline?.heading === entry.heading.key;
  });

  let seenPending = false;
  const remainingBaseItems = deduplicatedBaseItems.map((entry, index) => {
    const next = deduplicatedBaseItems[index + 1];
    if (entry.type === "list-pending") {
      const showPendingDivider = !seenPending;
      seenPending = true;
      const showTrailingDivider = next?.type === "list-thread" || next?.type === "list-pending";
      return { ...entry, showPendingDivider, showTrailingDivider };
    }
    if (entry.type === "list-thread") {
      const showTrailingDivider = next?.type === "list-thread" || next?.type === "list-pending";
      return { ...entry, showTrailingDivider };
    }
    return entry;
  });

  if (remainingBaseItems.length > 0) {
    const firstRemaining = remainingBaseItems[0]!;
    if (
      firstRemaining.type !== "list-snoozed-shelf" &&
      firstRemaining.type !== "list-settled-shelf"
    ) {
      result.push({
        type: "hybrid-activity-header",
        key: "hybrid-activity-header",
      });
    }
    result.push(...remainingBaseItems);
  }

  return result;
}
