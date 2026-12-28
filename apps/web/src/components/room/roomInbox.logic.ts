import type { ProjectRoomSeatView } from "@t3tools/contracts/room";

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
