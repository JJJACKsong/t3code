import type { ProjectRoomSeatView } from "@t3tools/contracts/room";

export {
  countOwnerUnreadSummaries,
  isImageArtifactRef,
  projectSidebarRoomGrouping,
  promptContainsRoomMention,
  resolveRoomDirectSendTarget,
  selectRunningSeats,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type DirectSendTarget,
  type RoomTimelineBubbleItem,
  type RoomTimelineItem,
  type RoomTimelineSystemItem,
  type SidebarRoomGroupingProjection,
} from "@t3tools/client-runtime/room-inbox";

/** Seats that need a look because their run broke. */
export function selectFailedSeats(seats: ReadonlyArray<ProjectRoomSeatView>) {
  return seats.filter((seat) => seat.state === "error");
}

/** Seats whose run the user stopped, which is not a fault. */
export function selectStoppedSeats(seats: ReadonlyArray<ProjectRoomSeatView>) {
  return seats.filter((seat) => seat.state === "paused");
}
