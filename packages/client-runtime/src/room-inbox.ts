import { dedupeRoomEntriesBySourceRunId } from "@t3tools/contracts/room";
import { indexTaskThreads, matchTasksForThread } from "./taskboard/logic.ts";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { resolveThreadCurrentPullRequestLink } from "./threadPullRequests.ts";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ConversationMessage,
} from "@t3tools/contracts/orchestrationV2";
import type { AssetResource } from "@t3tools/contracts/assets";
import { ChatAttachment } from "@t3tools/contracts/chatAttachment";

import { msg } from "gt-i18n";
import { roomAttachmentLimitExceeded } from "@t3tools/contracts/room";
import { RoomSeatId, RoomEntryId } from "@t3tools/contracts/room";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@t3tools/contracts/providerPolicy";
import type {
  EnvironmentId,
  MessageId,
  ThreadId,
  RuntimeRequestId,
} from "@t3tools/contracts/baseSchemas";
import type {
  ProjectRoomArtifactRef,
  ProjectRoomPendingRequestRef,
  ProjectRoomContextWatermark,
  ProjectRoomEntry,
  ProjectRoomSeatSummary,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ProjectRoomSummary,
  RoomEnvironmentStatus,
  RoomId,
  RoomSeatState,
  RoomWorkspaceMode,
} from "@t3tools/contracts/room";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import { detectComposerTrigger } from "@t3tools/shared/composerTrigger";
import { markdownPreview } from "@t3tools/shared/messageSummary";
import { foldSearchText } from "@t3tools/shared/path";

import {
  createRequestGate,
  type RequestAvailability,
  type RequestGateState,
} from "./request-gate.ts";
import * as Equal from "effect/Equal";
import type { EnvironmentThreadShell } from "./state/models.ts";
import { resolveThreadActivityTimestamp, toSortableTimestamp } from "./state/threadSort.ts";
import { resolveThreadListRowStatus } from "./state/threadStatus.ts";

export { roomAttachmentLimitExceeded };
export const roomUnconfirmedMessage = msg(
  "Delivery is unconfirmed. Check the conversation before sending again.",
);
export { isRoomMilestone } from "@t3tools/contracts/room";

export const roomAttachmentLimitMessage = msg(
  "Images up to 10 MB, files up to 50 MB, and 8 attachments per message. For larger files, share the NAS location.",
);
export const roomTransferMessage = (name: string) => msg`Sending attachments to ${{ name }}…`;
export const roomOfflineMessage = msg(
  "The other machine is offline. Try again when it reconnects.",
);
const roomPermissionMessage = msg("Check your permission to send to this thread.");
export function roomAttachmentFailure(error: unknown) {
  const failure = typeof error === "object" && error !== null ? error : {};
  const reason = "attachmentFailure" in failure ? failure.attachmentFailure : undefined;
  if ("_tag" in failure && failure._tag === "EnvironmentAuthorizationError")
    return roomPermissionMessage;
  switch (reason) {
    case "paused":
      return msg("Room paused. Message not sent.");
    case "archived":
      return msg("Room archived. Restore it before sending.");
    case "removed":
      return msg("Seat removed. Choose another recipient.");
    case "changed":
      return msg("Seat conversation changed. Check the recipient before retrying.");
    case "missing":
      return msg("Attachment unavailable. Choose the file again.");
    case "thread_archived":
      return msg("Archived threads can't receive messages. Unarchive the thread to send this.");
    case "permission":
      return roomPermissionMessage;
    case "thread_missing":
      return msg("Thread not found. Choose another recipient.");
    case "accepted":
      return msg("Message accepted. Retry this draft to refresh room history.");
    case "rejected":
      return msg(
        "Message rejected. Check the recipient and edit the message before sending again.",
      );
    case "pair_again":
      return msg("Check the target machine and pair it again.");
    case "pairing_changed":
      return msg(
        "Pairing changed. Check the other thread first. If the message is missing, edit this draft and send it as a new message.",
      );
    case "links_disabled":
      return msg("Linked environments are disabled. Check settings on both machines.");
    case "link_settings":
      return msg("Check the linked environment settings and try again.");
    case "unconfirmed":
      return msg("Delivery unconfirmed. Check the other thread before retrying.");
    case "upgrade":
      return msg("Update T3 Code on the other machine before sending attachments.");
    case "offline":
      return roomOfflineMessage;
    case "limit":
      return roomAttachmentLimitMessage;
    case "upload":
      return msg("Attachment upload failed. Your draft was kept. Try again.");
    default:
      if ("_tag" in failure && failure._tag === "ProjectRoomError")
        return msg("Could not send. Check the room and retry this draft.");
      return msg("Delivery unconfirmed. Check the other thread before retrying.");
  }
}

export function roomAttachmentState(
  items: readonly {
    type: string;
    sizeBytes: number;
    uploadedAttachmentId?: string;
    uploadEnvironmentId?: EnvironmentId;
  }[],
  host: EnvironmentId,
) {
  if (roomAttachmentLimitExceeded(items)) return "limit";
  if (items.some((a) => !a.uploadedAttachmentId || a.uploadEnvironmentId !== host))
    return "pending";
  return "ready";
}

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

