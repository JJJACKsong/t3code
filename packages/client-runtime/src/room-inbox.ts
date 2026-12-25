import * as DateTime from "effect/DateTime";
import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import type {
  ProjectRoomArtifactRef,
  ProjectRoomContextWatermark,
  ProjectRoomEntry,
  ProjectRoomSeatSummary,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ProjectRoomSummary,
  RoomEnvironmentStatus,
  RoomId,
  RoomSeatId,
  RoomSeatState,
} from "@t3tools/contracts/room";
import { foldSearchText } from "@t3tools/shared/path";

import type { EnvironmentThreadShell } from "./state/models.ts";
import { resolveThreadActivityTimestamp, toSortableTimestamp } from "./state/threadSort.ts";
import { resolveThreadListRowStatus } from "./state/threadStatus.ts";

const SEAT_STATE_PRIORITY: Readonly<Record<RoomSeatState, number>> = {
  waiting_owner: 0,
  error: 1,
  paused: 2,
  cooking: 3,
  working: 4,
  idle: 5,
};

/** Identifies the room lead by seat role or leadSeatId (never by display name). */
export function isLeadRoomSeat(
  seat: Pick<ProjectRoomSeatView, "role" | "seatId">,
  leadSeatId?: RoomSeatId | null,
): boolean {
  return seat.role === "lead" || (leadSeatId != null && seat.seatId === leadSeatId);
}

