import type {
  ProjectRoomPostMessageResult,
  ProjectRoomSeatSubagentView,
  ProjectRoomSeatView,
} from "@t3tools/contracts/room";

export {
  buildLeadSummaryFilter,
  countOwnerUnreadSummaries,
  dedupeRoomEntriesBySourceRunId,
  isImageArtifactRef,
  isRoomMilestone,
  isLeadRoomSeat,
  messageTimestampIso,
  orderRoomSeatsWithLeadFirst,
  projectGroupChatFeed,
  projectSidebarRoomGrouping,
  promptContainsRoomMention,
  resolveRoomDirectSendTarget,
  selectRoomLiveActivity,
  selectRoomStreamingReply,
  selectRoomWork,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
  type DirectSendTarget,
  type GroupChatFeedItem,
  type RoomTimelineBubbleItem,
  type RoomTimelineItem,
  type RoomTimelineSystemItem,
} from "@t3tools/client-runtime/room-inbox";

export interface OrderedSubagentNode {
  readonly subagent: ProjectRoomSeatSubagentView;
  readonly depth: number;
}

/** Orders active subagents into a cycle-safe parent/child depth list (capped at depth 3). */
export function orderSubagentsTree(
  subagents: ReadonlyArray<ProjectRoomSeatSubagentView> | undefined,
): ReadonlyArray<OrderedSubagentNode> {
  if (!subagents || subagents.length === 0) return [];
  const byId = new Map<string, ProjectRoomSeatSubagentView>();
  const childrenByParent = new Map<string, ProjectRoomSeatSubagentView[]>();
  for (const child of subagents) {
    byId.set(child.id, child);
  }
  const roots: ProjectRoomSeatSubagentView[] = [];
  for (const child of subagents) {
    if (child.parentId && child.parentId !== child.id && byId.has(child.parentId)) {
      const list = childrenByParent.get(child.parentId) ?? [];
      list.push(child);
      childrenByParent.set(child.parentId, list);
    } else {
      roots.push(child);
    }
  }
  const ordered: OrderedSubagentNode[] = [];
  const visited = new Set<string>();
  const visit = (node: ProjectRoomSeatSubagentView, depth: number) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push({ subagent: node, depth: Math.min(depth, 3) });
    for (const child of childrenByParent.get(node.id) ?? []) {
      visit(child, depth + 1);
    }
  };
  for (const root of roots) visit(root, 0);
  // Cycle fallback: never drop nodes that formed a parent cycle.
  for (const node of subagents) visit(node, 0);
  return ordered;
}

/** True when a seat is actively running or waiting on active child subagents. */
export function isRoomSeatActive(
  seat: Pick<ProjectRoomSeatView, "state" | "waitingOnChildren" | "activeSubagentCount">,
): boolean {
  return (
    seat.state === "working" ||
    seat.state === "cooking" ||
    seat.waitingOnChildren === true ||
    (seat.activeSubagentCount ?? 0) > 0
  );
}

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