const TURN_REPORT = /^(本轮(?:完成|失败|已中断)：)(.+)$/gmu;
const LEADING_MARKS = /^\s*(?:(?:[-*+>]|#{1,6})\s+)+/u;
const CODE_OR_HEADING = /(`+)[^`].*?\1|(?<=\s)#{2,6}\s+/gu;

/**
 * An entry as it reads. The server writes a finished turn as one line behind its result, where
 * the marks of a heading no longer start a line and Markdown shows them as typed.
 */
function readableRoomEntry(entry: ProjectRoomEntry): ProjectRoomEntry {
  if (entry.fromHandle.toLowerCase() === "owner") return entry;
  const text = entry.text.replace(
    TURN_REPORT,
    (_line, result: string, reply: string) =>
      result +
      reply
        .replace(LEADING_MARKS, "")
        .replace(CODE_OR_HEADING, (found, ticks?: string) => (ticks ? found : "")),
  );
  return text === entry.text ? entry : { ...entry, text };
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
    .reverse()
    .map(readableRoomEntry);
}

export { dedupeRoomEntriesBySourceRunId };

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

/** The members that the `@` before the cursor may mean, and the text a choice replaces. */
export function roomMentionChoices<T extends Pick<ProjectRoomSeatView, "handle" | "name">>(
  text: string,
  cursor: number,
  seats: ReadonlyArray<T>,
) {
  const trigger = detectComposerTrigger(text, cursor);
  if (trigger?.kind !== "path") return null;
  const query = foldSearchText(trigger.query);
  const found = seats.filter((seat) =>
    [seat.handle, seat.name].some((name) => foldSearchText(name).includes(query)),
  );
  return found.length === 0
    ? null
    : { start: trigger.rangeStart, end: trigger.rangeEnd, seats: found };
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
  readonly unconfirmedHandles?: readonly string[] | undefined;
  readonly failures?: ProjectRoomEntry["failures"];
  readonly queuedHandles?: readonly string[] | undefined;
  readonly failedHandles?: readonly string[] | undefined;
  readonly toHandles: ReadonlyArray<string>;
  readonly artifactRefs: ReadonlyArray<ProjectRoomArtifactRef>;
  readonly sourceThreadId: ThreadId | null;
  readonly sourceEnvironmentId?: EnvironmentId | undefined;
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

export function roomDayBreaks(items: readonly RoomTimelineItem[], now: Date, timeZone?: string) {
  const calendar = timeZone
    ? new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "numeric",
        day: "numeric",
      })
    : null;
  const day = (date: Date) => {
    if (!calendar) return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const parts = calendar.formatToParts(date);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day"));
  };
  const today = day(now);
  const breaks = new Map<number, "today" | "yesterday" | Date>();
  let previous: number | undefined;
  for (const item of items) {
    const instant = DateTime.make(item.createdAt);
    if (instant._tag === "None") continue;
    const date = DateTime.toDateUtc(instant.value);
    const key = day(date);
    if (key !== previous)
      breaks.set(item.seq, key === today ? "today" : today - key === 86400000 ? "yesterday" : date);
    previous = key;
  }
  return breaks;
}

export function roomReadingWindow(
  snapshot: Pick<
    ProjectRoomSnapshot,
    "ownerUnreadCount" | "ownerFirstUnreadSeq" | "entries" | "latestSeq" | "room"
  >,
  previous?: {
    latest: number;
    read: number;
    tail: number;
    generation: number;
    firstUnread: number | null | undefined;
  },
) {
  const first = snapshot.entries[0]?.seq;
  const tail = snapshot.entries.at(-1)?.seq;
  if (previous && (first === undefined || previous.tail === 0 || first <= previous.tail)) {
    return { ...previous, tail: tail ?? previous.tail };
  }
  return {
    firstUnread: snapshot.ownerUnreadCount === 0 ? null : snapshot.ownerFirstUnreadSeq,
    latest: snapshot.latestSeq,
    read: snapshot.room.ownerLastReadSeq,
    tail: tail ?? 0,
    generation: (previous?.generation ?? -1) + 1,
  };
}

/** A missing sequence on an older server requires looking behind a possible automatic summary. */
function roomUnreadBoundary(
  items: readonly RoomTimelineItem[],
  reading: ReturnType<typeof roomReadingWindow>,
  before: number | undefined,
) {
  const { firstUnread, read, latest } = reading;
  if (firstUnread === null) return { unread: undefined, missingHistory: false };
  if (firstUnread !== undefined)
    return { unread: firstUnread, missingHistory: before !== undefined && before > firstUnread };
  const candidate = firstUnreadItem(items, read, latest);
  const missingHistory =
    before !== undefined &&
    (before > read + 1 ||
      (candidate?.type === "member_bubble" &&
        candidate.kind === "turn_summary" &&
        candidate.sourceRunId !== null));
  return { unread: missingHistory ? undefined : candidate?.seq, missingHistory };
}

function firstUnreadItem(items: readonly RoomTimelineItem[], readSeq: number, latestSeq: number) {
  return items.find(
    (item) =>
      item.seq > readSeq &&
      item.seq <= latestSeq &&
      item.type === "member_bubble" &&
      item.kind !== "system" &&
      (item.text.trim() || item.artifactRefs.length),
  );
}

export function firstRoomUnread(
  items: readonly RoomTimelineItem[],
  readSeq: number,
  latestSeq: number,
) {
  return firstUnreadItem(items, readSeq, latestSeq)?.seq;
}

export type RoomReply = {
  readonly seatId: RoomSeatId;
  readonly name: string;
  readonly quote: string;
};
export function roomReplyFor(
  item: RoomTimelineBubbleItem,
  seats: readonly ProjectRoomSeatView[],
): RoomReply | null {
  const seat =
    item.type === "owner_bubble"
      ? seats.find((s) => s.role === "lead")
      : seats.find((s) => s.seatId === item.fromSeatId);
  if (!seat || !canReplyToRoomSeat(seat)) return null;
  const text = item.text.trim() || item.artifactRefs.map((ref) => ref.label || ref.path).join(", ");
  return {
    seatId: seat.seatId,
    name: seat.name || seat.handle,
    quote: (markdownPreview(text) || text).replace(/\s+/gu, " ").slice(0, 180),
  };
}

export function canReplyToRoomSeat(
  seat: Pick<ProjectRoomSeatView, "environmentStatus" | "state">,
  hasAttachments = false,
) {
  // An unavailable peer is also shown as paused. Only a fresh link resolution can say why.
  if (
    hasAttachments &&
    (seat.environmentStatus === "offline" || seat.environmentStatus === "connecting")
  )
    return true;
  return (
    seat.state !== "paused" &&
    seat.state !== "error" &&
    (!seat.environmentStatus || seat.environmentStatus === "online")
  );
}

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
  const sorted = dedupeRoomEntriesBySourceRunId(entries)
    .map(readableRoomEntry)
    .sort((a, b) => a.seq - b.seq);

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
      unconfirmedHandles: entry.unconfirmedHandles,
      failures: entry.failures,
      queuedHandles: entry.queuedHandles,
      failedHandles: entry.failedHandles,
      artifactRefs: entry.artifactRefs ?? [],
      sourceThreadId: entry.sourceThreadId,
      sourceEnvironmentId: entry.sourceEnvironmentId,
      sourceRunId: entry.sourceRunId,
      visibility: entry.visibility,
      runStatus: entry.runStatus,
      text: entry.text || entry.failures?.flatMap((f) => f.names ?? []).join(", ") || "",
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
  readonly hasActiveChildren?: boolean;
  /** Null while this client does not hold the seat's thread, such as on an unconnected machine. */
  readonly thread: EnvironmentThreadShell | null;
  readonly projectTitle: string | null;
}

