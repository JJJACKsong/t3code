import * as DateTime from "effect/DateTime";
import { mSource, msg } from "gt-i18n";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import type { TaskboardActivityItem, TaskboardEventSignal } from "@t3tools/contracts/taskboard";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts/orchestrationV2";

export type ActivityMessageTranslator = typeof mSource;

type TaskboardEventKind = TaskboardActivityItem["kind"];

const TIMELINE_HIGHLIGHT_KINDS = new Set<TaskboardEventKind>([
  "created",
  "close",
  "park",
  "reopen",
]);

function isTaskboardActivityHighlight(
  item: Pick<TaskboardActivityItem, "kind" | "signal">,
): boolean {
  return item.signal !== null || TIMELINE_HIGHLIGHT_KINDS.has(item.kind);
}

export interface TaskboardActivityGroup {
  readonly key: string;
  readonly taskId: number;
  readonly taskTitle: string;
  readonly taskStatus: TaskboardActivityItem["taskStatus"];
  readonly kind: TaskboardEventKind;
  readonly signal: TaskboardEventSignal | null;
  readonly latestAt: string;
  readonly summary: string;
  readonly latest: TaskboardActivityItem;
  readonly items: ReadonlyArray<TaskboardActivityItem>;
}

export interface TaskboardActivityDaySection {
  readonly dayKey: string;
  readonly groups: ReadonlyArray<TaskboardActivityGroup>;
}

