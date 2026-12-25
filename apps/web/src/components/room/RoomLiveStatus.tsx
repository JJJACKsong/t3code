import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ProjectRoomSeatView, RoomSeatId } from "@t3tools/contracts/room";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, Var } from "gt-react";

import { cn } from "~/lib/utils";
import { useQuietThreadShellSelector } from "../../state/entities";
import { AgentElapsed } from "../chat/AgentElapsed";
import { isLeadRoomSeat } from "./roomInbox.logic";
import { RoomLeadBadge } from "./RoomLeadBadge";

/** Who is working right now and for how long. Callers leave it out when nobody is. */
export function RoomLiveStatus(props: {
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly leadSeatId?: RoomSeatId | undefined;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  return (
    <div data-testid="room-live-status" className="flex flex-wrap gap-x-3 gap-y-1">
      {props.seats.map((seat) => (
        <RunningSeat
          key={seat.seatId}
          seat={seat}
          isLead={isLeadRoomSeat(seat, props.leadSeatId)}
          onOpenThread={props.onOpenThread}
        />
      ))}
    </div>
  );
}

function RunningSeat(props: {
  readonly seat: ProjectRoomSeatView;
  readonly isLead: boolean;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  const { seat, isLead } = props;
  const threadRef = scopeThreadRef(seat.environmentId, seat.threadId);
  const startedAt = useQuietThreadShellSelector(threadRef, (shell) =>
    shell?.latestRun && shell.latestRun.completedAt === null ? shell.latestRun.startedAt : null,
  );
  return (
    <button
      type="button"
      onClick={() => props.onOpenThread(threadRef)}
      className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
      <span
        className={cn("truncate", isLead && "font-medium text-primary dark:text-info-foreground")}
      >
        <T context="a room member whose agent is working">
          @<Var>{seat.name || seat.handle}</Var> is running
        </T>
      </span>
      {isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
      <AgentElapsed agent={{ status: "running", startedAt, completedAt: null }} compact />
    </button>
  );
}