export interface RoomCard {
  readonly roomId: RoomId;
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
  /** It holds messages the user has not read. */
  readonly unread: boolean;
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
  summary: ProjectRoomSeatSummary | undefined,
): RoomSeatTone {
  const state = summary?.state;
  const children = !!summary?.activeSubagentCount || summary?.waitingOnChildren;
  if (children && state === "waiting_owner") return "attention";
  if (children && !thread) return "working";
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
      return children ? "working" : "failed";
    case "preparing":
    case "waiting":
    case "working":
      return "working";
    case "ready":
      if (children) return "working";
      return thread.latestRun?.status === "completed" ? "done" : "idle";
    default:
      return children ? "working" : "idle";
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
        const tone = resolveSeatTone(thread, seatSummary);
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
          hasActiveChildren: !!seatSummary?.activeSubagentCount || !!seatSummary?.waitingOnChildren,
          thread,
          projectTitle,
        };
      };

      const seats = refs.map((ref, index) => toSeat(ref, summary.seatSummaries?.[index]));
      const lead =
        seats.find((seat) => seat.isLead) ??
        toSeat({ environmentId, threadId: summary.leadThreadId }, undefined);
      cards.push({
        roomId: summary.room.id,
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
        unread: summary.ownerUnreadCount > 0,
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
    previous.unread === next.unread &&
    seatsEqual(previous.lead, next.lead) &&
    previous.members.length === next.members.length &&
    previous.members.every((seat, index) => seatsEqual(seat, next.members[index]!))
  );
}

export const RoomSendAttempt = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  roomId: Schema.String,
  seatId: RoomSeatId,
  text: Schema.String,
  payload: Schema.Array(ChatAttachment),
  dispatchMode: Schema.optional(Schema.Literals(["auto", "queue"])),
});
export type RoomSendAttempt = typeof RoomSendAttempt.Type;
export const RoomDraftSend = Schema.Union([
  RoomSendAttempt,
  Schema.Struct({
    roomId: Schema.String,
    seatId: RoomSeatId,
    id: Schema.Null,
    version: Schema.Null,
  }),
]);
export type RoomDraftSend = typeof RoomDraftSend.Type;
type RoomDraftOwnership = {
  readonly roomSelection?: RoomSelection | undefined;
  readonly roomVersion?: string | undefined;
  readonly roomSend?: RoomDraftSend | undefined;
};

// Only drafts that have entered room delivery need a revision.
export function editRoomDraft(
  draft: RoomDraftOwnership,
  newId: () => string,
  keepRecipient = true,
) {
  if (draft.roomVersion === undefined) return {};
  const sent = draft.roomSend;
  // Group drafts with a selection already persist their recipient separately.
  return {
    roomVersion: newId(),
    roomSend:
      keepRecipient && sent && !draft.roomSelection
        ? { roomId: sent.roomId, seatId: sent.seatId, id: null, version: null }
        : undefined,
  };
}

export function savedRoomRequest(
  draft: RoomDraftOwnership | undefined,
  roomId: string,
  seatId: string,
) {
  const sent = draft?.roomSend;
  return sent &&
    sent.id !== null &&
    sent.version === draft?.roomVersion &&
    sent.roomId === roomId &&
    sent.seatId === seatId
    ? sent
    : undefined;
}
export function roomSendAttempt(
  previous: RoomDraftSend | undefined,
  input: {
    version?: string | undefined;
    roomId: string;
    seatId: string;
    text: string;
    payload?: readonly ChatAttachment[];
    dispatchMode?: "queue" | "auto";
  },
  newId: () => string,
): RoomSendAttempt {
  const saved = savedRoomRequest(
    { roomSend: previous, roomVersion: input.version },
    input.roomId,
    input.seatId,
  );
  if (saved) return saved;
  return {
    id: `room_send:${newId()}`,
    version: previous && previous.version === input.version ? newId() : (input.version ?? newId()),
    roomId: input.roomId,
    seatId: RoomSeatId.make(input.seatId),
    text: input.text,
    payload: input.payload ?? [],
    ...(input.dispatchMode ? { dispatchMode: input.dispatchMode } : {}),
  };
}

export function ownsRoomSend(draft: RoomDraftOwnership | undefined, id: string, version: string) {
  return (
    draft?.roomVersion === version &&
    draft.roomSend?.id === id &&
    draft.roomSend.version === version
  );
}

export function retryAfterRoomMismatch(
  attempt: RoomSendAttempt,
  error: unknown,
  newId: () => string,
) {
  return requiresNewRoomRequest(error) ? { ...attempt, id: `room_send:${newId()}` } : attempt;
}
function requiresNewRoomRequest(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    (("requestMismatch" in error && error.requestMismatch === true) ||
      ("deliveryFailed" in error && error.deliveryFailed === true))
  );
}

const sendingDrafts = new Set<string>();
const sendListeners = new Set<() => void>();
export function subscribeRoomSends(listener: () => void) {
  sendListeners.add(listener);
  return () => {
    sendListeners.delete(listener);
  };
}
export function isRoomSending(key: string) {
  return sendingDrafts.has(key);
}
export function beginRoomSend(key: string) {
  if (sendingDrafts.has(key)) return null;
  sendingDrafts.add(key);
  for (const listener of sendListeners) listener();
  return () => {
    sendingDrafts.delete(key);
    for (const listener of sendListeners) listener();
  };
}

