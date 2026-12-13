import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  parseTaskboardQuickEntry,
  type EnvironmentId,
  type PeerLinkSummary,
  type TaskboardActiveStatus,
  type TaskboardEvent,
  type TaskboardSnapshot,
  type TaskboardStatus,
  type TaskboardTask,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import type { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export type TaskboardActiveTab = typeof TaskboardActiveStatus.Type;

export type QuickEntryParseResult =
  | { readonly ok: true; readonly title: string; readonly repo: string }
  | { readonly ok: false };

export function parseQuickEntryInput(raw: string, explicitRepo = ""): QuickEntryParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false };
  try {
    const parsed = parseTaskboardQuickEntry(trimmed, explicitRepo.trim());
    return { ok: true, title: parsed.title, repo: parsed.repo };
  } catch {
    return { ok: false };
  }
}

function basenameOfPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/u, "");
  const index = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

export function resolveTargetProjectForTask(
  task: Pick<TaskboardTask, "projectId" | "repo">,
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
): EnvironmentProject | null {
  const envProjects = projects.filter((project) => project.environmentId === environmentId);
  if (envProjects.length === 0) return null;

  if (task.projectId.trim()) {
    const byId = envProjects.find((project) => project.id === task.projectId.trim());
    if (byId) return byId;
  }

  const repoNeedle = task.repo.trim().toLowerCase();
  if (!repoNeedle) return null;

  const byTitle = envProjects.find((project) => project.title.trim().toLowerCase() === repoNeedle);
  if (byTitle) return byTitle;

  const byBasename = envProjects.find(
    (project) => basenameOfPath(project.workspaceRoot).toLowerCase() === repoNeedle,
  );
  if (byBasename) return byBasename;

  const byIdentity = envProjects.find((project) => {
    const identity = project.repositoryIdentity;
    if (!identity) return false;
    const ownerName =
      identity.owner && identity.name ? `${identity.owner}/${identity.name}`.toLowerCase() : null;
    const displayName = identity.displayName?.toLowerCase();
    const repoName = identity.name?.toLowerCase();
    return ownerName === repoNeedle || displayName === repoNeedle || repoName === repoNeedle;
  });
  return byIdentity ?? null;
}

export interface TaskThreadRelaySummary {
  readonly round: number;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly envId: string;
}

export interface TaskTimelineProjection {
  readonly ordered: ReadonlyArray<TaskboardEvent>;
  readonly relays: ReadonlyArray<TaskThreadRelaySummary>;
  readonly roundByEventId: ReadonlyMap<number, number>;
}

export function projectTaskTimeline(
  task: Pick<TaskboardTask, "status" | "currentThreadId" | "currentThreadTitle">,
  events: ReadonlyArray<TaskboardEvent>,
): TaskTimelineProjection {
  const sorted = [...events].sort((a, b) => a.id - b.id);
  const threadOrder: string[] = [];
  const threadMap = new Map<
    string,
    { threadId: string; threadTitle: string; envId: string; round: number }
  >();
  const roundByEventId = new Map<number, number>();
  let relayCounter = 0;

  for (const event of sorted) {
    if (event.kind === "claim" || event.kind === "handoff") {
      relayCounter += 1;
      roundByEventId.set(event.id, relayCounter);
    }
    if (
      (event.kind === "claim" || event.kind === "handoff" || event.kind === "close") &&
      event.threadId.trim().length > 0
    ) {
      const tid = event.threadId.trim();
      const existing = threadMap.get(tid);
      if (!existing) {
        threadOrder.push(tid);
        threadMap.set(tid, {
          round: threadOrder.length,
          threadId: tid,
          threadTitle: event.threadTitle.trim(),
          envId: event.envId.trim(),
        });
      } else {
        if (!existing.threadTitle && event.threadTitle.trim()) {
          existing.threadTitle = event.threadTitle.trim();
        }
        if (!existing.envId && event.envId.trim()) {
          existing.envId = event.envId.trim();
        }
      }
    }
  }

  if (task.status !== "done" && task.currentThreadId.trim() && task.currentThreadTitle.trim()) {
    const current = threadMap.get(task.currentThreadId.trim());
    if (current) {
      current.threadTitle = task.currentThreadTitle.trim();
    }
  }

  return {
    ordered: sorted,
    relays: threadOrder.map((tid) => threadMap.get(tid)!),
    roundByEventId,
  };
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export function isStaleDoingTask(
  task: Pick<TaskboardTask, "status" | "updatedAt">,
  nowMs: number,
): boolean {
  if (task.status !== "doing") return false;
  const updated = Date.parse(task.updatedAt);
  if (!Number.isFinite(updated)) return false;
  return nowMs - updated > THREE_DAYS_MS;
}

export function formatTaskRelativeTime(
  iso: string,
  nowMs: number,
  resolve: MessageResolver,
): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 60) return resolve(msg("just now"));
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return resolve(
      msg("{count, plural, one {{count}m ago} other {{count}m ago}}", { count: diffMin }),
    );
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return resolve(
      msg("{count, plural, one {{count}h ago} other {{count}h ago}}", { count: diffHours }),
    );
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) {
    return resolve(
      msg("{count, plural, one {{count}d ago} other {{count}d ago}}", { count: diffDays }),
    );
  }
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function buildTaskThreadTitle(task: Pick<TaskboardTask, "id" | "title">): string {
  const cleanTitle = task.title.trim().replace(/\s+/gu, " ");
  const full = `#${task.id} ${cleanTitle}`;
  return full.length > 80 ? `${full.slice(0, 77)}...` : full;
}

