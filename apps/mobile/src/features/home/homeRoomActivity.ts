import {
  projectRoomCards,
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
} from "@t3tools/client-runtime/room-inbox";
import { msg, part, plural } from "gt-react-native";
import type { MessageResolver } from "../../i18n/messages";
import { subagentCountLabel, waitingLabel } from "../rooms/roomActivity";

export interface HomeSeat extends RoomCardSeat {
  readonly activeSubagentCount?: number;
  readonly waitingOnChildren?: boolean;
}

// The shared projection sorts members by tone. Join the parallel summary arrays before sorting.
export function projectHomeRoomCards(input: Parameters<typeof projectRoomCards>[0]) {
  type Activity = Pick<HomeSeat, "activeSubagentCount" | "waitingOnChildren">;
  const byRoom = new Map<string, Map<string, Activity>>();
  for (const [host, rooms] of input.roomsByEnvironment) {
    for (const room of rooms) {
      if (room.room.archivedAt || !room.seatSummaries?.length) continue;
      const activity = new Map<string, Activity>();
      byRoom.set(`${host}:${room.room.id}`, activity);
      room.seatSummaries.forEach((summary, index) => {
        const ref = room.seatThreadRefs?.[index];
        const threadId = ref?.threadId ?? room.seatThreadIds[index];
        if (threadId)
          activity.set(`${ref?.environmentId ?? host}:${threadId}`, {
            activeSubagentCount: summary.activeSubagentCount,
            waitingOnChildren: summary.waitingOnChildren,
          });
      });
    }
  }
  return projectRoomCards(input).map((card) => {
    const activity = byRoom.get(card.key);
    if (!activity) return card;
    const enrich = (seat: RoomCardSeat): HomeSeat => ({ ...seat, ...activity.get(seat.key) });
    return { ...card, lead: enrich(card.lead), members: card.members.map(enrich) };
  });
}

export function seatChildren(seat: HomeSeat) {
  return seat.activeSubagentCount ?? seat.thread?.runningSubagentCount ?? 0;
}

export function sameActivity(a: HomeSeat, b: HomeSeat) {
  return a.waitingOnChildren === b.waitingOnChildren && seatChildren(a) === seatChildren(b);
}

export function roomOverview(card: RoomCard, m: MessageResolver) {
  const seats: readonly HomeSeat[] = roomCardSeats(card);
  const count = seats.length;
  const running = seats.filter(
    (s) => s.tone === "working" || seatChildren(s) || s.waitingOnChildren,
  ).length;
  const children = seats.reduce((sum, s) => sum + seatChildren(s), 0);
  return [
    m(msg`${plural({ count }, { one: part`${{ count }} seat`, other: part`${{ count }} seats` })}`),
    card.toneCounts.attention
      ? m(
          seats.some(
            (s) => s.thread?.hasPendingApprovals || s.thread?.pendingSubagentRequest === "approval",
          )
            ? msg("Awaiting approval")
            : msg("Waiting for you"),
        )
      : null,
    running ? m(msg`${{ count: running }} running`) : null,
    children ? m(subagentCountLabel(children)) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function memberStatus(seat: HomeSeat, offline: boolean) {
  const { thread } = seat;
  if (offline) return msg("Offline");
  if (thread?.hasPendingApprovals || thread?.pendingSubagentRequest === "approval")
    return msg("Awaiting approval");
  if (seat.tone === "attention") return msg("Waiting for you");
  if (seat.waitingOnChildren ?? thread?.blockedOnThreadWait)
    return waitingLabel(seatChildren(seat));
  if (thread?.latestRun?.status === "queued") return msg("Queued");
  if (seat.tone === "working" || seatChildren(seat))
    return msg({ context: "room seat status" })`Running`;
  if (seat.tone === "failed") return msg({ context: "thread status" })`Failed`;
  return msg("Idle");
}