export function roomEntryTarget(
  entry: Pick<ProjectRoomEntry, "sourceThreadId" | "sourceEnvironmentId" | "fromSeatId">,
  seats: readonly ProjectRoomSeatView[],
) {
  const matches = seats.filter(
    (s) =>
      s.threadId === entry.sourceThreadId &&
      (entry.sourceEnvironmentId === undefined || s.environmentId === entry.sourceEnvironmentId) &&
      (entry.fromSeatId === null || s.seatId === entry.fromSeatId),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export const ROOM_HISTORY_PAGE_SIZE = 100;
export function initialRoomHistory(detail: ProjectRoomSnapshot) {
  return {
    roomId: detail.room.id,
    reading: roomReadingWindow(detail),
    live: detail.entries,
    entries: detail.entries as readonly ProjectRoomEntry[],
    reachedStart: false,
  };
}
type RoomHistoryState = ReturnType<typeof initialRoomHistory>;

// Retain rolled-off entries only while the subscription overlaps the loaded window.

/** Stable composite key identifying a room entry across rooms. */
export function roomEntryCompositeKey(roomId: string, entryId: string): string {
  return `${roomId}:${entryId}`;
}

/** Deduplicates room entries by `(roomId, id)`, keeping the latest occurrence sorted by `seq`. */
export function dedupeRoomEntriesById<T extends Pick<ProjectRoomEntry, "roomId" | "id" | "seq">>(
  entries: ReadonlyArray<T>,
): T[] {
  const byKey = new Map<string, T>();
  const order: string[] = [];
  for (const entry of entries) {
    const key = roomEntryCompositeKey(entry.roomId, entry.id);
    if (!byKey.has(key)) order.push(key);
    byKey.set(key, entry);
  }
  return order.map((key) => byKey.get(key)!).sort((a, b) => a.seq - b.seq);
}

/** Filters entries that are genuinely new after a `(seq, seenKeys)` notification watermark. */
export function filterNewRoomEntriesAfter<
  T extends Pick<ProjectRoomEntry, "roomId" | "id" | "seq">,
>(
  entries: ReadonlyArray<T>,
  watermark: { readonly seq: number; readonly seenKeys?: ReadonlySet<string> | undefined },
): T[] {
  return entries.filter((entry) => {
    if (entry.seq <= watermark.seq) return false;
    const key = roomEntryCompositeKey(entry.roomId, entry.id);
    return !watermark.seenKeys?.has(key);
  });
}

export function syncRoomHistory(
  history: RoomHistoryState,
  detail: ProjectRoomSnapshot,
  loading: boolean,
): RoomHistoryState {
  if (history.roomId !== detail.room.id) {
    const next = initialRoomHistory(detail);
    return { ...next, reading: { ...next.reading, generation: history.reading.generation + 1 } };
  }
  const reading = roomReadingWindow(detail, history.reading);
  const keepFrom = reading.firstUnread === undefined ? reading.read + 1 : reading.firstUnread;

  const boundary = detail.entries[0]?.seq;
  const split = history.entries.findIndex((entry) => entry.seq === boundary);
  const retain =
    split >= 0 &&
    (history.reachedStart ||
      (keepFrom !== null &&
        boundary !== undefined &&
        boundary > keepFrom &&
        history.entries[0]!.seq <= keepFrom) ||
      history.entries.length > history.live.length ||
      loading);
  const mergedEntries = retain
    ? dedupeRoomEntriesById([...history.entries.slice(0, split), ...detail.entries])
    : dedupeRoomEntriesById(detail.entries);
  return {
    roomId: detail.room.id,
    reading,
    live: detail.entries,
    entries: mergedEntries,
    reachedStart: retain && history.reachedStart,
  };
}
function roomHistoryCursor(history: RoomHistoryState) {
  const first = history.entries[0]?.seq;
  return {
    first,
    generation: history.reading.generation,
    canLoad:
      !history.reachedStart &&
      first !== undefined &&
      first > 1 &&
      history.entries.length >= ROOM_HISTORY_PAGE_SIZE,
  };
}
export function validRoomPage(page: ProjectRoomSnapshot, roomId: RoomId, first: number) {
  return (
    page.room.id === roomId &&
    page.entries.every(
      (entry, index) =>
        entry.roomId === roomId &&
        entry.seq < first &&
        (index === 0 || entry.seq > page.entries[index - 1]!.seq),
    )
  );
}
export function prependRoomPage(
  history: RoomHistoryState,
  page: ProjectRoomSnapshot,
  first: number,
  generation: number,
): RoomHistoryState {
  if (
    page.room.id !== history.roomId ||
    history.reading.generation !== generation ||
    history.entries[0]?.seq !== first
  )
    return history;
  return {
    ...history,
    reachedStart: page.entries.length < ROOM_HISTORY_PAGE_SIZE,
    entries: dedupeRoomEntriesById([...page.entries, ...history.entries]),
  };
}

type LiveSeat = Pick<
  ProjectRoomSeatView,
  "state" | "role" | "activeSubagentCount" | "waitingOnChildren" | "environmentStatus"
>;

export function selectActiveSeats<T extends LiveSeat>(seats: readonly T[]) {
  return seats
    .filter(
      (seat) =>
        seat.environmentStatus !== "offline" &&
        seat.environmentStatus !== "connecting" &&
        (seat.state === "working" ||
          seat.state === "cooking" ||
          seat.waitingOnChildren ||
          !!seat.activeSubagentCount),
    )
    .sort((a, b) => Number(b.role === "lead") - Number(a.role === "lead"));
}

export function selectRoomLiveActivity<T extends LiveSeat>(seats: readonly T[]) {
  const active = selectActiveSeats(seats);
  return {
    active,
    waitingForOwner: seats.filter((seat) => seat.state === "waiting_owner"),
    waitingOnChildren: active.filter((seat) => seat.waitingOnChildren),
    activeSubagentCount: active.reduce((sum, seat) => sum + (seat.activeSubagentCount ?? 0), 0),
  };
}

type LeadMessage = Pick<
  OrchestrationV2ConversationMessage,
  "threadId" | "runId" | "role" | "streaming" | "text"
> &
  Partial<Pick<OrchestrationV2ConversationMessage, "id">>;
export function projectRoomConversation(
  environmentId: EnvironmentId,
  timeline: readonly RoomTimelineItem[],
  entries: readonly ProjectRoomEntry[],
  room: ProjectRoomSnapshot["room"],
  messages: readonly LeadMessage[],
) {
  const progress = new Map<number, Extract<GroupChatFeedItem, { type: "progress_fold" }>>();
  const local = messages.filter(
    (message) => message.threadId === room.leadThreadId && !message.streaming,
  );
  const replies = new Map(
    local
      .filter((m) => m.role === "assistant" && m.runId && m.text.trim())
      .map((m) => [m.runId, m.text]),
  );
  const full = local.filter(
    (message): message is OrchestrationV2ConversationMessage =>
      message.id !== undefined && "createdAt" in message && "createdBy" in message,
  );
  const leadHandle = entries.find((e) => e.fromSeatId === room.leadSeatId)?.fromHandle ?? "lead";
  const feed = projectGroupChatFeed({
    leadMessages: full,
    roomEntries: entries,
    leadSeatId: room.leadSeatId,
    leadHandle,
  });
  const visible = new Set(feed.map((row) => row.key));
  const posted = new Set<string>();
  const items = timeline.map((item) => {
    if (
      item.type === "system_line" ||
      item.fromSeatId !== room.leadSeatId ||
      item.sourceThreadId !== room.leadThreadId ||
      !item.sourceRunId ||
      (item.sourceEnvironmentId && item.sourceEnvironmentId !== environmentId)
    )
      return item;
    if (item.kind === "turn_summary" && item.runStatus === "completed") {
      const reply = replies.get(item.sourceRunId);
      if (reply) {
        posted.add(item.sourceRunId);
        return { ...item, text: reply };
      }
    }
    return item;
  });
  if (!full.length) return { items, progress };
  const remaining = items.filter(
    (item) => item.type !== "owner_bubble" || visible.has("room-entry:" + item.id),
  );
  for (const [index, row] of feed.entries()) {
    if (row.type === "member_entry" || row.key.startsWith("room-entry:")) continue;
    const msg = row.type === "progress_fold" ? undefined : row.message;
    if (row.type === "lead_message" && row.message.runId && posted.has(row.message.runId)) continue;
    const owner = row.type === "owner_message";
    const seq = -1 - index;
    if (row.type === "progress_fold") progress.set(seq, row);
    remaining.push({
      type: owner ? "owner_bubble" : "member_bubble",
      id: RoomEntryId.make(row.key),
      seq,
      kind: owner ? "owner_message" : "lead_feed",
      fromSeatId: owner ? null : room.leadSeatId,
      fromHandle: owner ? "owner" : leadHandle,
      toHandles: [],
      sourceThreadId: room.leadThreadId,
      sourceRunId: msg?.runId ?? null,
      visibility: "room",
      runStatus: null,
      createdAt: row.createdAt,
      isLong: false,
      isWorkflow: false,
      text:
        row.type === "progress_fold"
          ? row.messages.map((m) => m.text).join("\n")
          : row.message.text,
      artifactRefs: (msg?.attachments ?? []).map((a): ProjectRoomArtifactRef => ({
        path: a.id,
        label: a.name,
        type: a.type === "image" ? "image" : "file",
        attachmentId: a.id,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
      })),
    });
  }
  return {
    items: remaining.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    progress,
  };
}
type LeadSeat = Pick<
  ProjectRoomSeatView,
  "seatId" | "role" | "handle" | "environmentId" | "threadId" | "activeRunId" | "activeMessageId"
>;

/** Only use the lead conversation already available to this viewer. Room and thread updates can arrive in either order. */
export function selectRoomStreamingReply<T extends LeadMessage>(
  lead: LeadSeat | undefined,
  environmentId: EnvironmentId,
  messages: readonly T[],
  entries: readonly ProjectRoomEntry[],
): T | undefined {
  if (
    !lead ||
    lead.role !== "lead" ||
    lead.environmentId !== environmentId ||
    lead.activeRunId === null
  )
    return;
  const message = messages.findLast(
    (m) =>
      m.role === "assistant" &&
      m.threadId === lead.threadId &&
      m.runId !== null &&
      (!lead.activeRunId || m.runId === lead.activeRunId) &&
      (!lead.activeMessageId || !m.id || m.id === lead.activeMessageId),
  );
  if (!message?.streaming || !message.text.trim()) return;
  const posted = entries.some(
    (e) =>
      (e.kind === "turn_summary" || e.kind === "agent_post" || e.kind === "lead_feed") &&
      e.fromHandle.toLowerCase() !== "owner" &&
      (e.fromSeatId
        ? e.fromSeatId === lead.seatId
        : e.fromHandle.toLowerCase() === lead.handle.toLowerCase()) &&
      (!e.sourceEnvironmentId || e.sourceEnvironmentId === environmentId) &&
      e.sourceThreadId === lead.threadId &&
      e.sourceRunId === message.runId,
  );
  return posted ? undefined : message;
}

/** A task on the host board names a thread, not an environment. Never guess between peers. */
export function selectRoomWork(
  seats: readonly ProjectRoomSeatView[],
  tasks: readonly TaskboardTask[],
  viewer: { environmentId: EnvironmentId; threadId: ThreadId },
) {
  const byThread = indexTaskThreads(
    seats.map((s) => ({ id: s.threadId, environmentId: s.environmentId })),
  );
  const member = seats.find(
    (s) => s.threadId === viewer.threadId && s.environmentId === viewer.environmentId,
  );
  const visible = member?.role === "seat" ? [member] : seats;
  const running = new Set(selectActiveSeats(visible));
  const doing = tasks.filter((task) => task.status === "doing");
  return visible
    .flatMap((seat) => {
      const matches = byThread.get(seat.threadId) ? matchTasksForThread(doing, seat.threadId) : [];
      const live = running.has(seat);
      if (!live && matches.length === 0) return [];
      return [{ seat, live, tasks: matches }];
    })
    .sort(
      (a, b) =>
        Number(b.live) - Number(a.live) ||
        Number(b.tasks.length > 0) - Number(a.tasks.length > 0) ||
        a.seat.createdAt.localeCompare(b.seat.createdAt),
    );
}

export const ROOM_READ_DELAY_MS = 300;

export function roomHistoryView(history: RoomHistoryState) {
  const cursor = roomHistoryCursor(history);
  const items = projectRoomTimeline(history.entries);
  const boundary = roomUnreadBoundary(
    items,
    history.reading,
    cursor.canLoad ? cursor.first : undefined,
  );
  const ready =
    !boundary.missingHistory && (history.entries.at(-1)?.seq ?? 0) >= history.reading.latest;
  return { ...cursor, ...boundary, items, ready };
}

export function canMarkRoomRead(
  detail: Pick<ProjectRoomSnapshot, "latestSeq" | "room">,
  foreground: boolean,
  atEnd: boolean,
) {
  return foreground && atEnd && detail.latestSeq > detail.room.ownerLastReadSeq;
}

export function roomMessageBody(item: RoomTimelineBubbleItem) {
  const match = item.type === "owner_bubble" && /^> ([^\n]+)\n\n/u.exec(item.text);
  return match
    ? { quote: match[1], text: item.text.slice(match[0].length) }
    : { quote: null, text: item.text };
}

export function roomRequestKey(request: ProjectRoomPendingRequestRef) {
  return JSON.stringify([request.environmentId, request.threadId, request.requestId]);
}

/**
 * What waits in a room, whoever asked first before the rest. The room lists it member by member.
 * What is already on screen keeps its place, so nothing that comes later moves it.
 */
export function roomRequestsInOrder(
  requests: readonly ProjectRoomPendingRequestRef[],
  shown: readonly string[],
  /** Null while this client does not know when it was asked. */
  askedMs: (request: ProjectRoomPendingRequestRef) => number | null,
): readonly ProjectRoomPendingRequestRef[] {
  const place = (request: ProjectRoomPendingRequestRef) => {
    const at = shown.indexOf(roomRequestKey(request));
    return at < 0
      ? ([shown.length, askedMs(request) ?? Number.MAX_VALUE] as const)
      : ([at, 0] as const);
  };
  return requests
    .map((request) => ({ request, place: place(request) }))
    .sort((a, b) => a.place[0] - b.place[0] || a.place[1] - b.place[1])
    .map(({ request }) => request);
}

export function roomRequestSeat(
  request: ProjectRoomPendingRequestRef,
  seats: readonly ProjectRoomSeatView[],
) {
  return seats.find(
    (seat) =>
      seat.seatId === request.seatId &&
      seat.threadId === request.threadId &&
      seat.environmentId === request.environmentId,
  );
}

type ApprovalDetail = {
  live: boolean;
  requests: readonly Pick<OrchestrationV2RuntimeRequest, "id" | "status">[];
};

export function roomApprovalStatus(
  request: ProjectRoomPendingRequestRef,
  states: ReadonlyMap<string, RequestGateState>,
  detail: ApprovalDetail | undefined,
) {
  const action = states.get(roomRequestKey(request));
  if (action === "sending" || action === "sent") return action;
  const record = detail?.live ? detail.requests.find((r) => r.id === request.requestId) : undefined;
  // Room and thread streams have independent cursors. Even a live thread can
  // precede this request, so only a matching terminal record proves settlement.
  if (!record) return "loading";
  if (record.status !== "pending") return "resolved";
  return action ?? "pending";
}

export function roomApprovalOptions(
  options: readonly ProviderApprovalOption[] | undefined,
  deny: string,
  allow: string,
  session: string,
): readonly ProviderApprovalOption[] {
  if (!options)
    return [
      { decision: "decline", label: deny },
      { decision: "accept", label: allow },
      { decision: "acceptForSession", label: session },
    ];
  const rank = (option: ProviderApprovalOption) =>
    option.decision === "decline" ? 0 : option.decision === "accept" ? 1 : 2;
  return [...options]
    .sort((a, b) => rank(a) - rank(b))
    .map((option) =>
      option.decision === "decline"
        ? { ...option, label: deny }
        : option.decision === "accept"
          ? { ...option, label: allow }
          : option,
    );
}

/** The requests out of view that still want an answer. */
function hiddenRequests(
  requests: readonly ProjectRoomPendingRequestRef[],
  visible: ReadonlySet<string>,
  states: ReadonlyMap<string, RequestGateState>,
  detailFor?: (request: ProjectRoomPendingRequestRef) => ApprovalDetail | undefined,
) {
  return requests.filter((request) => {
    if (visible.has(roomRequestKey(request))) return false;
    const status = roomApprovalStatus(request, states, detailFor?.(request));
    return status === "pending" || status === "failed" || status === "loading";
  });
}

/** The request out of view to lead to: one that came since the room was opened, else the first. */
export function roomWaitingHint(input: {
  readonly requests: readonly ProjectRoomPendingRequestRef[];
  readonly visible: ReadonlySet<string>;
  /** Asked when the room was opened, or seen since. */
  readonly known: ReadonlySet<string>;
  readonly states: ReadonlyMap<string, RequestGateState>;
  readonly detailFor?: (request: ProjectRoomPendingRequestRef) => ApprovalDetail | undefined;
}) {
  const hidden = hiddenRequests(input.requests, input.visible, input.states, input.detailFor);
  const came = hidden.find((request) => !input.known.has(roomRequestKey(request)));
  const request = came ?? hidden[0];
  if (!request) return null;
  const key = roomRequestKey(request);
  return {
    key,
    kind: request.kind,
    isNew: came !== undefined,
    failed: input.states.get(key) === "failed",
  };
}

export function roomApprovalHint(
  requests: readonly ProjectRoomPendingRequestRef[],
  visible: ReadonlySet<string>,
  states: ReadonlyMap<string, RequestGateState>,
  detailFor?: (request: ProjectRoomPendingRequestRef) => ApprovalDetail | undefined,
) {
  const hidden = hiddenRequests(
    requests.filter((request) => request.kind === "approval"),
    visible,
    states,
    detailFor,
  );
  const first = hidden[0];
  if (!first) return null;
  return {
    key: roomRequestKey(first),
    name: first.name || first.handle,
    count: hidden.length,
    failed: hidden.some((request) => {
      const state = states.get(roomRequestKey(request));
      return state === "failed";
    }),
  };
}

export function createRoomApprovalGate() {
  const gate = createRequestGate();
  async function submit<T extends { _tag: "Success" | "Failure" }>(
    request: ProjectRoomPendingRequestRef,
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    available: () => RequestAvailability,
    send: (command: {
      environmentId: EnvironmentId;
      input: {
        threadId: ThreadId;
        requestId: RuntimeRequestId;
        decision: ProviderApprovalDecision;
      };
    }) => Promise<T>,
  ) {
    if (request.kind !== "approval" || request.requestId !== requestId) return "resolved";
    return gate.submit(roomRequestKey(request), available, () =>
      send({
        environmentId: request.environmentId,
        input: { threadId: request.threadId, requestId, decision },
      }),
    );
  }
  return {
    submit,
    retain: (requests: readonly ProjectRoomPendingRequestRef[]) =>
      gate.retain(new Set(requests.map(roomRequestKey))),
    snapshot: gate.snapshot,
    subscribe: gate.subscribe,
  };
}

export function buildArtifactAssetResource(
  ref: ProjectRoomArtifactRef,
  sourceThreadId: ThreadId | null,
): AssetResource | null {
  if (ref.attachmentId && ref.attachmentId.trim().length > 0) {
    return {
      _tag: "attachment",
      attachmentId: ref.attachmentId.trim(),
      ...(ref.label && ref.label.trim().length > 0 ? { fileName: ref.label.trim() } : {}),
      ...(ref.mimeType && ref.mimeType.trim().length > 0 ? { mimeType: ref.mimeType.trim() } : {}),
      disposition: "inline",
    };
  }
  if (sourceThreadId !== null && ref.path.trim().length > 0) {
    return {
      _tag: "media-file",
      threadId: sourceThreadId,
      path: ref.path.trim(),
    };
  }
  return null;
}

const RoomAddress = Schema.Struct({
  seatId: RoomSeatId,
  environmentId: Schema.String,
  threadId: Schema.String,
});
export const RoomSelection = Schema.Struct({
  // A timeout can leave the owner entry in the live window before the retry starts.
  afterSeq: Schema.optional(Schema.Number),
  recipient: Schema.optional(RoomAddress),
  reply: Schema.optional(
    Schema.Struct({ ...RoomAddress.fields, name: Schema.String, quote: Schema.String }),
  ),
});
export type RoomSelection = typeof RoomSelection.Type;
export function roomDraftBody(text: string, selection: RoomSelection | undefined) {
  const reply = selection?.reply;
  return reply
    ? "> " + reply.name.replace(/\s+/gu, " ") + ": " + reply.quote + "\n\n" + text.trim()
    : selection
      ? text.trim()
      : text;
}
export function roomChatPrefix(host: string) {
  return JSON.stringify(["room", host]) + "/";
}
export function roomChatKey(host: string, roomId: string) {
  return roomChatPrefix(host) + JSON.stringify(roomId);
}
type Address = { environmentId: string; threadId: string; seatId: string };
export function roomAddress({ seatId, environmentId, threadId }: typeof RoomAddress.Type) {
  return { seatId, environmentId, threadId };
}
export function roomDestination<T extends Address>(
  seats: readonly T[],
  lead: T | undefined,
  selection: { recipient?: Address | undefined; reply?: Address | undefined } | undefined,
) {
  const address = selection?.reply ?? selection?.recipient;
  if (!address) return lead;
  return seats.find(
    (s) =>
      s.seatId === address.seatId &&
      s.threadId === address.threadId &&
      s.environmentId === address.environmentId,
  );
}
export function roomCandidates<
  T extends {
    environmentId: string;
    threadId: string;
    title: string;
    project: string;
    machine: string;
    archivedAt?: string | null;
    parentThreadId?: string | null;
  },
>(
  threads: readonly T[],
  seats: readonly { environmentId: string; threadId: string }[],
  query: string,
) {
  const key = (s: { environmentId: string; threadId: string }) =>
    JSON.stringify([s.environmentId, s.threadId]);
  const used = new Set(seats.map(key));
  const search = foldSearchText(query.trim());
  return threads.filter((t) => {
    if (t.archivedAt || t.parentThreadId || used.has(key(t))) return false;
    used.add(key(t));
    return !search || foldSearchText([t.title, t.project, t.machine].join(" ")).includes(search);
  });
}
export function roomStopFailures(results: readonly { handle: string; outcome: string }[]) {
  return results
    .filter((r) => r.outcome === "failed" || r.outcome === "unknown")
    .map((r) => "@" + r.handle);
}
export type RoomOutgoing = {
  after: number;
  handle: string;
  text: string;
  entryId?: string | undefined;
};
export function roomEchoed(entries: readonly ProjectRoomEntry[], sent: RoomOutgoing) {
  return entries.some((e) =>
    sent.entryId
      ? e.id === sent.entryId
      : e.seq > sent.after &&
        e.kind === "owner_message" &&
        e.text === sent.text &&
        e.toHandles.length === 1 &&
        e.toHandles[0] === sent.handle,
  );
}

export function roomSeatMode(
  thread: Pick<EnvironmentThreadShell, "runtimeMode" | "interactionMode" | "worktreePath">,
): RoomWorkspaceMode {
  if (thread.runtimeMode === "approval-required" && thread.interactionMode === "plan")
    return "read_only";
  return thread.worktreePath === null ? "local" : "worktree";
}
type RoomSummaries = ReadonlyMap<EnvironmentId, readonly ProjectRoomSummary[]>;
const roomMembers = (rooms: RoomSummaries, archived: boolean) =>
  Array.from(rooms).flatMap(([environmentId, groups]) =>
    groups.flatMap((g) =>
      (g.room.archivedAt !== null) !== archived
        ? []
        : [
            { environmentId, threadId: g.leadThreadId },
            ...(g.seatThreadRefs ??
              g.seatThreadIds.map((threadId) => ({ environmentId, threadId }))),
          ],
    ),
  );
export const activeRoomMembers = (rooms: RoomSummaries) => roomMembers(rooms, false);

/** `${environmentId}:${threadId}` of those only archived rooms hold; they stay inside with them. */
export function archivedRoomThreadKeys(rooms: RoomSummaries): ReadonlySet<string> {
  const key = (member: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }) =>
    `${member.environmentId}:${member.threadId}`;
  const active = new Set(roomMembers(rooms, false).map(key));
  return new Set(
    roomMembers(rooms, true)
      .map(key)
      .filter((member) => !active.has(member)),
  );
}
export function roomChatPresentation<A>(
  approvals: A,
  active: boolean,
  overlays: { preview: boolean; info: boolean; message: boolean; picker: boolean },
) {
  return {
    feed: { approvals, foreground: active && !Object.values(overlays).some(Boolean) },
    info: { approvals, visible: overlays.info },
  };
}

export function roomProcessHistoryStep(
  runId: string | null,
  history: {
    hasMoreHistory: boolean;
    gaps: readonly { seamItemId: string; runId?: string | undefined }[];
  },
  attempts: number,
) {
  if (attempts >= (runId ? 8 : 1)) return "missing";
  const gap = history.gaps.find((g) => g.runId === runId) ?? history.gaps.find((g) => !g.runId);
  if (gap) return gap;
  return history.hasMoreHistory ? "earlier" : "missing";
}

type RoomTask = Pick<
  TaskboardTask,
  "id" | "title" | "status" | "currentThreadId" | "closedThreadId"
> & {
  /** Environment owning this taskboard entry; defaults to the room host board when omitted. */
  readonly environmentId?: EnvironmentId | undefined;
  /** Optional human-readable environment label shown when disambiguating cross-env cards. */
  readonly environmentLabel?: string | undefined;
};
type RoomThread = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "pullRequests" | "projectId"
>;
export type RoomLinkCard = {
  label: string;
  title: string;
  status: string;
  environmentLabel?: string | undefined;
  target:
    | { environmentId: EnvironmentId; taskId: number }
    | {
        environmentId: EnvironmentId;
        projectId: RoomThread["projectId"];
        host: string;
        repository: string;
        number: number;
      };
};

const taskLabels = {
  todo: msg("To do"),
  doing: msg("In progress"),
  parked: msg("Parked"),
  done: msg("Done"),
};
const prLabels = { open: msg("Open"), merged: msg("Merged"), closed: msg("Closed") };
const checkLabels = {
  passing: msg("Checks passing"),
  failing: msg("Checks failing"),
  pending: msg("Checks pending"),
};

function isRoomLinkSource(
  item: RoomTimelineItem,
): item is RoomTimelineBubbleItem & { sourceThreadId: ThreadId } {
  return (
    item.type === "member_bubble" &&
    !!item.sourceThreadId &&
    !item.isWorkflow &&
    (item.text.trim().length > 0 || item.artifactRefs.length > 0)
  );
}

export function roomLinkThreadIds(items: readonly RoomTimelineItem[]) {
  const ids = new Set<ThreadId>();
  for (const item of items) {
    if (isRoomLinkSource(item)) ids.add(item.sourceThreadId);
  }
  return [...ids];
}

export function createRoomLinkCardsSelector() {
  let previous = new Map<number, RoomLinkCard[]>();
  return (...args: Parameters<typeof roomLinkCards>) => {
    const next = roomLinkCards(...args);
    if (!Equal.equals(previous, next)) previous = next;
    return previous;
  };
}

export function roomLinkCards(
  host: EnvironmentId,
  items: readonly RoomTimelineItem[],
  seats: readonly ProjectRoomSeatView[],
  threads: readonly RoomThread[],
  tasks: readonly RoomTask[],
  resolve: (message: string) => string,
) {
  const environments = new Map<string, EnvironmentId | null>();
  function remember(id: string, env: EnvironmentId) {
    environments.set(id, environments.has(id) && environments.get(id) !== env ? null : env);
  }
  const bySeat = new Map(seats.map((seat) => [seat.seatId, seat]));
  const latest = new Map<string, Map<EnvironmentId, number>>();
  for (const item of items) {
    if (!isRoomLinkSource(item)) continue;
    const id = item.sourceThreadId;
    const seat = item.fromSeatId ? bySeat.get(item.fromSeatId) : undefined;
    const env =
      item.sourceEnvironmentId ?? (seat?.threadId === id ? seat.environmentId : undefined);
    if (!env) continue;
    remember(id, env);
    const messages = latest.get(id) ?? new Map<EnvironmentId, number>();
    messages.set(env, item.seq);
    latest.set(id, messages);
  }
  for (const seat of seats)
    if (latest.has(seat.threadId)) remember(seat.threadId, seat.environmentId);
  const cards = new Map<number, RoomLinkCard[]>();
  const matchingThreads: RoomThread[] = [];
  for (const thread of threads) {
    const messages = latest.get(thread.id);
    if (!messages) continue;
    remember(thread.id, thread.environmentId);
    if (messages.has(thread.environmentId)) matchingThreads.push(thread);
  }
  const taskEnvsById = new Map<number, Set<EnvironmentId>>();
  for (const task of tasks) {
    const ownerEnv = task.environmentId ?? host;
    const set = taskEnvsById.get(task.id) ?? new Set<EnvironmentId>();
    set.add(ownerEnv);
    taskEnvsById.set(task.id, set);
  }
  const seenTaskCards = new Set<string>();
  for (const task of tasks) {
    const id = (task.status === "done" ? task.closedThreadId : task.currentThreadId).trim();
    const ownerEnv = task.environmentId ?? host;
    const env =
      task.environmentId !== undefined && task.environmentId !== host
        ? latest.get(id)?.has(task.environmentId)
          ? task.environmentId
          : undefined
        : environments.get(id);
    if (!env) continue;
    const seq = latest.get(id)?.get(env);
    if (seq === undefined) continue;
    const cardKey = `${seq}:${ownerEnv}:${task.id}`;
    if (seenTaskCards.has(cardKey)) continue;
    seenTaskCards.add(cardKey);
    const hasCrossEnvSameId = (taskEnvsById.get(task.id)?.size ?? 0) > 1;
    const envLabel =
      task.environmentLabel ?? (ownerEnv !== host || hasCrossEnvSameId ? ownerEnv : undefined);
    const rows = cards.get(seq) ?? [];
    rows.push({
      label: resolve(msg("Linked task")),
      title: task.title,
      status: resolve(taskLabels[task.status]),
      ...(envLabel ? { environmentLabel: envLabel } : {}),
      target: { environmentId: ownerEnv, taskId: task.id },
    });
    cards.set(seq, rows);
  }
  for (const thread of matchingThreads) {
    const seq = latest.get(thread.id)?.get(thread.environmentId);
    if (seq === undefined) continue;
    const link = resolveThreadCurrentPullRequestLink(thread.pullRequests);
    if (!link?.snapshot) continue;
    const { state, title, checksState } = link.snapshot;
    const rows = cards.get(seq) ?? [];
    rows.push({
      label: resolve(msg("Current PR")),
      title: `#${link.number} ${title}`,
      status: [resolve(prLabels[state]), checksState && resolve(checkLabels[checksState])]
        .filter(Boolean)
        .join(" · "),
      target: {
        environmentId: thread.environmentId,
        projectId: thread.projectId,
        host: link.host,
        repository: link.repository,
        number: link.number,
      },
    });
    cards.set(seq, rows);
  }
  return cards;
}