export function buildTaskRelayPrompt(
  task: TaskboardTask,
  events: ReadonlyArray<TaskboardEvent> = [],
): string {
  const lines: string[] = [`Task #${task.id}: ${task.title.trim()}`];
  if (task.repo.trim()) {
    lines.push(`Repo: ${task.repo.trim()}`);
  }
  if (task.description.trim()) {
    lines.push("", "Context:", task.description.trim());
  }
  if (task.nextStep.trim()) {
    lines.push("", `Next step: ${task.nextStep.trim()}`);
  }
  if (task.parkReason.trim()) {
    lines.push(`Parked reason: ${task.parkReason.trim()}`);
  }
  const recent = [...events].sort((a, b) => a.id - b.id).slice(-5);
  if (recent.length > 0) {
    lines.push("", "Recent timeline:");
    for (const event of recent) {
      const shaPart = event.commitSha ? ` [${event.commitSha.slice(0, 7)}]` : "";
      const threadPart = event.threadId ? ` (${event.threadId})` : "";
      const msgPart = event.message.trim() ? `: ${event.message.trim()}` : "";
      lines.push(`- ${event.kind}${shaPart}${threadPart}${msgPart}`);
    }
  }
  lines.push(
    "",
    `Record progress on taskboard task #${task.id} with taskboard_commit / taskboard_note, and close it with taskboard_close when complete.`,
  );
  return lines.join("\n");
}

export interface TaskboardSummaryMetrics {
  readonly total: number;
  readonly todo: number;
  readonly doing: number;
  readonly parked: number;
  readonly done: number;
  readonly active: number;
  readonly completionRate: number;
  readonly totalRelays: number;
  readonly totalCommits: number;
  readonly donePct: number;
  readonly doingPct: number;
  readonly todoPct: number;
  readonly parkedPct: number;
}

export function computeTaskboardSummary(
  tasks: ReadonlyArray<Pick<TaskboardTask, "status" | "relayCount" | "commitCount">>,
): TaskboardSummaryMetrics {
  let todo = 0;
  let doing = 0;
  let parked = 0;
  let done = 0;
  let totalRelays = 0;
  let totalCommits = 0;

  for (const task of tasks) {
    if (task.status === "todo") todo += 1;
    else if (task.status === "doing") doing += 1;
    else if (task.status === "parked") parked += 1;
    else done += 1;
    totalRelays += task.relayCount;
    totalCommits += task.commitCount;
  }

  const total = todo + doing + parked + done;
  const active = todo + doing + parked;
  const completionRate = total > 0 ? Math.round((done / total) * 100) : 0;
  const toPct = (count: number) => (total > 0 ? (count / total) * 100 : 0);

  return {
    total,
    todo,
    doing,
    parked,
    done,
    active,
    completionRate,
    totalRelays,
    totalCommits,
    donePct: toPct(done),
    doingPct: toPct(doing),
    todoPct: toPct(todo),
    parkedPct: toPct(parked),
  };
}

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