export function formatLocalDayKey(iso: string): string {
  const parsed = DateTime.make(iso);
  if (parsed._tag === "None") return iso.slice(0, 10) || "unknown";
  const parts = DateTime.toParts(DateTime.setZone(parsed.value, DateTime.zoneMakeLocal()));
  const year = parts.year;
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function summarizeActivityItem(
  item: Pick<TaskboardActivityItem, "kind" | "signal" | "message" | "taskTitle">,
  translate: ActivityMessageTranslator = mSource,
): string {
  const message = item.message?.trim();
  if (message) {
    const firstLine = message.split("\n", 1)[0]?.trim() ?? "";
    if (firstLine) return firstLine;
  }
  switch (item.signal) {
    case "shipped":
      return translate(msg`Shipped`);
    case "issue":
      return translate(msg`Issue reported`);
    case "decision_needed":
      return translate(msg`Needs your decision`);
    default:
      break;
  }
  switch (item.kind) {
    case "created":
      return translate(msg`Task created`);
    case "close":
      return translate(msg`Completed`);
    case "park":
      return translate(msg`Parked`);
    case "reopen":
      return translate(msg`Reopened`);
    case "claim":
      return translate(msg`Claimed`);
    case "handoff":
      return translate(msg`Handed off`);
    case "commit":
      return translate(msg`Commit logged`);
    case "note":
      return translate(msg`Note updated`);
    default:
      return item.taskTitle;
  }
}

/** Collapses consecutive events for the same task within the same day into one expandable row. */
export function groupTaskboardActivityByDay(
  items: ReadonlyArray<TaskboardActivityItem>,
  options?: {
    readonly highlightsOnly?: boolean | undefined;
    readonly translate?: ActivityMessageTranslator | undefined;
  },
): ReadonlyArray<TaskboardActivityDaySection> {
  const highlightsOnly = options?.highlightsOnly ?? true;
  const translate = options?.translate ?? mSource;
  const filtered = highlightsOnly ? items.filter(isTaskboardActivityHighlight) : items;
  const sorted = [...filtered].sort((a, b) => b.id - a.id);

  const daySections: Array<{ dayKey: string; groups: TaskboardActivityGroup[] }> = [];
  for (const item of sorted) {
    const dayKey = formatLocalDayKey(item.createdAt);
    let section = daySections[daySections.length - 1];
    if (!section || section.dayKey !== dayKey) {
      section = { dayKey, groups: [] };
      daySections.push(section);
    }
    const prev = section.groups[section.groups.length - 1];
    if (prev && prev.taskId === item.taskId) {
      const nextItems = [...prev.items, item];
      section.groups[section.groups.length - 1] = {
        ...prev,
        items: nextItems,
      };
      continue;
    }
    section.groups.push({
      key: `${dayKey}:${item.id}`,
      taskId: item.taskId,
      taskTitle: item.taskTitle,
      taskStatus: item.taskStatus,
      kind: item.kind,
      signal: item.signal,
      latestAt: item.createdAt,
      summary: summarizeActivityItem(item, translate),
      latest: item,
      items: [item],
    });
  }
  return daySections;
}

export interface SidebarTodayTimelineEntry {
  readonly key: string;
  readonly source: "taskboard" | "remote_subagent";
  readonly timestamp: string;
  readonly timestampMs: number;
  readonly statusTone: "completed" | "failed" | "running" | "parked" | "decision" | "neutral";
  readonly summary: string;
  readonly title: string;
  readonly taskId: number | null;
  readonly subagentId: string | null;
  readonly environmentLabel: string | null;
  readonly isRemote: boolean;
}

function toTimestampMs(value: unknown): number {
  if (value === null || value === undefined) return NaN;
  if (typeof value === "string") return Date.parse(value);
  if (typeof value === "number") return value;
  if (typeof value === "object" && "epochMilliseconds" in value) {
    const ms = (value as { epochMilliseconds?: unknown }).epochMilliseconds;
    return typeof ms === "number" ? ms : NaN;
  }
  return NaN;
}

function toIsoString(value: unknown): string {
  const ms = toTimestampMs(value);
  return Number.isFinite(ms) ? DateTime.formatIso(DateTime.makeUnsafe(ms)) : "";
}

function resolveRemoteSubagentTitle(
  subagent: OrchestrationV2Subagent,
  translate: ActivityMessageTranslator = mSource,
): string {
  const remoteTitle = subagent.remoteChild?.title?.trim();
  if (remoteTitle) return remoteTitle;
  const localTitle = subagent.title?.trim();
  if (localTitle) return localTitle;
  const label = subagent.remoteChild?.label?.trim();
  if (label) return label;
  return subagent.prompt.trim().split("\n", 1)[0]?.slice(0, 60) || translate(msg`Remote task`);
}

function toneForActivityItem(
  item: Pick<TaskboardActivityItem, "kind" | "signal">,
): SidebarTodayTimelineEntry["statusTone"] {
  if (item.signal === "decision_needed") return "decision";
  if (item.signal === "issue") return "failed";
  if (item.signal === "shipped" || item.kind === "close") return "completed";
  if (item.kind === "park") return "parked";
  return "neutral";
}

function toneForSubagent(
  subagent: Pick<OrchestrationV2Subagent, "status">,
): SidebarTodayTimelineEntry["statusTone"] {
  if (subagent.status === "completed") return "completed";
  if (subagent.status === "failed" || subagent.status === "interrupted") return "failed";
  if (subagent.status === "cancelled") return "parked";
  if (isOrchestrationV2WorkActive(subagent.status)) return "running";
  return "neutral";
}

function summaryForSubagent(
  subagent: OrchestrationV2Subagent,
  translate: ActivityMessageTranslator = mSource,
): string {
  switch (subagent.status) {
    case "completed":
      return translate(msg`Remote completed`);
    case "failed":
      return translate(msg`Remote failed`);
    case "interrupted":
      return translate(msg`Remote interrupted`);
    case "cancelled":
      return translate(msg`Remote cancelled`);
    case "waiting":
      return translate(msg`Remote waiting`);
    default:
      return translate(msg`Remote running`);
  }
}

/**
 * Projects today's vertical sidebar timeline by merging local taskboard activity highlights
 * with local projection records for remote delegated tasks (never touches remote taskboards).
 */
export function buildSidebarTodayTimeline(input: {
  readonly activities: ReadonlyArray<TaskboardActivityItem>;
  readonly remoteSubagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly nowMs?: number;
  readonly limit?: number;
  readonly translate?: ActivityMessageTranslator | undefined;
}): ReadonlyArray<SidebarTodayTimelineEntry> {
  const translate = input.translate ?? mSource;
  const nowIso = DateTime.formatIso(
    input.nowMs !== undefined ? DateTime.makeUnsafe(input.nowMs) : DateTime.nowUnsafe(),
  );
  const todayKey = formatLocalDayKey(nowIso);
  const limit = input.limit ?? 8;
  const entries: SidebarTodayTimelineEntry[] = [];

  for (const item of input.activities) {
    if (!isTaskboardActivityHighlight(item)) continue;
    if (formatLocalDayKey(item.createdAt) !== todayKey) continue;
    const timestampMs = Date.parse(item.createdAt);
    entries.push({
      key: `tb:${item.id}`,
      source: "taskboard",
      timestamp: item.createdAt,
      timestampMs: Number.isFinite(timestampMs) ? timestampMs : 0,
      statusTone: toneForActivityItem(item),
      summary: summarizeActivityItem(item, translate),
      title: item.taskTitle,
      taskId: item.taskId,
      subagentId: null,
      environmentLabel: null,
      isRemote: false,
    });
  }

  for (const subagent of input.remoteSubagents) {
    if (!subagent.remoteChild) continue;
    const rawTs = subagent.completedAt ?? subagent.updatedAt ?? subagent.startedAt;
    const timestamp = toIsoString(rawTs);
    if (!timestamp || formatLocalDayKey(timestamp) !== todayKey) continue;
    const timestampMs = Date.parse(timestamp);
    entries.push({
      key: `sub:${subagent.id}`,
      source: "remote_subagent",
      timestamp,
      timestampMs: Number.isFinite(timestampMs) ? timestampMs : 0,
      statusTone: toneForSubagent(subagent),
      summary: summaryForSubagent(subagent, translate),
      title: resolveRemoteSubagentTitle(subagent, translate),
      taskId: subagent.taskboardTaskId ?? null,
      subagentId: subagent.id,
      environmentLabel: subagent.remoteChild.label || null,
      isRemote: true,
    });
  }

  return [...entries].sort((a, b) => b.timestampMs - a.timestampMs).slice(0, Math.max(0, limit));
}
