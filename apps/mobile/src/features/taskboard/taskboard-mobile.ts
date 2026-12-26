import {
  taskWaitingForUser,
  compareTaskAttention,
  isStaleDoingTask,
  type TaskboardEnvironmentOption,
} from "@t3tools/client-runtime/taskboard";
import {
  formatWorkingDurationLabel,
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import {
  type TaskboardSnapshot,
  type TaskboardStatus,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

function matchesTaskSearchQuery(
  task: Pick<TaskboardTask, "id" | "title" | "description" | "repo" | "closeSummary" | "nextStep">,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (`#${task.id}` === needle || String(task.id) === needle) return true;
  return (
    task.title.toLowerCase().includes(needle) ||
    task.description.toLowerCase().includes(needle) ||
    task.repo.toLowerCase().includes(needle) ||
    task.nextStep.toLowerCase().includes(needle) ||
    task.closeSummary.toLowerCase().includes(needle)
  );
}

export function filterAndSortDoneTasks(
  tasks: ReadonlyArray<TaskboardTask>,
  searchQuery = "",
): TaskboardTask[] {
  return tasks
    .filter((task) => task.status === "done" && matchesTaskSearchQuery(task, searchQuery))
    .sort(
      (a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt) || b.id - a.id,
    );
}

export interface TaskboardDirectEnvironmentEntry {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

/**
 * Retains transiently reconnecting direct environments only when they are already active,
 * explicitly requested (without a peer `via` host), or when no connected environments exist.
 */
export function selectVisibleDirectEnvironments(input: {
  readonly directEnvironments: ReadonlyArray<TaskboardDirectEnvironmentEntry>;
  readonly reconnectingDirectEnvironments?: ReadonlyArray<TaskboardDirectEnvironmentEntry>;
  readonly peerHosts: ReadonlyArray<{
    readonly links: ReadonlyArray<Pick<PeerLinkSummary, "environmentId">>;
  }>;
  readonly requestedEnv?: string | undefined;
  readonly requestedVia?: string | undefined;
  readonly pinnedTarget?: TaskboardEnvironmentOption | null | undefined;
}): ReadonlyArray<TaskboardDirectEnvironmentEntry> {
  const reconnecting = input.reconnectingDirectEnvironments ?? [];
  if (reconnecting.length === 0) return input.directEnvironments;

  const connectedIds = new Set(input.directEnvironments.map((env) => env.environmentId));
  const hasAnyPeerLinks = input.peerHosts.some((host) => host.links.length > 0);
  const keepAllReconnecting = input.directEnvironments.length === 0 && !hasAnyPeerLinks;
  const keepDirectIds = new Set<string>();
  if (input.requestedEnv !== undefined && input.requestedVia === undefined) {
    keepDirectIds.add(input.requestedEnv);
  }
  if (input.pinnedTarget?.kind === "direct") {
    keepDirectIds.add(input.pinnedTarget.environmentId);
  }

  const promoted = reconnecting.filter(
    (env) =>
      !connectedIds.has(env.environmentId) &&
      (keepAllReconnecting || keepDirectIds.has(env.environmentId)),
  );
  return promoted.length === 0
    ? input.directEnvironments
    : [...input.directEnvironments, ...promoted];
}

export type TaskboardManualRefreshState =
  | {
      readonly token: number;
      readonly kind: "direct";
      readonly envKey: string;
      readonly baseline: AsyncResult.AsyncResult<TaskboardSnapshot, unknown>;
    }
  | {
      readonly token: number;
      readonly kind: "peer";
      readonly envKey: string;
      readonly sawPending: boolean;
      readonly startSuccess: AsyncResult.Success<TaskboardSnapshot, unknown> | null;
      readonly startError: string | null;
    };

/**
 * Reconciles an explicit user-triggered refresh against the active target's current state.
 * Ongoing live subscriptions keep `waiting: true` permanently, so settlement is detected by
 * a new emission rather than `!result.waiting`.
 */
export function reconcileTaskboardManualRefresh(
  current: TaskboardManualRefreshState | null,
  input: {
    readonly activeEnvKey: string;
    readonly targetKind: "direct" | "peer" | null;
    readonly directResult: AsyncResult.AsyncResult<TaskboardSnapshot, unknown>;
    readonly peerIsPending: boolean;
    readonly peerSuccessResult: AsyncResult.Success<TaskboardSnapshot, unknown> | null;
    readonly peerError: string | null;
  },
): TaskboardManualRefreshState | null {
  if (current === null) return null;
  if (
    input.targetKind === null ||
    current.kind !== input.targetKind ||
    current.envKey !== input.activeEnvKey
  ) {
    return null;
  }
  if (current.kind === "direct") {
    const next = input.directResult;
    if (next === current.baseline || next._tag === "Initial") return current;
    if (next._tag === "Failure") {
      return next.waiting ? current : null;
    }
    if (
      current.baseline._tag === "Success" &&
      !current.baseline.waiting &&
      next.waiting &&
      next.value === current.baseline.value &&
      next.timestamp === current.baseline.timestamp
    ) {
      return current;
    }
    return null;
  }
  if (input.peerIsPending) {
    return current.sawPending ? current : { ...current, sawPending: true };
  }
  if (
    current.sawPending ||
    input.peerSuccessResult !== current.startSuccess ||
    (input.peerError !== null && input.peerError !== current.startError)
  ) {
    return null;
  }
  return current;
}

export interface MobileTaskboardPermissions {
  readonly isPeerTarget: boolean;
  readonly isReadOnly: boolean;
  readonly canCreate: boolean;
  readonly canEditFields: boolean;
  readonly canSwitchTodoDoing: boolean;
  readonly canParkAndClose: boolean;
  readonly canNoteAndCommit: boolean;
  readonly canReopen: boolean;
  readonly canDelete: boolean;
  readonly canLaunch: boolean;
}

export function resolveMobileTaskboardPermissions(
  target: TaskboardEnvironmentOption | null,
): MobileTaskboardPermissions {
  if (!target) {
    return {
      isPeerTarget: false,
      isReadOnly: false,
      canCreate: false,
      canEditFields: false,
      canSwitchTodoDoing: false,
      canParkAndClose: false,
      canNoteAndCommit: false,
      canReopen: false,
      canDelete: false,
      canLaunch: false,
    };
  }
  const isPeerTarget = target.kind === "peer";
  const isReadOnly = target.readOnly;
  return {
    isPeerTarget,
    isReadOnly,
    canCreate: !isReadOnly,
    canEditFields: !isReadOnly && !isPeerTarget,
    canSwitchTodoDoing: !isReadOnly && !isPeerTarget,
    canParkAndClose: !isReadOnly,
    canNoteAndCommit: !isReadOnly,
    canReopen: !isReadOnly,
    canDelete: !isReadOnly && !isPeerTarget,
    canLaunch: target.kind === "direct",
  };
}

export function canTransitionTaskStatus(
  fromStatus: TaskboardStatus,
  toStatus: TaskboardStatus,
  permissions: MobileTaskboardPermissions,
): { readonly allowed: boolean; readonly reason?: string } {
  if (permissions.isReadOnly) {
    return {
      allowed: false,
      reason: msg("This linked environment is read-only."),
    };
  }
  if (fromStatus === toStatus) {
    return { allowed: true };
  }
  if (toStatus === "done" || toStatus === "parked") {
    return { allowed: true };
  }
  if (fromStatus === "done") {
    return { allowed: true };
  }
  if (!permissions.canSwitchTodoDoing) {
    return {
      allowed: false,
      reason: msg("Switching between To do and In progress requires a direct connection."),
    };
  }
  return { allowed: true };
}

export interface ActiveRepoCounts {
  readonly total: number;
  readonly byRepo: ReadonlyMap<string, number>;
}

/** Counts active (non-done) tasks overall and per repository tag. */
export function computeActiveRepoCounts(tasks: ReadonlyArray<TaskboardTask>): ActiveRepoCounts {
  const byRepo = new Map<string, number>();
  let total = 0;
  for (const task of tasks) {
    if (task.status === "done") continue;
    total += 1;
    if (task.repo) {
      byRepo.set(task.repo, (byRepo.get(task.repo) ?? 0) + 1);
    }
  }
  return { total, byRepo };
}

export type TaskboardFilterTab = "all" | "attention" | "doing" | "todo" | "parked";
export type TaskboardSectionKey = "attention" | "doing" | "todo" | "parked";

export type MobileTaskVisualState =
  | "approval"
  | "input"
  | "action"
  | "request"
  | "failed"
  | "limited"
  | "stale"
  | "blocked"
  | "working"
  | "review"
  | "unknown"
  | "idle"
  | "todo"
  | "parked";

export interface MobileTaskLiveState {
  readonly visualState: MobileTaskVisualState;
  readonly needsAttention: boolean;
  readonly hasLiveThread: boolean;
  readonly elapsedLabel: string | null;
  readonly subagentCount: number;
  readonly threadStatus: ThreadListStatus | null;
}

export interface MobileTaskRowEntry {
  readonly task: TaskboardTask;
  readonly live: MobileTaskLiveState;
}

export interface MobileTaskboardSections {
  readonly attention: ReadonlyArray<MobileTaskRowEntry>;
  readonly doing: ReadonlyArray<MobileTaskRowEntry>;
  readonly todo: ReadonlyArray<MobileTaskRowEntry>;
  readonly parked: ReadonlyArray<MobileTaskRowEntry>;
  readonly counts: {
    readonly all: number;
    readonly attention: number;
    readonly doing: number;
    readonly todo: number;
    readonly parked: number;
  };
}

export function resolveMobileTaskLiveState(
  task: Pick<TaskboardTask, "status" | "updatedAt" | "currentThreadId" | "linkSummary">,
  threadShell: EnvironmentThreadShell | null,
  nowMs: number,
  resolve: MessageResolver,
): MobileTaskLiveState {
  const waiting =
    task.status !== "done" && task.currentThreadId.trim() ? taskWaitingForUser(threadShell) : null;
  if (waiting) {
    return {
      visualState: waiting,
      needsAttention: true,
      hasLiveThread: true,
      elapsedLabel: null,
      subagentCount: threadShell?.runningSubagentCount ?? 0,
      threadStatus: waiting,
    };
  }
  if (task.status === "todo") {
    return {
      visualState: "todo",
      needsAttention: false,
      hasLiveThread: false,
      elapsedLabel: null,
      subagentCount: 0,
      threadStatus: null,
    };
  }
  if (task.status === "parked" || task.status === "done") {
    return {
      visualState: "parked",
      needsAttention: false,
      hasLiveThread: false,
      elapsedLabel: null,
      subagentCount: 0,
      threadStatus: null,
    };
  }

  const stale = isStaleDoingTask(task, nowMs);
  const blocked = task.linkSummary.unresolvedBlockerIds.length > 0;
  const hasLinkedThread = task.currentThreadId.trim().length > 0;
  const liveShell = hasLinkedThread ? threadShell : null;

  if (liveShell !== null) {
    const threadStatus = resolveThreadListRowStatus(liveShell);
    const subagentCount = liveShell.runningSubagentCount ?? 0;

    if (
      threadStatus === "action" ||
      threadStatus === "request" ||
      threadStatus === "failed" ||
      threadStatus === "limited"
    ) {
      return {
        visualState: threadStatus,
        needsAttention: true,
        hasLiveThread: true,
        elapsedLabel: null,
        subagentCount,
        threadStatus,
      };
    }

    if (stale) {
      return {
        visualState: "stale",
        needsAttention: true,
        hasLiveThread: true,
        elapsedLabel: null,
        subagentCount,
        threadStatus,
      };
    }

    if (blocked) {
      return {
        visualState: "blocked",
        needsAttention: true,
        hasLiveThread: true,
        elapsedLabel: null,
        subagentCount,
        threadStatus,
      };
    }

    if (threadStatus === "working" || threadStatus === "preparing") {
      const startedAt = resolveThreadWorkingStartedAt(liveShell);
      const startedAtMs = startedAt ? Date.parse(startedAt) : Number.NaN;
      const elapsedLabel = Number.isFinite(startedAtMs)
        ? formatWorkingDurationLabel(Math.max(0, nowMs - startedAtMs), resolve)
        : null;
      return {
        visualState: "working",
        needsAttention: false,
        hasLiveThread: true,
        elapsedLabel,
        subagentCount,
        threadStatus,
      };
    }

    if (hasUnseenCompletion(liveShell)) {
      return {
        visualState: "review",
        needsAttention: false,
        hasLiveThread: true,
        elapsedLabel: null,
        subagentCount,
        threadStatus,
      };
    }

    return {
      visualState: "idle",
      needsAttention: false,
      hasLiveThread: true,
      elapsedLabel: null,
      subagentCount,
      threadStatus,
    };
  }

  if (stale) {
    return {
      visualState: "stale",
      needsAttention: true,
      hasLiveThread: false,
      elapsedLabel: null,
      subagentCount: 0,
      threadStatus: null,
    };
  }
  if (blocked) {
    return {
      visualState: "blocked",
      needsAttention: true,
      hasLiveThread: false,
      elapsedLabel: null,
      subagentCount: 0,
      threadStatus: null,
    };
  }
  return {
    visualState: hasLinkedThread ? "unknown" : "idle",
    needsAttention: false,
    hasLiveThread: false,
    elapsedLabel: null,
    subagentCount: 0,
    threadStatus: null,
  };
}

function attentionUrgencyRank(visualState: MobileTaskVisualState): number {
  switch (visualState) {
    case "approval":
    case "input":
    case "action":
      return 0;
    case "request":
      return 1;
    case "failed":
    case "limited":
      return 2;
    case "stale":
      return 3;
    case "blocked":
      return 4;
    default:
      return 5;
  }
}

export function buildMobileTaskboardSections(
  tasks: ReadonlyArray<TaskboardTask>,
  input: {
    readonly repoFilter?: string;
    readonly searchQuery?: string;
    readonly nowMs: number;
    readonly lookupThreadShell: (threadId: string) => EnvironmentThreadShell | null;
    readonly resolve: MessageResolver;
  },
): MobileTaskboardSections {
  const repo = input.repoFilter?.trim() ?? "";
  const query = input.searchQuery ?? "";
  const attention: MobileTaskRowEntry[] = [];
  const doing: MobileTaskRowEntry[] = [];
  const todo: MobileTaskRowEntry[] = [];
  const parked: MobileTaskRowEntry[] = [];

  for (const task of tasks) {
    if (task.status === "done") continue;
    if (repo && task.repo !== repo) continue;
    if (!matchesTaskSearchQuery(task, query)) continue;

    const trimmedThreadId = task.currentThreadId.trim();
    const shell = trimmedThreadId.length > 0 ? input.lookupThreadShell(trimmedThreadId) : null;
    const live = resolveMobileTaskLiveState(task, shell, input.nowMs, input.resolve);
    const entry: MobileTaskRowEntry = { task, live };

    if (task.status === "doing") {
      if (live.needsAttention) attention.push(entry);
      else doing.push(entry);
    } else if (task.status === "todo") {
      todo.push(entry);
    } else {
      parked.push(entry);
    }
  }

  const byAttention = (a: MobileTaskRowEntry, b: MobileTaskRowEntry) =>
    compareTaskAttention(a.live.visualState, b.live.visualState);
  const bySortOrder = (a: MobileTaskRowEntry, b: MobileTaskRowEntry) =>
    a.task.sortOrder - b.task.sortOrder || a.task.id - b.task.id;

  attention.sort(
    (a, b) =>
      byAttention(a, b) ||
      attentionUrgencyRank(a.live.visualState) - attentionUrgencyRank(b.live.visualState) ||
      bySortOrder(a, b),
  );
  doing.sort(bySortOrder);
  const byPriority = (a: MobileTaskRowEntry, b: MobileTaskRowEntry) =>
    byAttention(a, b) || bySortOrder(a, b);
  todo.sort(byPriority);
  parked.sort(byPriority);

  return {
    attention,
    doing,
    todo,
    parked,
    counts: {
      all: attention.length + doing.length + todo.length + parked.length,
      attention: attention.length,
      doing: doing.length,
      todo: todo.length,
      parked: parked.length,
    },
  };
}

export function resolveMobileTaskRowSummary(
  task: Pick<
    TaskboardTask,
    "status" | "parkReason" | "nextStep" | "currentThreadTitle" | "linkSummary"
  >,
  live: Pick<MobileTaskLiveState, "visualState">,
  resolve: MessageResolver,
): { readonly text: string; readonly tone: "warning" | "danger" | "muted" } | null {
  switch (live.visualState) {
    case "approval":
      return { text: resolve(msg`Waiting for your approval`), tone: "warning" };
    case "input":
      return { text: resolve(msg`Waiting for your answer`), tone: "warning" };
    case "action":
      return { text: resolve(msg`Needs your action`), tone: "warning" };
    case "request":
      return { text: resolve(msg`Guest message waiting`), tone: "warning" };
    case "failed":
      return { text: resolve(msg`Last run failed`), tone: "danger" };
    case "limited":
      return { text: resolve(msg`Hit usage limit`), tone: "warning" };
    default:
      break;
  }

  const blockerIds = task.linkSummary.unresolvedBlockerIds;
  if (blockerIds.length > 0 && live.visualState === "blocked") {
    return {
      text:
        blockerIds.length === 1
          ? resolve(msg`Waiting on #${{ id: blockerIds[0]! }}`)
          : resolve(
              msg`Waiting on #${{ id: blockerIds[0]! }} +${{ extra: blockerIds.length - 1 }}`,
            ),
      tone: "warning",
    };
  }

  if (live.visualState === "stale") {
    if (blockerIds.length > 0) {
      return {
        text:
          blockerIds.length === 1
            ? resolve(msg`Waiting on #${{ id: blockerIds[0]! }}`)
            : resolve(
                msg`Waiting on #${{ id: blockerIds[0]! }} +${{ extra: blockerIds.length - 1 }}`,
              ),
        tone: "danger",
      };
    }
    const nextStep = task.nextStep.trim();
    return {
      text: nextStep
        ? resolve(msg`Stale · ${{ step: nextStep }}`)
        : resolve(msg`No updates in over 3 days`),
      tone: "danger",
    };
  }

  if (task.status === "parked" && task.parkReason.trim()) {
    return { text: resolve(msg`Parked: ${{ reason: task.parkReason.trim() }}`), tone: "warning" };
  }
  if (task.nextStep.trim()) {
    return { text: task.nextStep.trim(), tone: "muted" };
  }
  if (task.currentThreadTitle.trim()) {
    return { text: task.currentThreadTitle.trim(), tone: "muted" };
  }
  return null;
}

export function resolveMobileTaskRowInteraction(
  task: Pick<TaskboardTask, "status" | "currentThreadId">,
  permissions: Pick<MobileTaskboardPermissions, "canLaunch" | "isReadOnly">,
): {
  readonly rowAction: "thread" | "detail";
  readonly trailingAction: "details" | "launch" | "none";
} {
  const hasActiveThread = task.status !== "done" && task.currentThreadId.trim().length > 0;
  if (hasActiveThread) {
    return { rowAction: "thread", trailingAction: "details" };
  }
  if (task.status === "todo") {
    return {
      rowAction: "detail",
      trailingAction: !permissions.isReadOnly && permissions.canLaunch ? "launch" : "none",
    };
  }
  return { rowAction: "detail", trailingAction: "details" };
}

export function taskboardEnvironmentOptionKey(option: TaskboardEnvironmentOption): string {
  return `${option.kind}:${option.hostEnvironmentId ?? ""}:${option.environmentId}`;
}

export function stepTaskboardEnvironmentOption(
  options: ReadonlyArray<TaskboardEnvironmentOption>,
  currentKey: string,
  direction: 1 | -1,
): TaskboardEnvironmentOption | null {
  if (options.length < 2) return null;
  const index = options.findIndex((option) => taskboardEnvironmentOptionKey(option) === currentKey);
  const baseIndex = index === -1 ? 0 : index;
  const nextIndex = (baseIndex + direction + options.length) % options.length;
  return options[nextIndex] ?? null;
}
