import type {
  EnvironmentId,
  ProjectRoomArtifactRef,
  ProjectRoomContextWatermark,
  ProjectRoomEntry,
  ProjectRoomSeatSummary,
  ProjectRoomSeatView,
  ProjectRoomSummary,
  RoomEnvironmentStatus,
  RoomId,
  RoomSeatId,
  RoomSeatState,
  ThreadId,
} from "@t3tools/contracts";

const SEAT_STATE_PRIORITY: Readonly<Record<RoomSeatState, number>> = {
  waiting_owner: 0,
  error: 1,
  paused: 2,
  cooking: 3,
  working: 4,
  idle: 5,
};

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

export function selectAttentionSeats(
  seats: ReadonlyArray<ProjectRoomSeatView>,
): ProjectRoomSeatView[] {
  return seats.filter((seat) => seat.state === "error" || seat.state === "paused");
}

/** Selects the newest room entries shown in compact inbox streams (summaries + watermark alerts). */
export function selectTurnSummaryCards(
  entries: ReadonlyArray<ProjectRoomEntry>,
  limit = 12,
): ProjectRoomEntry[] {
  return dedupeRoomEntriesBySourceRunId(entries)
    .filter((entry) => entry.kind === "turn_summary" || entry.kind === "watermark")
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
): number {
  let count = 0;
  for (const entry of entries) {
    if (
      (entry.kind === "turn_summary" || entry.kind === "watermark") &&
      entry.seq > ownerLastReadSeq
    ) {
      count += 1;
    }
  }
  return count;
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

export const ROOM_TIMELINE_COLLAPSE_MAX_CHARS = 240;
export const ROOM_TIMELINE_COLLAPSE_MAX_LINES = 5;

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
