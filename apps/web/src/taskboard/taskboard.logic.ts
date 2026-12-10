import {
  parseTaskboardQuickEntry,
  type EnvironmentId,
  type TaskboardActiveStatus,
  type TaskboardEvent,
  type TaskboardTask,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { msg } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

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
