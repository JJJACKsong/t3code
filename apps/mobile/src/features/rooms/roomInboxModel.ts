import {
  countOwnerUnreadSummaries,
  dedupeRoomEntriesBySourceRunId,
  formatWatermarkBadge,
  projectRoomTimeline,
  projectSidebarRoomGrouping,
  resolveRoomDirectSendTarget,
  selectAttentionSeats,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type DirectSendTarget,
  type RoomTimelineBubbleItem,
  type RoomTimelineItem,
  type RoomTimelineSystemItem,
  type SidebarRoomGroupingProjection,
} from "@t3tools/client-runtime/room-inbox";
import type { ProjectRoomSnapshot, ProjectRoomSummary } from "@t3tools/contracts/room";

export {
  countOwnerUnreadSummaries,
  dedupeRoomEntriesBySourceRunId,
  formatWatermarkBadge,
  projectRoomTimeline,
  projectSidebarRoomGrouping,
  resolveRoomDirectSendTarget,
  selectAttentionSeats,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type DirectSendTarget,
  type RoomTimelineBubbleItem,
  type RoomTimelineItem,
  type RoomTimelineSystemItem,
  type SidebarRoomGroupingProjection,
};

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
    const leadHandles = input.detail.seats
      .filter((seat) => seat.role === "lead" || seat.seatId === input.detail!.room.leadSeatId)
      .map((seat) => seat.handle);
    const summaryFilter = {
      excludeLeadSeatId: input.detail.room.leadSeatId,
      excludeLeadHandles: leadHandles.length > 0 ? leadHandles : ["lead"],
    };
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

export function formatMobileRecipientBadge(target: DirectSendTarget): string {
  const handle = `@${target.name || target.handle}`;
  if (target.isRemote && target.environmentLabel) {
    return `${handle} · ${target.environmentLabel}`;
  }
  return handle;
}
