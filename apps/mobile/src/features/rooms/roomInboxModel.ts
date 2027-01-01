import {
  buildLeadSummaryFilter,
  countOwnerUnreadSummaries,
  dedupeRoomEntriesBySourceRunId,
  formatWatermarkBadge,
  projectRoomTimeline,
  projectSidebarRoomGrouping,
  selectAttentionSeats,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type RoomTimelineBubbleItem,
  type RoomTimelineItem,
  type RoomTimelineSystemItem,
  type SidebarRoomGroupingProjection,
} from "@t3tools/client-runtime/room-inbox";
import type {
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ProjectRoomSummary,
} from "@t3tools/contracts/room";

export {
  buildLeadSummaryFilter,
  countOwnerUnreadSummaries,
  dedupeRoomEntriesBySourceRunId,
  formatWatermarkBadge,
  projectRoomTimeline,
  projectSidebarRoomGrouping,
  selectAttentionSeats,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type RoomTimelineBubbleItem,
  type RoomTimelineItem,
  type RoomTimelineSystemItem,
  type SidebarRoomGroupingProjection,
};

/** Who waits for the owner first, then who is at work. */
export function sortSeatsForOwner(
  seats: ReadonlyArray<ProjectRoomSeatView>,
): ReadonlyArray<ProjectRoomSeatView> {
  const rank = (seat: ProjectRoomSeatView) =>
    seat.pendingRequestCount || seat.state === "waiting_owner"
      ? 0
      : seat.state === "working" ||
          seat.state === "cooking" ||
          seat.waitingOnChildren ||
          seat.activeSubagentCount
        ? 1
        : 2;
  return sortRoomSeatsByPriority(seats).sort((a, b) => rank(a) - rank(b));
}

export interface MobileRoomPillModel {
  readonly visible: boolean;
  readonly isArchived: boolean;
  readonly seatCount: number;
  readonly unreadCount: number;
  readonly pendingCount: number;
  readonly hasAttention: boolean;
}

export function buildMobileRoomPillModel(input: {
  readonly detail: ProjectRoomSnapshot | null | undefined;
  readonly archivedRoom: ProjectRoomSummary | null | undefined;
}): MobileRoomPillModel {
  if (input.detail != null) {
    const pendingCount = input.detail.pendingRequests.length;
    const attentionCount = selectAttentionSeats(input.detail.seats).length;
    const summaryFilter = buildLeadSummaryFilter(input.detail);
    const unreadCount = countOwnerUnreadSummaries(
      selectTurnSummaryCards(input.detail.entries, 50, summaryFilter),
      input.detail.room.ownerLastReadSeq,
      summaryFilter,
    );
    return {
      visible: true,
      isArchived: input.detail.room.archivedAt !== null,
      seatCount: input.detail.seats.length,
      unreadCount,
      pendingCount,
      hasAttention: pendingCount > 0 || attentionCount > 0,
    };
  }
  if (input.archivedRoom != null) {
    return {
      visible: true,
      isArchived: true,
      seatCount: input.archivedRoom.seatCount,
      unreadCount: 0,
      pendingCount: 0,
      hasAttention: false,
    };
  }
  return {
    visible: false,
    isArchived: false,
    seatCount: 0,
    unreadCount: 0,
    pendingCount: 0,
    hasAttention: false,
  };
}