/** Orders room seats so Owner attention items (waiting/error) always float above live/idle seats. */
export function sortRoomSeatsByPriority(
  seats: ReadonlyArray<ProjectRoomSeatView>,
): ProjectRoomSeatView[] {
  return [...seats].sort((a, b) => {
    const rankDiff = SEAT_STATE_PRIORITY[a.state] - SEAT_STATE_PRIORITY[b.state];
    if (rankDiff !== 0) return rankDiff;
    if (a.role !== b.role) return a.role === "lead" ? -1 : 1;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/** Pins the lead seat first (for the group chat member strip) while keeping priority order for others. */
export function orderRoomSeatsWithLeadFirst(
  seats: ReadonlyArray<ProjectRoomSeatView>,
  leadSeatId?: RoomSeatId | null,
): ProjectRoomSeatView[] {
  return sortRoomSeatsByPriority(seats).sort(
    (a, b) => Number(isLeadRoomSeat(b, leadSeatId)) - Number(isLeadRoomSeat(a, leadSeatId)),
  );
}

export function selectAttentionSeats(
  seats: ReadonlyArray<ProjectRoomSeatView>,
): ProjectRoomSeatView[] {
  return seats.filter((seat) => seat.state === "error" || seat.state === "paused");
}

export interface TurnSummaryFilterOptions {
  readonly excludeLeadSeatId?: RoomSeatId | null | undefined;
  readonly excludeLeadHandles?: ReadonlyArray<string> | undefined;
}

/** Shared lead summary filter used by web, desktop, and mobile room inboxes. */
export function buildLeadSummaryFilter(
  detail: Pick<ProjectRoomSnapshot, "room" | "seats">,
): TurnSummaryFilterOptions {
  const leadHandles = detail.seats
    .filter((seat) => isLeadRoomSeat(seat, detail.room.leadSeatId))
    .map((seat) => seat.handle);
  return {
    excludeLeadSeatId: detail.room.leadSeatId,
    excludeLeadHandles: leadHandles.length > 0 ? leadHandles : ["lead"],
  };
}

function isExcludedLeadTurnSummary(
  entry: ProjectRoomEntry,
  options?: TurnSummaryFilterOptions,
): boolean {
  // Only suppress ordinary completed lead summaries; keep failed/interrupted visible & unread.
  if (entry.kind !== "turn_summary" || entry.runStatus !== "completed") return false;
  if (options?.excludeLeadSeatId && entry.fromSeatId === options.excludeLeadSeatId) {
    return true;
  }
  if (options?.excludeLeadHandles && options.excludeLeadHandles.length > 0) {
    const handle = entry.fromHandle.toLowerCase();
    return options.excludeLeadHandles.some((h) => h.toLowerCase() === handle);
  }
  return false;
}

/** Selects the newest room entries shown in compact inbox streams (summaries + watermark alerts). */
export function selectTurnSummaryCards(
  entries: ReadonlyArray<ProjectRoomEntry>,
  limit = 12,
  options?: TurnSummaryFilterOptions,
): ProjectRoomEntry[] {
  return dedupeRoomEntriesBySourceRunId(entries)
    .filter(
      (entry) =>
        (entry.kind === "turn_summary" || entry.kind === "watermark") &&
        !isExcludedLeadTurnSummary(entry, options),
    )
    .slice(-limit)
    .reverse();
}

/**
 * Deduplicates room entries sharing the same `(sourceThreadId, sourceRunId, sender)` so an explicit
 * seat `agent_post` / `lead_feed` wins over that same seat's duplicate auto-projected `turn_summary`.
 * Owner messages are NEVER suppressed and NEVER suppress a seat's reply.
 */
export function dedupeRoomEntriesBySourceRunId(
  entries: ReadonlyArray<ProjectRoomEntry>,
): ProjectRoomEntry[] {
  const explicitByKey = new Set<string>();
  for (const entry of entries) {
    if (
      entry.sourceRunId !== null &&
      entry.fromHandle.toLowerCase() !== "owner" &&
      (entry.kind === "agent_post" || entry.kind === "lead_feed")
    ) {
      const senderKey = entry.fromSeatId ?? entry.fromHandle.toLowerCase();
      explicitByKey.add(`${entry.sourceThreadId ?? ""}:${entry.sourceRunId}:${senderKey}`);
    }
  }
  return entries.filter((entry) => {
    if (
      entry.kind !== "turn_summary" ||
      entry.sourceRunId === null ||
      entry.fromHandle.toLowerCase() === "owner"
    ) {
      return true;
    }
    const senderKey = entry.fromSeatId ?? entry.fromHandle.toLowerCase();
    return !explicitByKey.has(`${entry.sourceThreadId ?? ""}:${entry.sourceRunId}:${senderKey}`);
  });
}

export function countOwnerUnreadSummaries(
  entries: ReadonlyArray<ProjectRoomEntry>,
  ownerLastReadSeq: number,
  options?: TurnSummaryFilterOptions,
): number {
  let count = 0;
  for (const entry of entries) {
    if (
      (entry.kind === "turn_summary" || entry.kind === "watermark") &&
      !isExcludedLeadTurnSummary(entry, options) &&
      entry.seq > ownerLastReadSeq
    ) {
      count += 1;
    }
  }
  return count;
}

function isAutomatedLeadUserMessage(
  message: Pick<
    OrchestrationV2ConversationMessage,
    | "role"
    | "createdBy"
    | "delegatedCompletion"
    | "notification"
    | "scheduledTaskId"
    | "senderThreadId"
    | "linkedSender"
    | "idleCompaction"
  >,
): boolean {
  if (message.role !== "user") return false;
  if (
    message.delegatedCompletion !== undefined ||
    message.notification !== undefined ||
    message.scheduledTaskId !== undefined ||
    message.senderThreadId !== undefined ||
    message.linkedSender !== undefined ||
    message.idleCompaction !== undefined
  ) {
    return true;
  }
  return message.createdBy !== "user";
}

function stripTurnCompletePrefix(text: string): string {
  return text.replace(/^(?:本轮完成|本轮已中断|本轮失败)[：:\s]+/u, "");
}

function messageTimestampMs(createdAt: unknown): number {
  if (typeof createdAt === "string") return Date.parse(createdAt);
  if (typeof createdAt === "number") return createdAt;
  if (
    createdAt !== null &&
    typeof createdAt === "object" &&
    "epochMilliseconds" in createdAt &&
    typeof (createdAt as { epochMilliseconds?: unknown }).epochMilliseconds === "number"
  ) {
    return (createdAt as { epochMilliseconds: number }).epochMilliseconds;
  }
  return 0;
}

export function messageTimestampIso(createdAt: unknown): string {
  const ms = messageTimestampMs(createdAt);
  return Number.isFinite(ms) && ms > 0 ? DateTime.formatIso(DateTime.makeUnsafe(ms)) : "";
}

export type GroupChatFeedItem =
  | {
      readonly type: "owner_message";
      readonly key: string;
      readonly id: MessageId;
      readonly timestampMs: number;
      readonly createdAt: string;
      readonly message: OrchestrationV2ConversationMessage;
    }
  | {
      readonly type: "lead_message";
      readonly key: string;
      readonly id: MessageId;
      readonly timestampMs: number;
      readonly createdAt: string;
      readonly message: OrchestrationV2ConversationMessage;
    }
  | {
      readonly type: "progress_fold";
      readonly key: string;
      readonly timestampMs: number;
      readonly createdAt: string;
      readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
    }
  | {
      readonly type: "member_entry";
      readonly key: string;
      readonly timestampMs: number;
      readonly createdAt: string;
      readonly fromHandle: string;
      readonly entry: ProjectRoomEntry;
      readonly displayText: string;
    };

/**
 * Projects the clean group chat feed directly from the lead thread's live messages
 * (preserving full Markdown/images/html_render with zero flattened copy) merged with
 * non-lead seat room entries by timestamp. Auto/background user messages are classified
 * purely from structured fields and folded into expandable progress rows.
 */
export function projectGroupChatFeed(input: {
  readonly leadMessages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly roomEntries: ReadonlyArray<ProjectRoomEntry>;
  readonly leadSeatId: RoomSeatId | null;
  readonly leadHandle?: string | undefined;
}): ReadonlyArray<GroupChatFeedItem> {
  const leadHandleLower = (input.leadHandle ?? "lead").toLowerCase();
  const isLeadEntry = (entry: ProjectRoomEntry) =>
    (input.leadSeatId !== null && entry.fromSeatId === input.leadSeatId) ||
    entry.fromHandle.toLowerCase() === leadHandleLower;

  const items: Array<GroupChatFeedItem> = [];
  const leadRunIdsWithAssistant = new Set<string>();
  const leadUserRunIds = new Set<string>();
  const leadUserTextCounts = new Map<string, number>();
  const pendingProgress: Array<OrchestrationV2ConversationMessage> = [];

  const flushProgress = () => {
    if (pendingProgress.length === 0) return;
    const last = pendingProgress[pendingProgress.length - 1]!;
    items.push({
      type: "progress_fold",
      key: `progress:${pendingProgress[0]!.id}`,
      timestampMs: messageTimestampMs(last.createdAt),
      createdAt: messageTimestampIso(last.createdAt),
      messages: [...pendingProgress],
    });
    pendingProgress.length = 0;
  };

  for (const msg of input.leadMessages) {
    if (msg.role === "system") continue;
    if (msg.role === "user") {
      if (isAutomatedLeadUserMessage(msg)) {
        pendingProgress.push(msg);
      } else {
        flushProgress();
        if (msg.runId !== null) leadUserRunIds.add(msg.runId);
        const trimmed = msg.text.trim();
        if (trimmed.length > 0) {
          leadUserTextCounts.set(trimmed, (leadUserTextCounts.get(trimmed) ?? 0) + 1);
        }
        items.push({
          type: "owner_message",
          key: `lead-msg:${msg.id}`,
          id: msg.id,
          timestampMs: messageTimestampMs(msg.createdAt),
          createdAt: messageTimestampIso(msg.createdAt),
          message: msg,
        });
      }
      continue;
    }
    // assistant message
    flushProgress();
    if (msg.runId !== null) leadRunIdsWithAssistant.add(msg.runId);
    items.push({
      type: "lead_message",
      key: `lead-msg:${msg.id}`,
      id: msg.id,
      timestampMs: messageTimestampMs(msg.createdAt),
      createdAt: messageTimestampIso(msg.createdAt),
      message: msg,
    });
  }
  flushProgress();

  // Merge non-lead seat entries, private/non-lead owner messages, and failed/interrupted lead
  // summaries. Only drop lead completed summaries and room owner messages duplicated in leadMessages.
  const dedupedEntries = dedupeRoomEntriesBySourceRunId(input.roomEntries);
  for (const entry of dedupedEntries) {
    if (entry.kind === "watermark" || entry.kind === "system") continue;
    const isOwnerEntry =
      entry.kind === "owner_message" || entry.fromHandle.toLowerCase() === "owner";
    if (isOwnerEntry) {
      const targetsOnlyLead =
        entry.toHandles.length === 0 ||
        entry.toHandles.every((handle) => handle.toLowerCase() === leadHandleLower);
      let duplicatedInLeadThread = false;
      if (entry.visibility === "room" && targetsOnlyLead) {
        const trimmed = entry.text.trim();
        if (entry.sourceRunId !== null) {
          duplicatedInLeadThread = leadUserRunIds.has(entry.sourceRunId);
          if (duplicatedInLeadThread && trimmed.length > 0) {
            const remaining = leadUserTextCounts.get(trimmed) ?? 0;
            if (remaining > 0) leadUserTextCounts.set(trimmed, remaining - 1);
          }
        } else {
          const remaining = trimmed.length > 0 ? (leadUserTextCounts.get(trimmed) ?? 0) : 0;
          if (remaining > 0) {
            leadUserTextCounts.set(trimmed, remaining - 1);
            duplicatedInLeadThread = true;
          }
        }
      }
      if (duplicatedInLeadThread) continue;
    } else if (isLeadEntry(entry)) {
      if (entry.kind === "turn_summary" && entry.runStatus === "completed") continue;
      if (
        entry.kind === "turn_summary" &&
        entry.runStatus !== "failed" &&
        entry.runStatus !== "interrupted" &&
        entry.sourceRunId !== null &&
        leadRunIdsWithAssistant.has(entry.sourceRunId)
      ) {
        continue;
      }
    }
    const ms = Date.parse(entry.createdAt);
    items.push({
      type: isOwnerEntry ? "owner_message" : "member_entry",
      key: `room-entry:${entry.id}`,
      ...(isOwnerEntry
        ? {
            id: entry.id as unknown as MessageId,
            message: {
              id: entry.id as unknown as MessageId,
              threadId: (entry.sourceThreadId ?? "") as ThreadId,
              runId: entry.sourceRunId,
              nodeId: null,
              role: "user" as const,
              text: entry.text,
              attachments: (entry.artifactRefs ?? []).map((ref) => {
                const isImage = isImageArtifactRef(ref);
                return {
                  type: isImage ? ("image" as const) : ("file" as const),
                  id: (ref.attachmentId?.trim() ||
                    ref.path) as unknown as import("@t3tools/contracts/chatAttachment").ChatAttachmentId,
                  name: ref.label || ref.path,
                  mimeType:
                    ref.mimeType?.trim() || (isImage ? "image/png" : "application/octet-stream"),
                  sizeBytes: Math.max(0, ref.sizeBytes ?? 0),
                };
              }),
              streaming: false,
              createdAt: DateTime.makeUnsafe(Number.isFinite(ms) ? ms : 0),
              updatedAt: DateTime.makeUnsafe(Number.isFinite(ms) ? ms : 0),
              createdBy: "user" as const,
              creationSource: "web" as const,
            },
          }
        : {
            fromHandle: entry.fromHandle,
            entry,
            displayText:
              entry.kind === "turn_summary" ? stripTurnCompletePrefix(entry.text) : entry.text,
          }),
      timestampMs: Number.isFinite(ms) ? ms : 0,
      createdAt: entry.createdAt,
    } as GroupChatFeedItem);
  }

  // Chronological order; preserve relative order on equal timestamps.
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.timestampMs - b.item.timestampMs || a.index - b.index)
    .map(({ item }) => item);
}

export function formatWatermarkBadge(
  watermark: ProjectRoomContextWatermark | undefined,
): string | null {
  if (!watermark) return null;
  if (watermark.usageUnknown === true) {
    return `? · G${watermark.contextGeneration}`;
  }
  if (watermark.ratio === null || !Number.isFinite(watermark.ratio)) {
    return null;
  }
  const percent = Math.max(0, Math.round(watermark.ratio * 100));
  return `${percent}% · G${watermark.contextGeneration}`;
}

export function formatSeatSummaryWatermark(input: {
  readonly contextGeneration: number;
  readonly contextRatio: number | null;
  readonly contextUsageUnknown?: boolean | undefined;
}): string | null {
  if (input.contextUsageUnknown === true) {
    return `? · G${input.contextGeneration}`;
  }
  if (input.contextRatio === null || !Number.isFinite(input.contextRatio)) {
    return null;
  }
  const percent = Math.max(0, Math.round(input.contextRatio * 100));
  return `${percent}% · G${input.contextGeneration}`;
}

const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic|heif|tiff?)$/i;

export function isImageArtifactRef(ref: ProjectRoomArtifactRef): boolean {
  if (ref.type === "image") return true;
  if (ref.mimeType && ref.mimeType.toLowerCase().startsWith("image/")) return true;
  const candidate = ref.path.split(/[?#]/, 1)[0] ?? ref.path;
  if (IMAGE_EXTENSION_PATTERN.test(candidate)) return true;
  if (ref.label && IMAGE_EXTENSION_PATTERN.test(ref.label)) return true;
  return false;
}

export interface DirectSendTarget {
  readonly seatId: RoomSeatId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly handle: string;
  readonly name: string;
  readonly state: RoomSeatState;
  readonly workspaceMode: ProjectRoomSeatView["workspaceMode"];
  readonly isLead: boolean;
  readonly letCook: boolean;
  readonly isRedirected: boolean;
  readonly isRemote: boolean;
  readonly environmentLabel?: string | undefined;
  readonly environmentStatus?: RoomEnvironmentStatus | undefined;
}

/** Keep an explicitly picked mention when it touches CJK prose or punctuation.
 * This does not infer a new recipient from arbitrary text, email or code.
 */
export function promptContainsRoomMention(prompt: string, handle: string): boolean {
  if (!handle) return false;
  const escaped = handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    "(?:^|[\\s\\p{Script=Han}\\p{Ps}\\p{Pi}\"'，,。：:;；、！？!?])@" +
      escaped +
      "(?=$|\\p{Script=Han}|[^\\p{L}\\p{M}\\p{N}_\x60.\\-@]|\\.(?![\\w-]))",
    "iu",
  );
  return pattern.test(prompt);
}

/** A recovered draft has text, but no proof that its author chose a recipient.
 * Do not silently redirect pasted text, code examples, or other seats' names.
 */
export function roomDraftNeedsRecipient(
  prompt: string,
  seats: ReadonlyArray<Pick<ProjectRoomSeatView, "seatId" | "handle">>,
  activeSeatId: RoomSeatId | null,
): boolean {
  const text = prompt.trimStart();
  if (!text.startsWith("@")) return false;
  return seats.some(
    (seat) =>
      seat.seatId !== activeSeatId &&
      text.slice(1, seat.handle.length + 1).toLowerCase() === seat.handle.toLowerCase() &&
      promptContainsRoomMention(text, seat.handle),
  );
}

/**
 * Resolves the target seat thread for a composer send inside a room.
 * Defaults to the active thread so ordinary sends never jump; selecting another seat
 * redirects directly to that seat's native thread without waking the lead.
 */
export function resolveRoomDirectSendTarget(input: {
  readonly activeThreadId: ThreadId;
  readonly activeEnvironmentId?: EnvironmentId;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly selectedSeatId: RoomSeatId | null;
}): DirectSendTarget | null {
  if (input.seats.length === 0) return null;
  const isActive = (seat: ProjectRoomSeatView) =>
    seat.threadId === input.activeThreadId &&
    (input.activeEnvironmentId === undefined || seat.environmentId === input.activeEnvironmentId);
  const activeSeat = input.seats.find(isActive);
  const selectedSeat =
    input.selectedSeatId === null
      ? undefined
      : input.seats.find((seat) => seat.seatId === input.selectedSeatId);
  // A removed seat is never permission to send the draft to a different recipient.
  const chosen =
    input.selectedSeatId === null
      ? (activeSeat ?? input.seats.find((seat) => seat.role === "lead"))
      : selectedSeat;
  if (!chosen) return null;
  return {
    seatId: chosen.seatId,
    environmentId: chosen.environmentId,
    threadId: chosen.threadId,
    handle: chosen.handle,
    name: chosen.name,
    state: chosen.state,
    workspaceMode: chosen.workspaceMode,
    isLead: chosen.role === "lead",
    letCook: chosen.letCook,
    isRedirected: !isActive(chosen),
    isRemote: chosen.isRemote === true,
    ...(chosen.environmentLabel === undefined ? {} : { environmentLabel: chosen.environmentLabel }),
    ...(chosen.environmentStatus === undefined
      ? {}
      : { environmentStatus: chosen.environmentStatus }),
  };
}

const ROOM_TIMELINE_COLLAPSE_MAX_CHARS = 240;
const ROOM_TIMELINE_COLLAPSE_MAX_LINES = 5;

export interface RoomTimelineBubbleItem {
  readonly type: "owner_bubble" | "member_bubble";
  readonly id: ProjectRoomEntry["id"];
  readonly seq: number;
  readonly kind: ProjectRoomEntry["kind"];
  readonly fromSeatId: ProjectRoomEntry["fromSeatId"];
  readonly fromHandle: string;
  readonly toHandles: ReadonlyArray<string>;
  readonly artifactRefs: ReadonlyArray<ProjectRoomArtifactRef>;
  readonly sourceThreadId: ThreadId | null;
  readonly sourceRunId: ProjectRoomEntry["sourceRunId"];
  readonly visibility: ProjectRoomEntry["visibility"];
  readonly runStatus: ProjectRoomEntry["runStatus"];
  readonly text: string;
  readonly createdAt: string;
  readonly isLong: boolean;
  readonly isWorkflow: boolean;
}

export interface RoomTimelineSystemItem {
  readonly type: "system_line";
  readonly id: ProjectRoomEntry["id"];
  readonly seq: number;
  readonly kind: ProjectRoomEntry["kind"];
  readonly fromHandle: string;
  readonly sourceThreadId: ThreadId | null;
  readonly text: string;
  readonly createdAt: string;
}

export type RoomTimelineItem = RoomTimelineBubbleItem | RoomTimelineSystemItem;

function isSubstantiveWorkflowProjection(entry: ProjectRoomEntry): boolean {
  if (entry.fromHandle.toLowerCase() !== "workflow") return false;
  if ((entry.artifactRefs?.length ?? 0) > 0) return true;
  return /步骤|交棒|等待审批|返工|已完成|失败/.test(entry.text);
}

/**
 * Projects deduplicated room entries into `owner_bubble`, `member_bubble`, and `system_line`
 * items for the lightweight group chat timeline (explicit posts win over `turn_summary`).
 */
export function projectRoomTimeline(
  entries: ReadonlyArray<ProjectRoomEntry>,
  options?: {
    readonly maxCollapsedChars?: number | undefined;
    readonly maxCollapsedLines?: number | undefined;
  },
): RoomTimelineItem[] {
  const maxChars = options?.maxCollapsedChars ?? ROOM_TIMELINE_COLLAPSE_MAX_CHARS;
  const maxLines = options?.maxCollapsedLines ?? ROOM_TIMELINE_COLLAPSE_MAX_LINES;
  const deduped = dedupeRoomEntriesBySourceRunId(entries);
  const sorted = [...deduped].sort((a, b) => a.seq - b.seq);

  return sorted.map((entry): RoomTimelineItem => {
    const isSystemLike = entry.kind === "system" || entry.kind === "watermark";
    const isWorkflowBubble = entry.kind === "system" && isSubstantiveWorkflowProjection(entry);

    if (isSystemLike && !isWorkflowBubble) {
      return {
        type: "system_line",
        id: entry.id,
        seq: entry.seq,
        kind: entry.kind,
        fromHandle: entry.fromHandle,
        sourceThreadId: entry.sourceThreadId,
        text: entry.text,
        createdAt: entry.createdAt,
      };
    }

    const lineCount = entry.text.split("\n").length;
    const isLong = entry.text.length > maxChars || lineCount > maxLines;
    const isOwner =
      (entry.kind === "owner_message" || entry.fromHandle.toLowerCase() === "owner") &&
      !isWorkflowBubble;

    return {
      type: isOwner ? "owner_bubble" : "member_bubble",
      id: entry.id,
      seq: entry.seq,
      kind: entry.kind,
      fromSeatId: entry.fromSeatId,
      fromHandle: entry.fromHandle,
      toHandles: entry.toHandles,
      artifactRefs: entry.artifactRefs ?? [],
      sourceThreadId: entry.sourceThreadId,
      sourceRunId: entry.sourceRunId,
      visibility: entry.visibility,
      runStatus: entry.runStatus,
      text: entry.text,
      createdAt: entry.createdAt,
      isLong,
      isWorkflow: entry.fromHandle.toLowerCase() === "workflow",
    };
  });
}

export interface SidebarRoomGroupingProjection {
  /** Active non-archived room summary keyed by `${environmentId}:${leadThreadId}`. */
  readonly roomByLeadKey: ReadonlyMap<string, ProjectRoomSummary>;
  /** Active non-archived room membership for non-lead seats, keyed by `${environmentId}:${seatThreadId}`. */
  readonly parentLeadKeyByMemberKey: ReadonlyMap<string, string>;
  /** Member thread keys that should be visually folded under their lead row. */
  readonly hiddenMemberKeys: ReadonlySet<string>;
  /** Ordered non-lead member thread keys belonging to each lead row key. */
  readonly memberKeysByLeadKey: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Compact seat metadata keyed by `${environmentId}:${seatThreadId}` for sidebar rows. */
  readonly seatSummaryByThreadKey: ReadonlyMap<string, ProjectRoomSeatSummary>;
  /** Aggregated attention / working / unread / paused indicator for each lead row key. */
  readonly leadBadgeByKey: ReadonlyMap<
    string,
    {
      readonly roomId: RoomId;
      readonly title: string;
      readonly seatCount: number;
      readonly workingCount: number;
      readonly attentionCount: number;
      readonly ownerUnreadCount: number;
      readonly paused: boolean;
      readonly expanded: boolean;
    }
  >;
}

/**
 * Pure visual grouping projector for sidebars consuming ONLY shared `ProjectRoomSummary` lists.
 * Never mutates a thread's `projectId` or `parentThreadId`. Archived rooms never hide threads,
 * and search hits (or the currently active seat thread) always stay visible.
 */
export function projectSidebarRoomGrouping(input: {
  readonly roomsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly visibleThreadKeys: ReadonlySet<string>;
  readonly expandedRoomIds: ReadonlySet<string>;
  readonly searchMatchedThreadKeys?: ReadonlySet<string> | undefined;
  readonly activeThreadKey?: string | null | undefined;
}): SidebarRoomGroupingProjection {
  const roomByLeadKey = new Map<string, ProjectRoomSummary>();
  const parentLeadKeyByMemberKey = new Map<string, string>();
  const hiddenMemberKeys = new Set<string>();
  const memberKeysByLeadKey = new Map<string, ReadonlyArray<string>>();
  const seatSummaryByThreadKey = new Map<string, ProjectRoomSeatSummary>();
  const leadBadgeByKey = new Map<
    string,
    {
      readonly roomId: RoomId;
      readonly title: string;
      readonly seatCount: number;
      readonly workingCount: number;
      readonly attentionCount: number;
      readonly ownerUnreadCount: number;
      readonly paused: boolean;
      readonly expanded: boolean;
    }
  >();

  const hasSearchFilter =
    input.searchMatchedThreadKeys !== undefined && input.searchMatchedThreadKeys.size > 0;

  for (const [envId, summaries] of input.roomsByEnvironment.entries()) {
    for (const summary of summaries) {
      if (summary.room.archivedAt !== null) continue;
      const leadKey = `${envId}:${summary.leadThreadId}`;
      const memberRefs =
        summary.seatThreadRefs !== undefined
          ? summary.seatThreadRefs
          : summary.seatThreadIds.map((threadId) => ({ environmentId: envId, threadId }));
      const summariesList = summary.seatSummaries ?? [];
      for (let index = 0; index < memberRefs.length; index += 1) {
        const ref = memberRefs[index];
        const seatSummary = summariesList[index];
        if (ref && seatSummary) {
          seatSummaryByThreadKey.set(`${ref.environmentId}:${ref.threadId}`, seatSummary);
        }
      }
      const memberKeys = memberRefs
        .filter((ref) => !(ref.environmentId === envId && ref.threadId === summary.leadThreadId))
        .map((ref) => `${ref.environmentId}:${ref.threadId}`);

      roomByLeadKey.set(leadKey, summary);
      memberKeysByLeadKey.set(leadKey, memberKeys);

      const leadVisible = input.visibleThreadKeys.has(leadKey);
      const expanded = input.expandedRoomIds.has(summary.room.id);

      leadBadgeByKey.set(leadKey, {
        roomId: summary.room.id,
        title: summary.room.title,
        seatCount: summary.seatCount,
        workingCount: summary.workingCount,
        attentionCount: summary.attentionCount,
        ownerUnreadCount: summary.ownerUnreadCount,
        paused: summary.room.pausedAt != null,
        expanded,
      });

      for (const memberKey of memberKeys) {
        parentLeadKeyByMemberKey.set(memberKey, leadKey);
        const matchedSearch = hasSearchFilter && input.searchMatchedThreadKeys!.has(memberKey);
        const isActive = input.activeThreadKey === memberKey;
        // Grouped members stay hidden from top-level lists whether collapsed OR expanded
        // (when expanded they render indented under the lead row to avoid duplicates).
        if (leadVisible && !matchedSearch && !isActive) {
          hiddenMemberKeys.add(memberKey);
        }
      }
    }
  }

  return {
    roomByLeadKey,
    parentLeadKeyByMemberKey,
    hiddenMemberKeys,
    memberKeysByLeadKey,
    seatSummaryByThreadKey,
    leadBadgeByKey,
  };
}

export type RoomSeatTone = "attention" | "failed" | "working" | "done" | "idle";
export type RoomCardStatus = "attention" | "working" | "failed" | "paused" | "idle";

export interface RoomCardSeat {
  /** `${environmentId}:${threadId}` */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly name: string;
  readonly isLead: boolean;
  readonly tone: RoomSeatTone;
  /** Null while this client does not hold the seat's thread, such as on an unconnected machine. */
  readonly thread: EnvironmentThreadShell | null;
  readonly projectTitle: string | null;
}

export interface RoomCard {
  /** `${environmentId}:${roomId}`; room ids are only unique within the machine that hosts them. */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly status: RoomCardStatus;
  readonly lead: RoomCardSeat;
  /** Every seat but the lead, those that need the user first. */
  readonly members: ReadonlyArray<RoomCardSeat>;
  /** Seats per tone, the lead included. */
  readonly toneCounts: Readonly<Record<RoomSeatTone, number>>;
  readonly projectTitles: ReadonlyArray<string>;
  readonly projectKeys: ReadonlySet<string>;
  readonly latestActivityMs: number;
}

const SEAT_TONE_BY_STATE: Readonly<Record<RoomSeatState, RoomSeatTone>> = {
  waiting_owner: "attention",
  error: "failed",
  cooking: "working",
  working: "working",
  paused: "idle",
  idle: "idle",
};

const SEAT_TONE_PRIORITY: Readonly<Record<RoomSeatTone, number>> = {
  attention: 0,
  failed: 1,
  working: 2,
  done: 3,
  idle: 4,
};

// Paused and failed rooms wait like idle ones; their label tells them apart.
const ROOM_CARD_STATUS_PRIORITY: Readonly<Record<RoomCardStatus, number>> = {
  attention: 0,
  working: 1,
  failed: 2,
  paused: 2,
  idle: 2,
};

function resolveSeatTone(
  thread: EnvironmentThreadShell | null,
  state: RoomSeatState | undefined,
): RoomSeatTone {
  // The shell is live; the server caches a summary's seat states until the room itself changes.
  if (thread === null) return SEAT_TONE_BY_STATE[state ?? "idle"];
  switch (resolveThreadListRowStatus(thread)) {
    case "approval":
    case "input":
    case "action":
    case "request":
      return "attention";
    case "failed":
    case "limited":
      return "failed";
    case "preparing":
    case "working":
      return "working";
    case "ready":
      return thread.latestRun?.status === "completed" ? "done" : "idle";
    default:
      return "idle";
  }
}

function resolveRoomCardStatus(
  counts: Readonly<Record<RoomSeatTone, number>>,
  paused: boolean,
): RoomCardStatus {
  if (counts.attention > 0) return "attention";
  if (counts.working > 0) return "working";
  if (counts.failed > 0) return "failed";
  return paused ? "paused" : "idle";
}

/**
 * Projects every active room into a card, ordered attention > working > everything else and then
 * by latest activity.
 */
export function projectRoomCards(input: {
  readonly roomsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** Titles keyed by `${environmentId}:${projectId}`. */
  readonly projectTitleByKey: ReadonlyMap<string, string>;
}): ReadonlyArray<RoomCard> {
  if (input.roomsByEnvironment.size === 0) return [];
  const threadByKey = new Map(
    input.threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread] as const),
  );
  const cards: RoomCard[] = [];
  for (const [environmentId, summaries] of input.roomsByEnvironment) {
    for (const summary of summaries) {
      if (summary.room.archivedAt !== null) continue;
      const refs =
        summary.seatThreadRefs ??
        summary.seatThreadIds.map((threadId) => ({ environmentId, threadId }));
      const projectKeys = new Set([`${environmentId}:${summary.room.projectId}`]);
      const projectTitles = new Set<string>();
      const toneCounts = { attention: 0, failed: 0, working: 0, done: 0, idle: 0 };
      let latestActivityMs =
        toSortableTimestamp(summary.room.updatedAt) ?? Number.NEGATIVE_INFINITY;

      const toSeat = (
        ref: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
        seatSummary: ProjectRoomSeatSummary | undefined,
      ): RoomCardSeat => {
        const key = `${ref.environmentId}:${ref.threadId}` as const;
        const thread = threadByKey.get(key) ?? null;
        const tone = resolveSeatTone(thread, seatSummary?.state);
        toneCounts[tone] += 1;
        const projectKey = thread === null ? null : `${thread.environmentId}:${thread.projectId}`;
        const projectTitle =
          projectKey === null ? null : (input.projectTitleByKey.get(projectKey) ?? null);
        if (projectKey !== null) projectKeys.add(projectKey);
        if (projectTitle !== null) projectTitles.add(projectTitle);
        if (thread !== null) {
          latestActivityMs = Math.max(
            latestActivityMs,
            toSortableTimestamp(resolveThreadActivityTimestamp(thread) ?? undefined) ??
              Number.NEGATIVE_INFINITY,
          );
        }
        return {
          key,
          environmentId: ref.environmentId,
          threadId: ref.threadId,
          name: seatSummary?.name || seatSummary?.handle || thread?.title || "",
          isLead: ref.environmentId === environmentId && ref.threadId === summary.leadThreadId,
          tone,
          thread,
          projectTitle,
        };
      };

      const seats = refs.map((ref, index) => toSeat(ref, summary.seatSummaries?.[index]));
      const lead =
        seats.find((seat) => seat.isLead) ??
        toSeat({ environmentId, threadId: summary.leadThreadId }, undefined);
      cards.push({
        key: `${environmentId}:${summary.room.id}`,
        environmentId,
        title: summary.room.title,
        status: resolveRoomCardStatus(toneCounts, summary.room.pausedAt != null),
        lead,
        members: seats
          .filter((seat) => !seat.isLead)
          .sort((a, b) => SEAT_TONE_PRIORITY[a.tone] - SEAT_TONE_PRIORITY[b.tone]),
        toneCounts,
        projectTitles: [...projectTitles],
        projectKeys,
        latestActivityMs,
      });
    }
  }
  return cards.sort(
    (a, b) =>
      ROOM_CARD_STATUS_PRIORITY[a.status] - ROOM_CARD_STATUS_PRIORITY[b.status] ||
      b.latestActivityMs - a.latestActivityMs ||
      a.key.localeCompare(b.key),
  );
}

