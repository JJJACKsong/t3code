import {
  parseTaskboardQuickEntry,
  type TaskboardActiveStatus,
  type TaskboardEvent,
  type TaskboardLinkedTask,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import {
  formatTaskboardLinksSummary,
  matchTaskForThread,
  matchTasksForThread,
} from "@t3tools/client-runtime/taskboard";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { msg } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

export { matchTaskForThread, matchTasksForThread };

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

export function resolveDefaultTaskboardEnvironmentId(input: {
  readonly sidebarScopeEnvironmentId: EnvironmentId | null;
  readonly localEnvironmentId: EnvironmentId | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
}): EnvironmentId | null {
  const connected = new Set(input.connectedEnvironmentIds);
  const pickIfAvailable = (candidate: EnvironmentId | null): EnvironmentId | null => {
    if (candidate === null) return null;
    if (connected.size === 0 || connected.has(candidate)) return candidate;
    return null;
  };
  return (
    pickIfAvailable(input.sidebarScopeEnvironmentId) ??
    pickIfAvailable(input.localEnvironmentId) ??
    pickIfAvailable(input.primaryEnvironmentId) ??
    input.connectedEnvironmentIds[0] ??
    null
  );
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

export function computeColumnReorder(input: {
  readonly tasks: ReadonlyArray<Pick<TaskboardTask, "id" | "status" | "sortOrder">>;
  readonly movingTaskId: number;
  readonly targetStatus: typeof TaskboardActiveStatus.Type;
  readonly beforeTaskId: number | null;
}): { readonly orderedIds: number[]; readonly changed: boolean } {
  const movingTask = input.tasks.find((task) => task.id === input.movingTaskId);
  const currentTargetOrdered = input.tasks
    .filter((task) => task.status === input.targetStatus)
    .toSorted((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((task) => task.id);

  const withoutMoved = currentTargetOrdered.filter((id) => id !== input.movingTaskId);
  const orderedIds = [...withoutMoved];
  const insertIndex =
    input.beforeTaskId === null ? -1 : orderedIds.findIndex((id) => id === input.beforeTaskId);
  if (insertIndex >= 0) {
    orderedIds.splice(insertIndex, 0, input.movingTaskId);
  } else {
    orderedIds.push(input.movingTaskId);
  }

  const sameStatus = movingTask?.status === input.targetStatus;
  const sameOrder =
    sameStatus &&
    currentTargetOrdered.length === orderedIds.length &&
    currentTargetOrdered.every((id, idx) => id === orderedIds[idx]);

  return { orderedIds, changed: !sameOrder };
}

/** The board as it will read once a move lands, so a dropped card stays where it was put. */
export function applyOptimisticColumnMove<
  T extends Pick<TaskboardTask, "id" | "status" | "sortOrder">,
>(
  tasks: ReadonlyArray<T>,
  move: {
    readonly taskId: number;
    readonly status: typeof TaskboardActiveStatus.Type;
    readonly orderedIds: ReadonlyArray<number>;
  },
): ReadonlyArray<T> {
  const orderById = new Map(move.orderedIds.map((id, index) => [id, index]));
  return tasks.map((task) => {
    const sortOrder = orderById.get(task.id);
    if (sortOrder === undefined) return task;
    return { ...task, sortOrder, status: task.id === move.taskId ? move.status : task.status };
  });
}

/** Where a card lands when it steps one place up or down among the cards shown in its column. */
export function resolveShiftBeforeTaskId(
  orderedIds: ReadonlyArray<number>,
  taskId: number,
  direction: -1 | 1,
): { readonly beforeTaskId: number | null } | null {
  const index = orderedIds.indexOf(taskId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= orderedIds.length) return null;
  return {
    beforeTaskId: direction === -1 ? orderedIds[target]! : (orderedIds[target + 1] ?? null),
  };
}

/** In-progress tasks whose thread has stopped to ask the user for an answer or an approval. */
export function countTasksWaitingOnUser(
  tasks: ReadonlyArray<Pick<TaskboardTask, "status" | "currentThreadId">>,
  threads: Iterable<{
    readonly id: string;
    readonly hasPendingApprovals: boolean;
    readonly hasPendingUserInput: boolean;
    readonly pendingSubagentRequest?: unknown;
  }>,
): number {
  const claimed = new Set(
    tasks.flatMap((task) =>
      task.status === "doing" && task.currentThreadId.trim() ? [task.currentThreadId] : [],
    ),
  );
  if (claimed.size === 0) return 0;
  const waiting = new Set<string>();
  for (const thread of threads) {
    if (
      claimed.has(thread.id) &&
      (thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest)
    ) {
      waiting.add(thread.id);
    }
  }
  return tasks.filter((task) => task.status === "doing" && waiting.has(task.currentThreadId))
    .length;
}

export interface TaskThreadRelaySummary {
  readonly round: number;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly envId: string;
}

export interface TaskTimelineProjection {
  readonly relays: ReadonlyArray<TaskThreadRelaySummary>;
  readonly roundByEventId: ReadonlyMap<number, number>;
}

export function projectTaskTimeline(
  task: Pick<TaskboardTask, "status" | "currentThreadId" | "currentThreadTitle">,
  events: ReadonlyArray<TaskboardEvent>,
): TaskTimelineProjection {
  const sorted = [...events].toSorted((a, b) => a.id - b.id);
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
  if (diffSec < 60) return resolve(msg`just now`);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return resolve(msg`${{ count: diffMin }}m ago`);
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return resolve(msg`${{ count: diffHours }}h ago`);
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) {
    return resolve(msg`${{ count: diffDays }}d ago`);
  }
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function buildTaskThreadTitle(task: Pick<TaskboardTask, "id" | "title">): string {
  const cleanTitle = task.title.trim().replace(/\s+/gu, " ");
  const full = `#${task.id} ${cleanTitle}`;
  return full.length > 80 ? `${full.slice(0, 77)}...` : full;
}

export function orderTaskboardTargetThreads<
  T extends { readonly id: string; readonly updatedAt: string },
>(threads: readonly T[], claimedThreadId: string, recentThreadId?: string | null): T[] {
  return threads.toSorted(
    (a, b) =>
      Number(b.id === claimedThreadId) - Number(a.id === claimedThreadId) ||
      Number(b.id === recentThreadId) - Number(a.id === recentThreadId) ||
      b.updatedAt.localeCompare(a.updatedAt),
  );
}

export function buildTaskRelayPrompt(
  task: TaskboardTask,
  events: ReadonlyArray<TaskboardEvent> = [],
  options?: {
    readonly extraInstruction?: string;
    readonly links?: ReadonlyArray<TaskboardLinkedTask>;
  },
): string {
  const instruction = options?.extraInstruction?.trim();
  const lines: string[] = [
    ...(instruction ? [instruction, ""] : []),
    `Task #${task.id}: ${task.title.trim()}`,
  ];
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
  const linkLines = formatTaskboardLinksSummary(task, options?.links);
  if (linkLines.length > 0) {
    lines.push("", "Linked tasks:", ...linkLines);
  }
  const recent = [...events].toSorted((a, b) => a.id - b.id).slice(-5);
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

export interface TaskboardDraftOverrides {
  readonly title?: string;
  readonly repo?: string;
  readonly nextStep?: string;
  readonly parkReason?: string;
  readonly description?: string;
  readonly closeSummary?: string;
  readonly closePrUrl?: string;
  readonly closeCommit?: string;
  readonly parkReasonInput?: string;
}

export interface ResolvedTaskboardDraftFields {
  readonly title: string;
  readonly repo: string;
  readonly nextStep: string;
  readonly parkReason: string;
  readonly description: string;
  readonly closeSummary: string;
  readonly closePrUrl: string;
  readonly closeCommit: string;
  readonly parkReasonInput: string;
}

export function resolveTaskDraftFields(
  task: Pick<
    TaskboardTask,
    | "title"
    | "repo"
    | "nextStep"
    | "parkReason"
    | "description"
    | "closeSummary"
    | "prUrl"
    | "closeCommit"
  >,
  overrides: TaskboardDraftOverrides,
): ResolvedTaskboardDraftFields {
  return {
    title: overrides.title ?? task.title,
    repo: overrides.repo ?? task.repo,
    nextStep: overrides.nextStep ?? task.nextStep,
    parkReason: overrides.parkReason ?? task.parkReason,
    description: overrides.description ?? task.description,
    closeSummary: overrides.closeSummary ?? task.closeSummary,
    closePrUrl: overrides.closePrUrl ?? task.prUrl,
    closeCommit: overrides.closeCommit ?? task.closeCommit,
    parkReasonInput: overrides.parkReasonInput ?? task.parkReason,
  };
}

export function updateTaskDraftOverride<K extends keyof TaskboardDraftOverrides>(
  overrides: TaskboardDraftOverrides,
  field: K,
  nextValue: string,
  serverValue: string,
  preserveMatchingOverride = false,
): TaskboardDraftOverrides {
  if (!preserveMatchingOverride && nextValue === serverValue) {
    if (!(field in overrides)) return overrides;
    const next = { ...overrides };
    delete next[field];
    return next;
  }
  return { ...overrides, [field]: nextValue };
}

export function clearTaskDraftOverrides(
  overrides: TaskboardDraftOverrides,
  fields: ReadonlyArray<keyof TaskboardDraftOverrides>,
): TaskboardDraftOverrides {
  let changed = false;
  const next = { ...overrides };
  for (const field of fields) {
    if (field in next) {
      delete next[field];
      changed = true;
    }
  }
  return changed ? next : overrides;
}

export function clearSubmittedTaskDraftOverrides(
  overrides: TaskboardDraftOverrides,
  submitted: Partial<Record<keyof TaskboardDraftOverrides, string>>,
): TaskboardDraftOverrides {
  let changed = false;
  const next = { ...overrides };
  for (const field of Object.keys(submitted) as Array<keyof TaskboardDraftOverrides>) {
    if (field in next && next[field] === submitted[field]) {
      delete next[field];
      changed = true;
    }
  }
  return changed ? next : overrides;
}

export interface TaskboardSummaryMetrics {
  readonly total: number;
  readonly todo: number;
  readonly doing: number;
  readonly parked: number;
  readonly done: number;
  readonly active: number;
  readonly completionRate: number;
  readonly donePct: number;
  readonly doingPct: number;
  readonly todoPct: number;
  readonly parkedPct: number;
}

export function computeTaskboardSummary(
  tasks: ReadonlyArray<Pick<TaskboardTask, "status">>,
): TaskboardSummaryMetrics {
  let todo = 0;
  let doing = 0;
  let parked = 0;
  let done = 0;

  for (const task of tasks) {
    if (task.status === "todo") todo += 1;
    else if (task.status === "doing") doing += 1;
    else if (task.status === "parked") parked += 1;
    else done += 1;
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
    donePct: toPct(done),
    doingPct: toPct(doing),
    todoPct: toPct(todo),
    parkedPct: toPct(parked),
  };
}

export interface ClosePrOption {
  readonly url: string;
  readonly number: number;
  readonly repository: string;
  readonly title: string | null;
}

export interface ClosePrTargetRepository {
  readonly taskRepo?: string | undefined;
  readonly project?:
    | Pick<EnvironmentProject, "title" | "workspaceRoot" | "repositoryIdentity">
    | null
    | undefined;
}

function doesPullRequestMatchRepository(
  pr: Pick<ThreadPullRequestLink, "repository">,
  target: ClosePrTargetRepository,
): boolean {
  const prRepo = pr.repository.trim().toLowerCase();
  if (!prRepo) return false;

  const taskRepo = target.taskRepo?.trim().toLowerCase() ?? "";
  const identity = target.project?.repositoryIdentity;

  if (identity) {
    const candidates = new Set<string>();
    if (identity.owner && identity.name) {
      candidates.add(`${identity.owner}/${identity.name}`.toLowerCase());
    }
    if (identity.displayName?.trim()) {
      candidates.add(identity.displayName.trim().toLowerCase());
    }
    const canonical = identity.canonicalKey.trim().toLowerCase();
    if (canonical) {
      candidates.add(canonical);
      const colonIndex = canonical.indexOf(":");
      if (colonIndex >= 0 && colonIndex + 1 < canonical.length) {
        candidates.add(canonical.slice(colonIndex + 1));
      }
    }
    if (!candidates.has(prRepo)) {
      return false;
    }
    if (taskRepo.includes("/") && taskRepo !== prRepo) {
      return false;
    }
    return true;
  }

  return taskRepo.includes("/") && taskRepo === prRepo;
}

export interface ClosePrUrlDefaults {
  readonly initialPrUrl: string;
  readonly autoFilled: boolean;
  readonly needsExplicitChoice: boolean;
  readonly prOptions: ReadonlyArray<ClosePrOption>;
}

/**
 * Resolves initial PR URL and picker options when opening the close overlay,
 * filtering `visiblePullRequests` against `targetRepository` when supplied.
 */
export function resolveClosePrUrlDefaults(input: {
  readonly taskPrUrl: string;
  readonly visiblePullRequests: ReadonlyArray<
    Pick<ThreadPullRequestLink, "url" | "repository" | "number" | "snapshot">
  >;
  readonly targetRepository?: ClosePrTargetRepository | undefined;
}): ClosePrUrlDefaults {
  const seenUrls = new Set<string>();
  const prOptions: ClosePrOption[] = [];
  for (const pr of input.visiblePullRequests) {
    if (
      input.targetRepository !== undefined &&
      !doesPullRequestMatchRepository(pr, input.targetRepository)
    ) {
      continue;
    }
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
      needsExplicitChoice: false,
      prOptions,
    };
  }
  if (prOptions.length === 1) {
    return {
      initialPrUrl: prOptions[0]!.url,
      autoFilled: true,
      needsExplicitChoice: false,
      prOptions,
    };
  }
  if (prOptions.length > 1) {
    return {
      initialPrUrl: "",
      autoFilled: false,
      needsExplicitChoice: true,
      prOptions,
    };
  }
  return {
    initialPrUrl: "",
    autoFilled: false,
    needsExplicitChoice: false,
    prOptions: [],
  };
}

export interface CloseCommitDefault {
  readonly commitSha: string;
  readonly autoFilledFromHead: boolean;
  readonly latestHeadSha: string | null;
  readonly hasNewerHeadCandidate: boolean;
}

/**
 * Resolves commit SHA default for closing:
 * - Preserves non-empty `taskCloseCommit`, surfacing `hasNewerHeadCandidate` when HEAD differs
 * - Otherwise auto-fills with `headCommitSha` when present
 */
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
      hasNewerHeadCandidate: head.length > 0 && head !== existing,
    };
  }
  return {
    commitSha: head,
    autoFilledFromHead: head.length > 0,
    latestHeadSha: head.length > 0 ? head : null,
    hasNewerHeadCandidate: false,
  };
}

export type TaskboardEnvironmentOption =
  | {
      readonly kind: "direct";
      readonly environmentId: EnvironmentId;
      readonly hostEnvironmentId: undefined;
      readonly hostLabel: undefined;
      readonly label: string;
      readonly readOnly: false;
      readonly supportsReorderAndDelete: true;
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
      readonly supportsReorderAndDelete: false;
      readonly access: PeerLinkSummary["access"];
      readonly linkStatus: PeerLinkSummary["status"];
    };

function peerLinkRank(link: Pick<PeerLinkSummary, "status" | "access">): number {
  const statusRank = link.status === "reachable" ? 0 : link.status === "unreachable" ? 1 : 2;
  const accessRank = link.access === "read-only" ? 1 : 0;
  return statusRank * 10 + accessRank;
}

/**
 * Merges directly connected environments with PeerLinks remote environments exposed
 * by connected hosts, deduplicating peers already directly connected and picking the
 * healthiest/most capable route when multiple hosts link to the same peer.
 */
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
    supportsReorderAndDelete: true,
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
        supportsReorderAndDelete: false,
        access: link.access,
        linkStatus: link.status,
      });
    }
  }

  return [...directOptions, ...bestPeerById.values()];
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
  readonly peerListsLoading: boolean;
}): ActiveTaskboardEnvironmentResolution {
  const { options, requestedEnv, requestedVia, defaultEnvironmentId, peerListsLoading } = input;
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

  return { status: "resolved", option: fallbackOption };
}

export function matchesTaskboardSearch(task: TaskboardTask, query: string) {
  const q = query.trim().toLowerCase();
  if (/^#\d+$/.test(q)) return Number(q.slice(1)) === task.id;
  return (
    String(task.id) === q ||
    [task.title, task.description, task.repo].some((field) => field.toLowerCase().includes(q))
  );
}
export function toggleMarkdownChecklistLine(markdown: string, lineIndex: number) {
  const lines = markdown.split("\n");
  const line = lines[lineIndex];
  if (line === undefined) return markdown;
  lines[lineIndex] = line.replace(
    /^(\s*- \[)([ xX])(\](?=\s|$))/,
    (_, prefix, mark, end) => prefix + (mark === " " ? "x" : " ") + end,
  );
  return lines.join("\n");
}
