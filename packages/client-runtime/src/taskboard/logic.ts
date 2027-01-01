import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  parseTaskboardQuickEntry,
  type TaskboardActiveStatus,
  type TaskboardEvent,
  type TaskboardLinkedTask,
  type TaskboardTask,
  type TaskboardRemoteWork,
} from "@t3tools/contracts/taskboard";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";
import { msg, type M } from "gt-i18n";
import type { EnvironmentProject } from "../state/shell.ts";
import { resolveThreadRequest, type ThreadListStatusInput } from "../state/threadStatus.ts";

export function indexTaskThreads<T extends { readonly id: string; readonly environmentId: string }>(
  shells: readonly T[],
) {
  const index = new Map<string, T | null>();
  for (const shell of shells) {
    const previous = index.get(shell.id);
    index.set(
      shell.id,
      previous === undefined || previous?.environmentId === shell.environmentId ? shell : null,
    );
  }
  return index;
}

export function taskWaitingForUser(shell: ThreadListStatusInput | null | undefined) {
  const request = shell && resolveThreadRequest(shell);
  return isUserRequest(request) ? request : null;
}

function isUserRequest(status: string | null | undefined) {
  return status === "approval" || status === "input";
}

export function compareTaskAttention(a: string | null, b: string | null) {
  return Number(isUserRequest(b)) - Number(isUserRequest(a));
}

export function taskMoveGroups(ids: readonly number[], waitingIds: ReadonlySet<number>) {
  const waiting: number[] = [];
  const ordinary: number[] = [];
  const groupFor = (id: number) => (waitingIds.has(id) ? waiting : ordinary);
  for (const id of ids) groupFor(id).push(id);
  return { waiting, ordinary, groupFor };
}

export function computeColumnReorder(input: {
  readonly tasks: ReadonlyArray<Pick<TaskboardTask, "id" | "status" | "sortOrder">>;
  readonly movingTaskId: number;
  readonly targetStatus: typeof TaskboardActiveStatus.Type;
  readonly beforeTaskId: number | null;
  readonly waitingIds?: ReadonlySet<number>;
  readonly dropColumn?: readonly number[] | undefined;
}) {
  const { movingTaskId, targetStatus, beforeTaskId, waitingIds = new Set<number>() } = input;
  const moving = input.tasks.find((task) => task.id === movingTaskId);
  const current = input.tasks
    .filter((task) => task.status === targetStatus)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((task) => task.id);
  const unchanged = { orderedIds: current, changed: false };
  if (
    !moving ||
    moving.status === "done" ||
    beforeTaskId === movingTaskId ||
    (beforeTaskId !== null && !current.includes(beforeTaskId))
  )
    return unchanged;
  const { waiting, ordinary, groupFor } = taskMoveGroups(current, waitingIds);
  const group = groupFor(movingTaskId);
  const visible = input.dropColumn ?? [...waiting, ...ordinary];
  if (beforeTaskId !== null && !visible.includes(beforeTaskId)) return unchanged;
  if (moving.status !== targetStatus) {
    const anchor =
      beforeTaskId === null
        ? undefined
        : visible.slice(visible.indexOf(beforeTaskId)).find((id) => groupFor(id) === group);
    const orderedIds = [...current];
    orderedIds.splice(
      anchor === undefined ? current.length : current.indexOf(anchor),
      0,
      movingTaskId,
    );
    return { orderedIds, changed: true };
  }
  // A drop at the bottom targets the last visible group. A button can also target its own group's end.
  const target = beforeTaskId ?? input.dropColumn?.at(-1);
  if (target !== undefined && groupFor(target) !== group) return unchanged;
  if (input.dropColumn && !input.dropColumn.includes(movingTaskId)) return unchanged;
  // Only permute slots belonging to this group. Resolving a request reveals the saved order.
  const reordered = group.filter((id) => id !== movingTaskId);
  reordered.splice(
    beforeTaskId === null ? reordered.length : reordered.indexOf(beforeTaskId),
    0,
    movingTaskId,
  );
  let next = 0;
  const orderedIds = current.map((id) => (groupFor(id) === group ? reordered[next++]! : id));
  return { orderedIds, changed: orderedIds.some((id, index) => id !== current[index]) };
}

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

export type QuickEntryParseResult =
  | { readonly ok: true; readonly title: string; readonly repo: string }
  | { readonly ok: false };