export function roomCardSeats(card: RoomCard): ReadonlyArray<RoomCardSeat> {
  return [card.lead, ...card.members];
}

/** Rooms with a seat in scope, so hiding a member from the list never leaves it without a card. */
export function filterRoomCards(
  cards: ReadonlyArray<RoomCard>,
  scope: {
    readonly environmentId: EnvironmentId | null;
    readonly projectKeys: ReadonlySet<string> | null;
    readonly searchQuery: string;
    /** Seat threads the thread search matched by title or message. */
    readonly searchHitKeys: ReadonlySet<string>;
  },
): ReadonlyArray<RoomCard> {
  const query = foldSearchText(scope.searchQuery.trim());
  return cards.filter((card) => {
    const seats = roomCardSeats(card);
    if (
      scope.environmentId !== null &&
      card.environmentId !== scope.environmentId &&
      !seats.some((seat) => seat.environmentId === scope.environmentId)
    ) {
      return false;
    }
    if (scope.projectKeys !== null) {
      const scoped = scope.projectKeys;
      if (![...card.projectKeys].some((key) => scoped.has(key))) return false;
    }
    return (
      query.length === 0 ||
      foldSearchText(card.title).includes(query) ||
      seats.some(
        (seat) => scope.searchHitKeys.has(seat.key) || foldSearchText(seat.name).includes(query),
      )
    );
  });
}

export function roomCardsAreEqual(previous: RoomCard, next: RoomCard): boolean {
  const seatsEqual = (a: RoomCardSeat, b: RoomCardSeat) =>
    a.key === b.key &&
    a.name === b.name &&
    a.tone === b.tone &&
    a.thread === b.thread &&
    a.projectTitle === b.projectTitle;
  return (
    previous.key === next.key &&
    previous.title === next.title &&
    previous.status === next.status &&
    seatsEqual(previous.lead, next.lead) &&
    previous.members.length === next.members.length &&
    previous.members.every((seat, index) => seatsEqual(seat, next.members[index]!))
  );
}
