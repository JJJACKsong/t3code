import type { ProjectRoomPostMessageResult, ProjectRoomSeatView } from "@t3tools/contracts/room";

export {
  countOwnerUnreadSummaries,
  isImageArtifactRef,
  promptContainsRoomMention,
  resolveRoomDirectSendTarget,
  selectRunningSeats,
  selectRoomWork,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type DirectSendTarget,
  type RoomTimelineBubbleItem,
  type RoomTimelineItem,
  type RoomTimelineSystemItem,
} from "@t3tools/client-runtime/room-inbox";

/** Seats that need a look because their run broke. */
export function selectFailedSeats(seats: ReadonlyArray<ProjectRoomSeatView>) {
  return seats.filter((seat) => seat.state === "error");
}

/** Seats whose run the user stopped, which is not a fault. */
export function selectStoppedSeats(seats: ReadonlyArray<ProjectRoomSeatView>) {
  return seats.filter((seat) => seat.state === "paused");
}

/** Extracts deduplicated handles whose remote delivery was not confirmed by the server. */
export function extractUnconfirmedHandles(
  result: Pick<ProjectRoomPostMessageResult, "unconfirmedHandles"> | null | undefined,
): ReadonlyArray<string> {
  const handles = result?.unconfirmedHandles;
  if (!handles || handles.length === 0) return [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of handles) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}