export function parseMobileQuickEntry(raw: string, explicitRepo = "") {
  return parseQuickEntryInput(raw.trim().replace(/^#([^\s]+)/u, "@$1"), explicitRepo);
}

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

const taskProjectIndexes = new WeakMap<
  ReadonlyArray<EnvironmentProject>,
  ReturnType<typeof indexTaskProjects>
>();

export function resolveTargetProjectForTask(
  task: Pick<TaskboardTask, "projectId" | "repo">,
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
): EnvironmentProject | null {
  let lookup = taskProjectIndexes.get(projects);
  if (!lookup) {
    lookup = indexTaskProjects(projects);
    taskProjectIndexes.set(projects, lookup);
  }
  return lookup(task, environmentId);
}

function indexTaskProjects(projects: ReadonlyArray<EnvironmentProject>) {
  const buckets = new Map<EnvironmentId, Map<string, EnvironmentProject>>();
  for (const project of projects) {
    let bucket = buckets.get(project.environmentId);
    if (!bucket) {
      bucket = new Map();
      buckets.set(project.environmentId, bucket);
    }
    const add = (key: string) => {
      if (!bucket.has(key)) bucket.set(key, project);
    };
    add(`id:${project.id}`);
    add(`title:${project.title.trim().toLowerCase()}`);
    add(`base:${basenameOfWorkspacePath(project.workspaceRoot).toLowerCase()}`);
    const identity = project.repositoryIdentity;
    if (identity?.owner && identity.name)
      add(`repo:${identity.owner}/${identity.name}`.toLowerCase());
    if (identity?.displayName) add(`repo:${identity.displayName.toLowerCase()}`);
    if (identity?.name) add(`repo:${identity.name.toLowerCase()}`);
  }
  return (task: Pick<TaskboardTask, "projectId" | "repo">, environmentId: EnvironmentId) => {
    const bucket = buckets.get(environmentId);
    if (!bucket) return null;
    const id = task.projectId.trim();
    const repo = task.repo.trim().toLowerCase();
    return (
      (id ? bucket.get(`id:${id}`) : undefined) ??
      (repo
        ? (bucket.get(`title:${repo}`) ?? bucket.get(`base:${repo}`) ?? bucket.get(`repo:${repo}`))
        : undefined) ??
      null
    );
  };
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

const remoteLabels = {
  pending: msg("Queued"),
  running: msg("Running"),
  idle: msg("Idle"),
  waiting: msg("Waiting for input"),
  completed: msg("Result returned"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
  interrupted: msg("Interrupted"),
} satisfies Record<TaskboardRemoteWork["status"], string>;

export function remoteWorkLabel(work: Pick<TaskboardRemoteWork, "status">, resolve: M) {
  return resolve(remoteLabels[work.status]);
}

export function formatTaskRelativeTime(iso: string, nowMs: number, resolve: M): string {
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
  const date = DateTime.toDateUtc(DateTime.makeUnsafe(timestamp));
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

/** Stable composite key identifying a task across environments (safe when environmentId contains colons). */
export function taskCompositeKey(environmentId: string, taskId: number): string {
  return `${environmentId}:${taskId}`;
}

/** Parses a key produced by {@link taskCompositeKey}, splitting on the last colon. */
export function parseTaskCompositeKey(
  key: string,
): { readonly environmentId: EnvironmentId; readonly taskId: number } | null {
  const sep = key.lastIndexOf(":");
  if (sep <= 0 || sep === key.length - 1) return null;
  const envPart = key.slice(0, sep);
  const idPart = key.slice(sep + 1);
  if (!/^\d+$/u.test(idPart)) return null;
  const taskId = Number(idPart);
  if (!Number.isSafeInteger(taskId) || taskId <= 0) return null;
  return { environmentId: EnvironmentId.make(envPart), taskId };
}

function taskboardErrorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { readonly message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error ?? "");
}

function taskboardErrorReason(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  if ("reason" in error && typeof (error as { readonly reason?: unknown }).reason === "string") {
    return (error as { readonly reason: string }).reason;
  }
  return null;
}

/** True when a peer or older server does not support a taskboard RPC operation. */
export function isTaskboardUnsupportedError(error: unknown): boolean {
  if (taskboardErrorReason(error) === "unsupported_remote_operation") return true;
  return /unsupported_remote_operation|unknown request tag|only available locally/iu.test(
    taskboardErrorText(error),
  );
}

/** True when a taskboard mutation was rejected due to a stale expectedRevision. */
export function isTaskboardRevisionConflictError(error: unknown): boolean {
  if (taskboardErrorReason(error) === "revision_conflict") return true;
  return /revision_conflict|revision conflict/iu.test(taskboardErrorText(error));
}

export interface RemoteWorkAttemptsSummary {
  readonly latest: TaskboardRemoteWork | null;
  readonly previous: ReadonlyArray<TaskboardRemoteWork>;
  readonly hasHistory: boolean;
  readonly activeCount: number;
  readonly unstoppedCount: number;
  readonly pendingRequestCount: number;
}

/** Summarizes retained remote work attempts (in-flight first, newest start first). */
export function summarizeRemoteWorkAttempts(
  remoteWork: ReadonlyArray<TaskboardRemoteWork> | undefined,
): RemoteWorkAttemptsSummary {
  if (!remoteWork || remoteWork.length === 0) {
    return {
      latest: null,
      previous: [],
      hasHistory: false,
      activeCount: 0,
      unstoppedCount: 0,
      pendingRequestCount: 0,
    };
  }
  const latest = remoteWork[0] ?? null;
  const previous = remoteWork.slice(1);
  let activeCount = 0;
  let unstoppedCount = 0;
  let pendingRequestCount = 0;
  for (const work of remoteWork) {
    if (work.status === "pending" || work.status === "running" || work.status === "waiting") {
      activeCount += 1;
    }
    if (work.stoppedThere === false) {
      unstoppedCount += 1;
    }
    pendingRequestCount += work.pendingRequests?.length ?? 0;
  }
  return {
    latest,
    previous,
    hasHistory: previous.length > 0,
    activeCount,
    unstoppedCount,
    pendingRequestCount,
  };
}
