import { formatConjunctionList } from "@t3tools/client-runtime/list-format";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { graphemeBounds } from "@t3tools/shared/graphemes";
import { textDirection } from "@t3tools/shared/textDirection";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon, PauseIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { attentionRequestLabel } from "./SidebarAttentionRows";
import {
  sidebarRoomRowId,
  sidebarRoomSeats,
  sidebarSeatRowId,
  type SidebarRoom,
  type SidebarRoomSeat,
} from "./sidebarRooms.logic";
import { RelativeTimeLabel, WorkingDurationLabel } from "./SidebarTimeLabels";

const FACE_COUNT = 4;

type RoomProps = { readonly room: SidebarRoom };
type Gt = ReturnType<typeof useGT>;

const seatsIn = (room: SidebarRoom, kind: SidebarRoomSeat["state"]["kind"]) =>
  sidebarRoomSeats(room).filter((seat) => seat.state.kind === kind);

/** Who waits on the user in this room, or how many. Null when nobody does. */
export function roomWaitingLabel(gt: Gt, room: SidebarRoom): string | null {
  const waiting = seatsIn(room, "waiting");
  const [seat] = waiting;
  if (seat?.state.kind !== "waiting") return null;
  if (waiting.length > 1) {
    return gt`${plural(
      { count: waiting.length },
      {
        one: part`${{ count: waiting.length }} member needs you`,
        other: part`${{ count: waiting.length }} members need you`,
      },
    )}`;
  }
  const { name } = seat;
  switch (seat.state.request) {
    case "approval":
      return gt({
        context: "sidebar room, a member waits for the user",
      })`${{ name }} needs approval`;
    case "input":
      return gt({
        context: "sidebar room, a member waits for the user",
      })`${{ name }} needs an answer`;
    case "plan":
      return gt({
        context: "sidebar room, a member waits for the user",
      })`${{ name }} has a plan to confirm`;
    case "request":
      return gt({
        context: "sidebar room, a member waits for the user",
      })`${{ name }} has a guest request`;
    case "action":
    case null:
      return gt({ context: "sidebar room, a member waits for the user" })`${{ name }} needs you`;
  }
}

/** What else the room is up to and how many are in it, after who waits. */
function useRoomSummary(room: SidebarRoom): string {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const count = room.members.length + 1;
  const members = gt`${plural(
    { count },
    { one: part`${{ count }} member`, other: part`${{ count }} members` },
  )}`;
  return [
    roomActivity(gt, room, (names) => formatConjunctionList(names, locale, messages)),
    members,
  ]
    .filter((text) => text !== null)
    .join(" · ");
}

function roomActivity(
  gt: Gt,
  room: SidebarRoom,
  listNames: (names: readonly string[]) => string,
): string | null {
  const waiting = seatsIn(room, "waiting");
  if (waiting.length > 1) return listNames(waiting.map((seat) => seat.name));
  const running = seatsIn(room, "running");
  if (running.length > 0) {
    const [{ name }] = running as [SidebarRoomSeat];
    return running.length === 1
      ? gt({ context: "sidebar room, a member runs" })`${{ name }} is working`
      : gt`${plural(
          { count: running.length },
          {
            one: part`${{ count: running.length }} member working`,
            other: part`${{ count: running.length }} members working`,
          },
        )}`;
  }
  const failed = seatsIn(room, "failed");
  if (failed.length > 0) {
    const names = listNames(failed.map((seat) => seat.name));
    return gt({ context: "sidebar room, members whose run failed" })`Failed: ${{ names }}`;
  }
  const finished = seatsIn(room, "finished");
  if (finished.length > 0) {
    const names = listNames(finished.map((seat) => seat.name));
    return gt({ context: "sidebar room, members with a new result" })`Done: ${{ names }}`;
  }
  return waiting.length > 0 ? null : gt({ context: "sidebar room, nobody runs" })`All idle`;
}

/** The room's face: the first letters of its members, the lead first. */
export function SidebarRoomAvatar({ room }: RoomProps) {
  const seats = sidebarRoomSeats(room).slice(0, FACE_COUNT);
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-9 shrink-0 content-center gap-0.5 rounded-xl bg-sidebar-row-active p-0.75 text-3xs leading-none font-semibold text-sidebar-foreground",
        seats.length > 1 && "grid-cols-2",
      )}
    >
      {seats.map((seat) => (
        <span
          key={seat.key}
          className="flex aspect-square min-w-0 items-center justify-center overflow-hidden rounded border border-sidebar-border bg-card"
        >
          {seat.name === "" ? null : seat.name.slice(0, graphemeBounds(seat.name, 0).end)}
        </span>
      ))}
    </span>
  );
}

/** The line under the name. Who waits comes first, so a narrow sidebar never cuts it for the rest. */
export function SidebarRoomSummary({ room }: RoomProps) {
  const gt = useGT();
  const summary = useRoomSummary(room);
  const waiting = roomWaitingLabel(gt, room);
  return (
    <span
      dir={textDirection(waiting ?? summary)}
      className="truncate text-start text-xs text-sidebar-muted-foreground"
    >
      {waiting === null ? null : (
        <>
          <span className="font-medium text-warning-foreground">{waiting}</span>
          {" · "}
        </>
      )}
      {summary}
    </span>
  );
}

