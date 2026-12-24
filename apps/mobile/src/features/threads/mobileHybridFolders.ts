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
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { ThreadListCardGroupPosition } from "./thread-list-row-appearance";
import { isThreadListRowItem, type ThreadListRowItem } from "./threadList";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  resolveThreadListWokeAt,
  threadHasUnseenCompletion,
  threadListRowsAreEqual,
  type ThreadListItem,
  type ThreadListThreadRow,
} from "@t3tools/client-runtime/state/thread-list";

export type MobileHybridFolderStatusDot = "attention" | "failed" | "unread" | "working" | null;

export interface MobileHybridProjectFolder {
  readonly key: string;
  readonly project: EnvironmentProject;
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  /** Threads of its own; room seats are in `roomSeatCount`. */
  readonly activeCount: number;
  /** Room seats working in this project, listed after its own threads. */
  readonly roomSeatCount: number;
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
      previous.folder.roomSeatCount === item.folder.roomSeatCount &&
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
  /** Threads seated in a room: counted apart, and they never light the folder's dot. */
  readonly roomThreadKeys?: ReadonlySet<string>;
  readonly includeIdleProjects?: boolean;
  readonly projectKeys?: ReadonlySet<string> | null;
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
    const key = hybridProjectFolderExpansionKey(project.environmentId, project.id);
    if (input.projectKeys != null && !input.projectKeys.has(key)) continue;
    projectByKey.set(key, project);
  }
  if (projectByKey.size === 0) return [];

  const threadsByProjectKey = new Map<string, EnvironmentThreadShell[]>();
  const seatsByProjectKey = new Map<string, EnvironmentThreadShell[]>();
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;

    const projectKey = hybridProjectFolderExpansionKey(thread.environmentId, thread.projectId);
    if (!projectByKey.has(projectKey)) continue;
    // A seat stays part of its room while settled, snoozed or nested, so it stays counted.
    if (input.roomThreadKeys?.has(`${thread.environmentId}:${thread.id}`)) {
      const seats = seatsByProjectKey.get(projectKey);
      if (seats) seats.push(thread);
      else seatsByProjectKey.set(projectKey, [thread]);
      continue;
    }
    if (input.includeNestedThreads !== true && !isListedThreadLineage(thread.lineage)) continue;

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
    const ownThreads = sortFolderThreadsByActivity(threadsByProjectKey.get(key) ?? []);
    const roomSeats = sortFolderThreadsByActivity(seatsByProjectKey.get(key) ?? []);
    const activeThreads = [...ownThreads, ...roomSeats];
    const isPinned = project.pinnedAt != null;
    if (input.includeIdleProjects !== true && !isPinned && activeThreads.length === 0) continue;

    const latestActivityMs = Math.max(
      Number.NEGATIVE_INFINITY,
      ...[ownThreads[0], roomSeats[0]].flatMap((thread) =>
        thread === undefined ? [] : [activitySortTimestamp(thread)],
      ),
    );

    folders.push({
      latestActivityMs,
      folder: {
        key,
        project,
        activeThreads,
        activeCount: ownThreads.length,
        roomSeatCount: roomSeats.length,
        expanded: input.expandedByKey[key] === true,
        statusDot: resolveMobileFolderStatusDot(ownThreads),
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

interface HybridRowContext {
  readonly now: string;
  readonly queuedThreadKeys?: ReadonlySet<string> | undefined;
  readonly timeLabel: ReturnType<typeof createThreadListTimeLabelResolver>;
}

export function hybridThreadRow(
  context: HybridRowContext,
  row: {
    readonly key: string;
    readonly thread: EnvironmentThreadShell;
    readonly isLast: boolean;
    readonly cardGroupPosition: ThreadListCardGroupPosition;
    readonly hideProjectAndEnvironment?: boolean;
    readonly roomTitle?: string | undefined;
  },
): ThreadListThreadRow {
  const { thread } = row;
  const hasQueuedMessages =
    context.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) === true;
  // Only room seats are listed while snoozed or settled; a slim row offers the way back.
  const snoozed = effectiveSnoozed(thread, { now: context.now });
  const settled = thread.settledOverride === "settled" && !hasQueuedMessages;
  const item: ThreadListItem = {
    thread,
    variant: snoozed || settled ? "slim" : "card",
    snoozed,
    pinned: thread.pinnedAt != null,
    wokeAt: resolveThreadListWokeAt(thread, { now: context.now }),
    isLast: row.isLast,
  };
  return {
    type: "list-thread",
    key: row.key,
    item,
    snoozeWakeLabelText: undefined,
    timeLabel: context.timeLabel(item, false),
    showTrailingDivider: !row.isLast,
    hasQueuedMessages,
    reorderSupported: false,
    canMoveUp: false,
    canMoveDown: false,
    cardGroupPosition: row.cardGroupPosition,
    ...(row.hideProjectAndEnvironment ? { hideProjectAndEnvironment: true } : {}),
    ...(row.roomTitle === undefined ? {} : { roomTitle: row.roomTitle }),
  };
}

export function buildHybridFolderRows(
  folders: ReadonlyArray<MobileHybridProjectFolder>,
  context: HybridRowContext & {
    readonly disabled: boolean;
    readonly roomTitleByThreadKey?: ReadonlyMap<string, string>;
  },
): HybridThreadListRowItem[] {
  return folders.flatMap((folder, folderIndex): HybridThreadListRowItem[] => {
    const hasExpandedChildren = folder.expanded && folder.activeThreads.length > 0;
    return [
      {
        type: "hybrid-folder",
        key: `hybrid-folder:${folder.key}`,
        folder,
        disabled: context.disabled,
        showTrailingDivider: hasExpandedChildren || folderIndex < folders.length - 1,
        cardGroupPosition: hasExpandedChildren ? "first" : "solo",
      },
      ...(hasExpandedChildren ? folder.activeThreads : []).map((thread, index, children) => {
        const isLast = index === children.length - 1;
        return hybridThreadRow(context, {
          key: `hybrid-thread:${folder.key}:${thread.environmentId}:${thread.id}`,
          thread,
          isLast,
          cardGroupPosition: isLast ? "last" : "middle",
          hideProjectAndEnvironment: true,
          roomTitle: context.roomTitleByThreadKey?.get(`${thread.environmentId}:${thread.id}`),
        });
      }),
    ];
  });
}

export function buildHybridInProgressRows(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  context: HybridRowContext,
): ThreadListThreadRow[] {
  return threads.map((thread, index) =>
    hybridThreadRow(context, {
      key: `hybrid-in-progress:${thread.environmentId}:${thread.id}`,
      thread,
      isLast: index === threads.length - 1,
      cardGroupPosition: "solo",
    }),
  );
}

/** Base rows without the threads already listed as in progress. */
export function withoutInProgressRows(
  baseItems: ReadonlyArray<ThreadListRowItem>,
  inProgressThreadKeys: ReadonlySet<string>,
): ReadonlyArray<ThreadListRowItem> {
  const rawDeduplicatedBaseItems: ThreadListRowItem[] = [];
  let insideWorkingShelf = false;
  for (const entry of baseItems) {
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
  return deduplicatedBaseItems.map((entry, index) => {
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

  const context = {
    now: input.now,
    queuedThreadKeys: input.queuedThreadKeys,
    timeLabel: createThreadListTimeLabelResolver(resolve),
  };
  const result: HybridThreadListRowItem[] = buildHybridFolderRows(folders, {
    ...context,
    disabled: input.shelfPreferencesLoading === true,
  });

  if (inProgressThreads.length > 0) {
    result.push({
      type: "hybrid-in-progress-header",
      key: "hybrid-in-progress-header",
    });
    result.push(...buildHybridInProgressRows(inProgressThreads, context));
  }

  const remainingBaseItems = withoutInProgressRows(input.baseItems, inProgressThreadKeys);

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
