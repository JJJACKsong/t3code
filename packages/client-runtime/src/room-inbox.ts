import type {
  EnvironmentId,
  ProjectRoomContextWatermark,
  ProjectRoomEntry,
  ProjectRoomSeatView,
  RoomEnvironmentStatus,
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
 * Deduplicates room entries sharing the same `(sourceThreadId, sourceRunId)` so an explicit
 * `agent_post` / `lead_feed` wins over a duplicate auto-projected `turn_summary`.
 */
export function dedupeRoomEntriesBySourceRunId(
  entries: ReadonlyArray<ProjectRoomEntry>,
): ProjectRoomEntry[] {
  const explicitByKey = new Set<string>();
  for (const entry of entries) {
    if (entry.sourceRunId !== null && (entry.kind === "agent_post" || entry.kind === "lead_feed")) {
      explicitByKey.add(`${entry.sourceThreadId ?? ""}:${entry.sourceRunId}`);
    }
  }
  return entries.filter((entry) => {
    if (entry.kind !== "turn_summary" || entry.sourceRunId === null) {
      return true;
    }
    return !explicitByKey.has(`${entry.sourceThreadId ?? ""}:${entry.sourceRunId}`);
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
  if (!watermark || watermark.ratio === null || !Number.isFinite(watermark.ratio)) {
    return null;
  }
  const percent = Math.max(0, Math.round(watermark.ratio * 100));
  return `${percent}% · G${watermark.contextGeneration}`;
}

export interface DirectSendTarget {
  readonly seatId: RoomSeatId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly handle: string;
  readonly name: string;
  readonly isLead: boolean;
  readonly letCook: boolean;
  readonly isRedirected: boolean;
  readonly isRemote: boolean;
  readonly environmentLabel?: string | undefined;
  readonly environmentStatus?: RoomEnvironmentStatus | undefined;
}

/**
 * Resolves the target seat thread for a composer send inside a room.
 * Defaults to the active thread so ordinary sends never jump; selecting another seat
 * redirects directly to that seat's native thread without waking the lead.
 */
export function resolveRoomDirectSendTarget(input: {
  readonly activeThreadId: ThreadId;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly selectedSeatId: RoomSeatId | null;
}): DirectSendTarget | null {
  if (input.seats.length === 0) return null;
  const activeSeat = input.seats.find((seat) => seat.threadId === input.activeThreadId);
  const selectedSeat =
    input.selectedSeatId === null
      ? undefined
      : input.seats.find((seat) => seat.seatId === input.selectedSeatId);
  const chosen = selectedSeat ?? activeSeat ?? input.seats.find((seat) => seat.role === "lead");
  if (!chosen) return null;
  return {
    seatId: chosen.seatId,
    environmentId: chosen.environmentId,
    threadId: chosen.threadId,
    handle: chosen.handle,
    name: chosen.name,
    isLead: chosen.role === "lead",
    letCook: chosen.letCook,
    isRedirected: chosen.threadId !== input.activeThreadId,
    isRemote: chosen.isRemote === true,
    ...(chosen.environmentLabel === undefined ? {} : { environmentLabel: chosen.environmentLabel }),
    ...(chosen.environmentStatus === undefined
      ? {}
      : { environmentStatus: chosen.environmentStatus }),
  };
}