export function SidebarRoomPausedIcon({ room }: RoomProps) {
  const gt = useGT();
  return room.paused ? (
    <PauseIcon
      role="img"
      aria-label={gt`Room paused`}
      className="size-3 shrink-0 text-warning-foreground"
    />
  ) : null;
}

/** Where the row ends: messages not read yet, else its age, which leaves its room to who waits. */
export function SidebarRoomTime({ room }: RoomProps) {
  const gt = useGT();
  if (room.unreadCount > 0) {
    return (
      <span className="text-xs text-primary">
        {gt`${{ count: room.unreadCount > 99 ? "99+" : room.unreadCount }} unread`}
      </span>
    );
  }
  if (room.standing === "waiting") return null;
  return (
    <span className="text-xs">
      <RelativeTimeLabel
        timestamp={room.activityMs === null ? null : new Date(room.activityMs).toISOString()}
      />
    </span>
  );
}

/** Opens and closes the members, without opening the room. */
export function SidebarRoomToggle(
  props: RoomProps & {
    readonly expanded: boolean;
    readonly onToggle: (roomKey: string) => void;
  },
) {
  const gt = useGT();
  return (
    <button
      type="button"
      data-sidebar-expander
      aria-expanded={props.expanded}
      aria-label={gt`Members of ${{ room: props.room.title }}`}
      onClick={(event) => {
        event.stopPropagation();
        props.onToggle(props.room.key);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      className="-mr-1.5 -ml-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <ChevronRightIcon
        aria-hidden
        className={cn("size-3.5 shrink-0", props.expanded && "rotate-90")}
      />
    </button>
  );
}

export function SidebarSeatState({ seat }: { readonly seat: SidebarRoomSeat }) {
  const gt = useGT();
  const { state } = seat;
  switch (state.kind) {
    case "waiting":
      return (
        <span className="text-xs font-medium text-warning-foreground">
          {attentionRequestLabel(gt, state.request)}
        </span>
      );
    case "running":
      return (
        <span className="inline-flex gap-1 text-xs">
          {gt({ context: "sidebar room member" })`Working`}
          {state.startedMs === null ? null : (
            <WorkingDurationLabel environmentId={seat.environmentId} startedMs={state.startedMs} />
          )}
        </span>
      );
    case "failed":
      return (
        <span className="text-xs font-medium text-destructive-foreground">
          {gt({ context: "thread status" })`Failed`}
        </span>
      );
    case "finished":
    case "idle":
      return <span className="text-xs">{gt({ context: "sidebar room member" })`Idle`}</span>;
  }
}

export function SidebarSeatContext(props: { readonly percent: number }) {
  const gt = useGT();
  const label = gt`Context ${{ percent: props.percent }}% full`;
  return (
    <SharedTooltipTrigger
      side="right"
      render={
        <span
          role="img"
          aria-label={label}
          className="shrink-0 text-xs text-warning-foreground tabular-nums"
        />
      }
      label={label}
    >
      {props.percent}%
    </SharedTooltipTrigger>
  );
}

const ROW_CLASS_NAME =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/**
 * A room or a member whose thread this client does not hold: it opens and nothing more. A member
 * on a machine this client is not connected to opens the room's chat.
 */
export function SidebarRoomLinkRow(
  props: RoomProps & {
    readonly isActive: boolean;
    readonly opens: ScopedThreadRef;
    readonly onOpen: (threadRef: ScopedThreadRef) => void;
  } & (
      | { readonly seat: SidebarRoomSeat }
      | {
          readonly seat: null;
          readonly expanded: boolean;
          readonly onToggle: (roomKey: string) => void;
        }
    ),
) {
  const gt = useGT();
  const summary = useRoomSummary(props.room);
  const { isActive, onOpen, opens, room, seat } = props;
  const waiting = roomWaitingLabel(gt, room);
  const name = seat ? seat.name : room.title;
  return (
    <li className="list-none">
      <div
        role="button"
        tabIndex={0}
        aria-label={seat ? undefined : [room.title, waiting, summary].filter(Boolean).join(", ")}
        aria-current={isActive ? "page" : undefined}
        data-sidebar-row={seat ? sidebarSeatRowId(room.key, seat.key) : sidebarRoomRowId(room.key)}
        data-sidebar-parent={seat ? sidebarRoomRowId(room.key) : undefined}
        data-testid={seat ? "sidebar-row-seat" : "sidebar-row-room"}
        onClick={() => onOpen(opens)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onOpen(opens);
        }}
        className={cn(
          ROW_CLASS_NAME,
          seat ? "h-9 ps-14" : "h-12",
          isActive && "sidebar-row-indicator relative bg-sidebar-row-active",
        )}
      >
        {seat ? null : <SidebarRoomAvatar room={room} />}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              dir={textDirection(name)}
              className={cn("min-w-0 flex-1 truncate text-start text-sm", !seat && "font-semibold")}
            >
              {name}
            </span>
            {seat ? null : <SidebarRoomPausedIcon room={room} />}
          </span>
          {seat ? null : <SidebarRoomSummary room={room} />}
        </span>
        {seat && seat.contextPercent !== null ? (
          <SidebarSeatContext percent={seat.contextPercent} />
        ) : null}
        <span className="shrink-0 text-secondary-label">
          {seat ? <SidebarSeatState seat={seat} /> : <SidebarRoomTime room={room} />}
        </span>
        {props.seat === null ? (
          <SidebarRoomToggle room={room} expanded={props.expanded} onToggle={props.onToggle} />
        ) : null}
      </div>
    </li>
  );
}