export function filterAndSortMobileTasks(
  tasks: ReadonlyArray<TaskboardTask>,
  input: {
    readonly status: TaskboardActiveTab;
    readonly repoFilter?: string;
    readonly searchQuery?: string;
  },
): TaskboardTask[] {
  const repo = input.repoFilter?.trim() ?? "";
  const query = input.searchQuery ?? "";
  return tasks
    .filter((task) => {
      if (task.status !== input.status) return false;
      if (repo && task.repo !== repo) return false;
      return matchesTaskSearchQuery(task, query);
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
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

export function countActiveTasksByStatus(
  tasks: ReadonlyArray<
    Pick<
      TaskboardTask,
      "status" | "repo" | "id" | "title" | "description" | "closeSummary" | "nextStep"
    >
  >,
  input: { readonly repoFilter?: string; readonly searchQuery?: string } = {},
): Record<TaskboardActiveTab, number> {
  const repo = input.repoFilter?.trim() ?? "";
  const query = input.searchQuery ?? "";
  const counts: Record<TaskboardActiveTab, number> = { todo: 0, doing: 0, parked: 0 };
  for (const task of tasks) {
    if (task.status === "done") continue;
    if (repo && task.repo !== repo) continue;
    if (!matchesTaskSearchQuery(task, query)) continue;
    counts[task.status] += 1;
  }
  return counts;
}

export type TaskboardEnvironmentOption =
  | {
      readonly kind: "direct";
      readonly environmentId: EnvironmentId;
      readonly hostEnvironmentId: undefined;
      readonly hostLabel: undefined;
      readonly label: string;
      readonly readOnly: false;
      readonly supportsEditAndDelete: true;
      readonly access: undefined;
      readonly linkStatus: undefined;
    }
  | {
      readonly kind: "peer";
      readonly environmentId: EnvironmentId;
      readonly hostEnvironmentId: EnvironmentId;
      readonly hostLabel: string;
      readonly label: string;
      readonly readOnly: boolean;
      readonly supportsEditAndDelete: false;
      readonly access: PeerLinkSummary["access"];
      readonly linkStatus: PeerLinkSummary["status"];
    };

function peerLinkRank(link: Pick<PeerLinkSummary, "status" | "access">): number {
  const statusRank = link.status === "reachable" ? 0 : link.status === "unreachable" ? 1 : 2;
  const accessRank = link.access === "read-only" ? 1 : 0;
  return statusRank * 10 + accessRank;
}

export function mergeTaskboardEnvironmentOptions(input: {
  readonly directEnvironments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly peerHosts: ReadonlyArray<{
    readonly hostEnvironmentId: EnvironmentId;
    readonly hostLabel: string;
    readonly links: ReadonlyArray<
      Pick<PeerLinkSummary, "environmentId" | "label" | "access" | "status">
    >;
  }>;
}): ReadonlyArray<TaskboardEnvironmentOption> {
  const directOptions: TaskboardEnvironmentOption[] = input.directEnvironments.map((env) => ({
    kind: "direct",
    environmentId: env.environmentId,
    hostEnvironmentId: undefined,
    hostLabel: undefined,
    label: env.label || env.environmentId,
    readOnly: false,
    supportsEditAndDelete: true,
    access: undefined,
    linkStatus: undefined,
  }));

  const directIds = new Set(input.directEnvironments.map((env) => env.environmentId));
  const bestPeerById = new Map<
    EnvironmentId,
    Extract<TaskboardEnvironmentOption, { readonly kind: "peer" }>
  >();

  for (const host of input.peerHosts) {
    for (const link of host.links) {
      if (directIds.has(link.environmentId)) continue;
      const existing = bestPeerById.get(link.environmentId);
      if (existing !== undefined) {
        const currentRank = peerLinkRank({
          status: existing.linkStatus,
          access: existing.access,
        });
        const candidateRank = peerLinkRank(link);
        if (candidateRank >= currentRank) continue;
      }
      bestPeerById.set(link.environmentId, {
        kind: "peer",
        environmentId: link.environmentId,
        hostEnvironmentId: host.hostEnvironmentId,
        hostLabel: host.hostLabel || host.hostEnvironmentId,
        label: link.label.trim() || link.environmentId,
        readOnly: link.access === "read-only",
        supportsEditAndDelete: false,
        access: link.access,
        linkStatus: link.status,
      });
    }
  }

  return [...directOptions, ...bestPeerById.values()];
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

export type ActiveTaskboardEnvironmentResolution =
  | { readonly status: "resolved"; readonly option: TaskboardEnvironmentOption | null }
  | { readonly status: "resolving"; readonly option: null }
  | { readonly status: "fallback"; readonly option: TaskboardEnvironmentOption | null };

export function resolveActiveTaskboardEnvironment(input: {
  readonly options: ReadonlyArray<TaskboardEnvironmentOption>;
  readonly requestedEnv?: string | undefined;
  readonly requestedVia?: string | undefined;
  readonly defaultEnvironmentId: EnvironmentId | null;
  readonly pinnedTarget?: TaskboardEnvironmentOption | null | undefined;
  readonly peerListsLoading: boolean;
}): ActiveTaskboardEnvironmentResolution {
  const {
    options,
    requestedEnv,
    requestedVia,
    defaultEnvironmentId,
    pinnedTarget,
    peerListsLoading,
  } = input;
  const pinnedMatch =
    pinnedTarget !== undefined && pinnedTarget !== null
      ? options.find(
          (option) =>
            option.kind === pinnedTarget.kind &&
            option.environmentId === pinnedTarget.environmentId &&
            option.hostEnvironmentId === pinnedTarget.hostEnvironmentId,
        )
      : undefined;
  const fallbackOption =
    (defaultEnvironmentId === null
      ? undefined
      : options.find((option) => option.environmentId === defaultEnvironmentId)) ??
    options[0] ??
    null;

  if (requestedEnv !== undefined) {
    const directMatch = options.find(
      (option) => option.kind === "direct" && option.environmentId === requestedEnv,
    );
    if (directMatch) return { status: "resolved", option: directMatch };

    if (requestedVia !== undefined) {
      const viaPeerMatch = options.find(
        (option) =>
          option.kind === "peer" &&
          option.environmentId === requestedEnv &&
          option.hostEnvironmentId === requestedVia,
      );
      if (viaPeerMatch) return { status: "resolved", option: viaPeerMatch };
    }

    const peerMatch = options.find(
      (option) => option.kind === "peer" && option.environmentId === requestedEnv,
    );
    if (peerMatch) return { status: "resolved", option: peerMatch };

    if (peerListsLoading) {
      return { status: "resolving", option: null };
    }
    return { status: "fallback", option: fallbackOption };
  }

  return { status: "resolved", option: pinnedMatch ?? fallbackOption };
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

/**
 * Finds the taskboard item bound to a given thread:
 * 1) Active (non-done) tasks where `currentThreadId === threadId` (doing first, then most recently updated).
 * 2) Otherwise the most recently closed `done` task where `closedThreadId === threadId`.
 */
export function matchTaskForThread(
  tasks: ReadonlyArray<TaskboardTask>,
  threadId: string,
): TaskboardTask | null {
  const needle = threadId.trim();
  if (!needle) return null;

  const activeMatches = tasks
    .filter((task) => task.status !== "done" && task.currentThreadId.trim() === needle)
    .sort((a, b) => {
      const aDoing = a.status === "doing" ? 0 : 1;
      const bDoing = b.status === "doing" ? 0 : 1;
      if (aDoing !== bDoing) return aDoing - bDoing;
      return b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id;
    });
  if (activeMatches.length > 0) return activeMatches[0]!;

  const closedMatches = tasks
    .filter((task) => task.status === "done" && task.closedThreadId.trim() === needle)
    .sort(
      (a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt) || b.id - a.id,
    );
  return closedMatches[0] ?? null;
}

export interface ClosePrOption {
  readonly url: string;
  readonly number: number;
  readonly repository: string;
  readonly title: string | null;
}

export interface ClosePrUrlDefaults {
  readonly initialPrUrl: string;
  readonly autoFilled: boolean;
  readonly prOptions: ReadonlyArray<ClosePrOption>;
}

/**
 * Resolves initial PR URL and picker options when closing a task from a thread:
 * - Preserves non-empty `taskPrUrl`
 * - Auto-fills when empty and exactly 1 unique visible PR exists
 * - Leaves empty and exposes `prOptions` when 2+ unique PRs exist
 */
export function resolveClosePrUrlDefaults(input: {
  readonly taskPrUrl: string;
  readonly visiblePullRequests: ReadonlyArray<
    Pick<ThreadPullRequestLink, "url" | "repository" | "number" | "snapshot">
  >;
}): ClosePrUrlDefaults {
  const seenUrls = new Set<string>();
  const prOptions: ClosePrOption[] = [];
  for (const pr of input.visiblePullRequests) {
    const url = pr.url.trim();
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    prOptions.push({
      url,
      number: pr.number,
      repository: pr.repository,
      title: pr.snapshot?.title ?? null,
    });
  }

  const existing = input.taskPrUrl.trim();
  if (existing.length > 0) {
    return {
      initialPrUrl: existing,
      autoFilled: false,
      prOptions,
    };
  }
  if (prOptions.length === 1) {
    return {
      initialPrUrl: prOptions[0]!.url,
      autoFilled: true,
      prOptions,
    };
  }
  return {
    initialPrUrl: "",
    autoFilled: false,
    prOptions,
  };
}

export interface CloseCommitDefault {
  readonly commitSha: string;
  readonly autoFilledFromHead: boolean;
  readonly latestHeadSha: string | null;
}

export function resolveCloseCommitDefault(input: {
  readonly taskCloseCommit: string;
  readonly headCommitSha: string | null;
}): CloseCommitDefault {
  const existing = input.taskCloseCommit.trim();
  const head = input.headCommitSha?.trim() ?? "";
  if (existing.length > 0) {
    return {
      commitSha: existing,
      autoFilledFromHead: false,
      latestHeadSha: head.length > 0 ? head : null,
    };
  }
  return {
    commitSha: head,
    autoFilledFromHead: head.length > 0,
    latestHeadSha: head.length > 0 ? head : null,
  };
}
