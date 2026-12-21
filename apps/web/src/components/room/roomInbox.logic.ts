import type {
  ProjectRoomEntry,
  ProjectRoomSeatView,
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
  return [...seats].toSorted((a, b) => {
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

export function selectTurnSummaryCards(
  entries: ReadonlyArray<ProjectRoomEntry>,
  limit = 12,
): ProjectRoomEntry[] {
  return entries
    .filter((entry) => entry.kind === "turn_summary")
    .toSorted((a, b) => b.seq - a.seq)
    .slice(0, limit);
}

export function countOwnerUnreadSummaries(
  entries: ReadonlyArray<ProjectRoomEntry>,
  ownerLastReadSeq: number,
): number {
  let count = 0;
  for (const entry of entries) {
    if (entry.kind === "turn_summary" && entry.seq > ownerLastReadSeq) {
      count += 1;
    }
  }
  return count;
}

export interface DirectSendTarget {
  readonly seatId: RoomSeatId;
  readonly threadId: ThreadId;
  readonly handle: string;
  readonly name: string;
  readonly isLead: boolean;
  readonly isRedirected: boolean;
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
    threadId: chosen.threadId,
    handle: chosen.handle,
    name: chosen.name,
    isLead: chosen.role === "lead",
    isRedirected: chosen.threadId !== input.activeThreadId,
  };
}
