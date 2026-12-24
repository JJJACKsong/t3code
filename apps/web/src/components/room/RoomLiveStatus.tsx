import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ProjectRoomSeatView } from "@t3tools/contracts/room";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, Var } from "gt-react";

import { useQuietThreadShellSelector } from "../../state/entities";
import { AgentElapsed } from "../chat/AgentElapsed";

/** Who is working right now and for how long. Callers leave it out when nobody is. */
export function RoomLiveStatus(props: {
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  return (
    <div data-testid="room-live-status" className="flex flex-wrap gap-x-3 gap-y-1">
      {props.seats.map((seat) => (
        <RunningSeat key={seat.seatId} seat={seat} onOpenThread={props.onOpenThread} />
      ))}
    </div>
  );
}

function RunningSeat(props: {
  readonly seat: ProjectRoomSeatView;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  const { seat } = props;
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
      <span className="truncate">
        <T context="a room member whose agent is working">
          @<Var>{seat.name || seat.handle}</Var> is running
        </T>
      </span>
      <AgentElapsed agent={{ status: "running", startedAt, completedAt: null }} compact />
    </button>
  );
}
