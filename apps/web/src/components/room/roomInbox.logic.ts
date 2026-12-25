import type { ProjectRoomSeatView } from "@t3tools/contracts/room";

export {
  buildLeadSummaryFilter,
  countOwnerUnreadSummaries,
  isImageArtifactRef,
  isLeadRoomSeat,
  messageTimestampIso,
  orderRoomSeatsWithLeadFirst,
  projectGroupChatFeed,
  projectSidebarRoomGrouping,
  promptContainsRoomMention,
  resolveRoomDirectSendTarget,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type DirectSendTarget,
  type GroupChatFeedItem,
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

/** Seats with a run in progress, the lead first. */
export function selectRunningSeats(seats: ReadonlyArray<ProjectRoomSeatView>) {
  return seats
    .filter((seat) => seat.state === "working" || seat.state === "cooking")
    .toSorted((a, b) => Number(b.role === "lead") - Number(a.role === "lead"));
}
