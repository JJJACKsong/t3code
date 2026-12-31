import { selectRoomLiveActivity } from "@t3tools/client-runtime/room-inbox";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  ProjectRoomSeatView,
  ProjectRoomSeatSubagentView,
  ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { msg, part, plural } from "gt-react-native";

export function subagentCountLabel(count: number) {
  return msg({
    context: "room subagent count",
  })`${plural({ count }, { one: part`${{ count }} subagent`, other: part`${{ count }} subagents` })}`;
}

export function waitingLabel(count: number) {
  return count
    ? msg`${plural({ count }, { one: part`Waiting for ${{ count }} subagent`, other: part`Waiting for ${{ count }} subagents` })}`
    : msg("Waiting for subagents");
}

export function seatStatus(
  seat: ProjectRoomSeatView,
  hasAttachments = false,
  requestKind?: "approval" | "user_input",
) {
  if (seat.environmentStatus === "offline")
    return hasAttachments ? msg("Unavailable") : msg("Offline");
  if (seat.environmentStatus === "connecting") return msg("Connecting");
  if (seat.state === "paused") return msg("Paused");
  if (seat.state === "error") return msg("Error");
  const child = seat.activeSubagents?.find((item) => item.waitingForOwner);
  if (
    requestKind === "approval" ||
    seat.activeSubagents?.some((item) => item.waitingForOwner && item.requestKind === "approval")
  )
    return msg("Awaiting approval");
  if (requestKind || child || seat.state === "waiting_owner" || seat.pendingRequestCount)
    return msg("Waiting for you");
  if (seat.waitingOnChildren)
    return waitingLabel(seat.activeSubagentCount ?? seat.activeSubagents?.length ?? 0);
  // The current seat snapshot exposes queued runs only through the server's step label.
  if (seat.activeStepSummary === "排队中" || seat.activeStepSummary === "Queued")
    return msg("Queued");
  if (seat.state === "working" || seat.state === "cooking" || seat.activeSubagentCount)
    return msg({ context: "room seat status" })`Running`;
  return msg("Idle");
}

export function roomActivity(detail: Pick<ProjectRoomSnapshot, "seats" | "pendingRequests">) {
  const activity = selectRoomLiveActivity(detail.seats);
  const requests = new Map(detail.pendingRequests.map((r) => [r.seatId, r.kind]));
  const attention = detail.seats.filter(
    (seat) =>
      requests.has(seat.seatId) ||
      seat.pendingRequestCount ||
      activity.waitingForOwner.includes(seat) ||
      seat.activeSubagents?.some((child) => child.waitingForOwner),
  );
  return {
    ...activity,
    requests,
    attention,
    seats: [...new Set([...attention, ...activity.active])],
  };
}

export function childTarget(
  seat: ProjectRoomSeatView,
  child: ProjectRoomSeatSubagentView,
): ScopedThreadRef {
  return child.threadId ? { environmentId: child.environmentId, threadId: child.threadId } : seat;
}

export function hasSeatReply(seat: ProjectRoomSeatView, entries: ProjectRoomSnapshot["entries"]) {
  return (
    !!seat.activeRunId &&
    entries.some(
      (entry) =>
        (entry.kind === "turn_summary" ||
          entry.kind === "agent_post" ||
          entry.kind === "lead_feed") &&
        entry.fromHandle.toLowerCase() !== "owner" &&
        entry.sourceRunId === seat.activeRunId &&
        entry.sourceThreadId === seat.threadId &&
        (!entry.sourceEnvironmentId || entry.sourceEnvironmentId === seat.environmentId) &&
        (entry.fromSeatId
          ? entry.fromSeatId === seat.seatId
          : entry.fromHandle.toLowerCase() === seat.handle.toLowerCase()),
    )
  );
}
