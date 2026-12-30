import {
  taskWaitingForUser,
  compareTaskAttention,
  isStaleDoingTask,
  isTaskboardRevisionConflictError,
  isTaskboardUnsupportedError,
  taskCompositeKey,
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
import * as Cause from "effect/Cause";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { QueuedThreadMessage, StartedTask } from "../../state/thread-outbox-model";
import type { ComposerDraft } from "../../state/use-composer-drafts";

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
    .sort(newestDoneFirst);
}

const newestDoneFirst = (a: TaskboardTask, b: TaskboardTask) =>
  (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt) || b.id - a.id;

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

const byAttention = (a: MobileTaskRowEntry, b: MobileTaskRowEntry) =>
  compareTaskAttention(a.live.visualState, b.live.visualState);
const byUrgency = (a: MobileTaskRowEntry, b: MobileTaskRowEntry) =>
  byAttention(a, b) ||
  attentionUrgencyRank(a.live.visualState) - attentionUrgencyRank(b.live.visualState);

/** The thread of a task, unless the board only knows it from another machine. */
export function lookupTaskThread(
  threads: ReadonlyMap<string, EnvironmentThreadShell | null>,
  board: TaskboardEnvironmentOption | null,
  threadId: string,
): EnvironmentThreadShell | null {
  const shell = threads.get(threadId.trim());
  if (!shell) return null;
  return taskWaitingForUser(shell) ||
    (board?.kind === "direct" && shell.environmentId === board.environmentId)
    ? shell
    : null;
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

  const bySortOrder = (a: MobileTaskRowEntry, b: MobileTaskRowEntry) =>
    a.task.sortOrder - b.task.sortOrder || a.task.id - b.task.id;

  attention.sort((a, b) => byUrgency(a, b) || bySortOrder(a, b));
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
  /** Its thread was deleted, so there is nothing to open. */
  threadGone = false,
): {
  readonly rowAction: "thread" | "detail";
  readonly trailingAction: "details" | "launch" | "none";
} {
  const hasActiveThread =
    !threadGone && task.status !== "done" && task.currentThreadId.trim().length > 0;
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

export type TaskboardParams = {
  readonly environmentId?: string;
  readonly targetEnvironmentId?: string;
  readonly taskId?: number;
};

/** Where the commands of a board go, and the machine they name when that is a linked one. */
export function taskboardRoute(board: TaskboardEnvironmentOption) {
  return board.kind === "peer"
    ? {
        environmentId: board.hostEnvironmentId,
        target: { targetEnvironmentId: board.environmentId },
      }
    : { environmentId: board.environmentId, target: {} };
}

export interface TaskboardRow extends MobileTaskRowEntry {
  /** Unique among all boards; two machines number their tasks alike. */
  readonly key: string;
  readonly board: TaskboardEnvironmentOption;
}

/** The boards of several machines as one. Each keeps its own order, and the most urgent go first. */
export function mergeTaskboards(
  boards: ReadonlyArray<{
    readonly board: TaskboardEnvironmentOption;
    readonly tasks: ReadonlyArray<TaskboardTask>;
  }>,
  input: {
    readonly repoFilter: string;
    readonly searchQuery: string;
    readonly nowMs: number;
    readonly threads: ReadonlyMap<string, EnvironmentThreadShell | null>;
    readonly resolve: MessageResolver;
  },
) {
  const parts = boards.map(({ board, tasks }) => {
    const rowOf = (entry: MobileTaskRowEntry): TaskboardRow => ({
      ...entry,
      board,
      key: taskCompositeKey(board.environmentId, entry.task.id),
    });
    const sections = buildMobileTaskboardSections(tasks, {
      ...input,
      lookupThreadShell: (threadId) => lookupTaskThread(input.threads, board, threadId),
    });
    const repo = input.repoFilter;
    const done = filterAndSortDoneTasks(
      repo ? tasks.filter((task) => task.repo === repo) : tasks,
      input.searchQuery,
    ).map((task) => ({
      task,
      live: resolveMobileTaskLiveState(task, null, input.nowMs, input.resolve),
    }));
    return {
      attention: sections.attention.map(rowOf),
      doing: sections.doing.map(rowOf),
      todo: sections.todo.map(rowOf),
      parked: sections.parked.map(rowOf),
      done: done.map(rowOf),
    };
  });
  return {
    attention: parts.flatMap((part) => part.attention).sort(byUrgency),
    doing: parts.flatMap((part) => part.doing),
    todo: parts.flatMap((part) => part.todo).sort(byAttention),
    parked: parts.flatMap((part) => part.parked).sort(byAttention),
    done: parts.flatMap((part) => part.done).sort((a, b) => newestDoneFirst(a.task, b.task)),
  };
}

export type MergedTaskboard = ReturnType<typeof mergeTaskboards>;

/** A board, and whether it can be reached now. */
export interface ReachedBoard {
  readonly board: TaskboardEnvironmentOption;
  readonly offline: boolean;
}

/**
 * Where a new task goes. The machine it was written for stays the one even while it is away, so
 * the task never lands on another.
 */
export function newTaskTarget(
  boards: ReadonlyArray<ReachedBoard>,
  chosen: TaskboardEnvironmentOption | null,
): {
  readonly board: TaskboardEnvironmentOption;
  readonly obstacle: "offline" | "read-only" | null;
} | null {
  if (chosen === null) return null;
  const now = boards.find(({ board }) => board.environmentId === chosen.environmentId);
  if (!now || now.offline) return { board: now?.board ?? chosen, obstacle: "offline" };
  return {
    board: now.board,
    obstacle: resolveMobileTaskboardPermissions(now.board).canCreate ? null : "read-only",
  };
}

/**
 * The board of a task that was asked for by its number. Every machine counts for itself, so the
 * same number on another one is another task. Undefined when its machine is not here.
 */
export function askedTaskBoard<Board extends ReachedBoard>(
  boards: ReadonlyArray<Board>,
  environmentId: EnvironmentId | null,
): Board | undefined {
  if (environmentId === null) return boards.length === 1 ? boards[0] : undefined;
  return boards.find(({ board }) => board.environmentId === environmentId);
}

/** What was already begun for a task: a draft that is not sent yet, or a thread on its way. */
export function startedTask(
  task: Pick<StartedTask, "environmentId" | "id">,
  drafts: Readonly<Record<string, Pick<ComposerDraft, "project">>>,
  creations: ReadonlyArray<QueuedThreadMessage>,
) {
  const same = (other: StartedTask | undefined) =>
    other?.id === task.id && other.environmentId === task.environmentId;
  const creation = creations.find((message) => same(message.creation?.task));
  if (creation) return { kind: "thread" as const, creation };
  for (const [draftId, { project }] of Object.entries(drafts))
    if (project && same(project.task)) return { kind: "draft" as const, draftId, project };
  return null;
}

/** An older server or paired peer rejects this taskboard operation as unsupported. */
export function taskboardUnsupported(cause: Cause.Cause<unknown>): boolean {
  return isTaskboardUnsupportedError(Cause.squash(cause));
}

/** True when a mutation failed because the server revision changed since the detail was loaded. */
export function taskboardRevisionConflict(error: unknown): boolean {
  return isTaskboardRevisionConflictError(error);
}

/** Closes a task with what the user wrote, pinning expectedCurrentThreadId and clientRequestId. */
export function closeTaskInput(
  task: TaskboardTask,
  written: { readonly summary: string; readonly prUrl: string; readonly commitSha: string },
  options: {
    readonly clientRequestId: string;
    readonly expectedRevision?: number | undefined;
  },
) {
  const [threadId, threadTitle] =
    task.status === "done" && task.closedThreadId.trim()
      ? [task.closedThreadId.trim(), ""]
      : [task.currentThreadId.trim(), task.currentThreadTitle];
  const prUrl = written.prUrl.trim();
  const commitSha = written.commitSha.trim();
  return {
    id: task.id,
    summary: written.summary.trim(),
    clientRequestId: options.clientRequestId,
    expectedCurrentThreadId: task.status === "done" ? "" : threadId,
    ...(options.expectedRevision !== undefined
      ? { expectedRevision: options.expectedRevision }
      : {}),
    ...(prUrl ? { prUrl } : {}),
    ...(commitSha ? { commitSha } : {}),
    ...(threadId ? { threadId, ...(threadTitle ? { threadTitle } : {}) } : {}),
  };
}

/** What is left of a field once `sent` went out: only what was typed since. */
export function withoutSent(now: string, sent: string): string {
  return now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
}

/** Closes a task without asking for anything; what an earlier close wrote down stays. */
export function markDoneInput(task: TaskboardTask, summary: string) {
  const threadId = task.currentThreadId.trim();
  return {
    id: task.id,
    summary: task.closeSummary.trim() || summary,
    prUrl: task.prUrl,
    commitSha: task.closeCommit,
    ...(threadId
      ? { threadId, threadTitle: task.currentThreadTitle, expectedCurrentThreadId: threadId }
      : {}),
  };
}

/** What takes a task that was just marked done back to how it was. */
export function undoMarkDone(task: TaskboardTask) {
  return {
    id: task.id,
    status: task.status,
    parkReason: task.parkReason,
    closeSummary: task.closeSummary,
    prUrl: task.prUrl,
    closeCommit: task.closeCommit,
    closedThreadId: task.closedThreadId,
  };
}

/** Whether a board answered since `before`. A live one keeps `waiting`, so only news counts. */
export function taskboardAnswered(
  before: AsyncResult.AsyncResult<TaskboardSnapshot, unknown>,
  now: AsyncResult.AsyncResult<TaskboardSnapshot, unknown>,
): boolean {
  if (now === before || now._tag === "Initial") return false;
  if (now._tag === "Failure") return !now.waiting;
  return !(
    now.waiting &&
    before._tag === "Success" &&
    now.value === before.value &&
    now.timestamp === before.timestamp
  );
}
