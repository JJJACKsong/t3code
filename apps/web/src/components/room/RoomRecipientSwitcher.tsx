import {
  type EnvironmentId,
  type ProjectRoomSeatView,
  type RoomId,
  type RoomSeatId,
  type RoomSeatState,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { AtSignIcon } from "lucide-react";

import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ComposerControl } from "../chat/ComposerControl";
import { resolveRoomDirectSendTarget } from "./roomInbox.logic";

export function useActiveRoomContext(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): {
  readonly roomId: RoomId | null;
  readonly paused: boolean;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
} {
  const sub = useEnvironmentQuery(
    threadId !== null
      ? roomsEnvironment.subscribe({
          environmentId,
          input: { threadId },
        })
      : null,
  );
  return {
    roomId: sub.data?.detail?.room.id ?? null,
    paused: sub.data?.detail?.room.pausedAt != null,
    seats: sub.data?.detail?.seats ?? [],
  };
}

export function formatRoomSeatRoutingStatus(
  seat: {
    readonly state: RoomSeatState;
    readonly workspaceMode: ProjectRoomSeatView["workspaceMode"];
    readonly letCook?: boolean | undefined;
    readonly environmentStatus?: ProjectRoomSeatView["environmentStatus"] | undefined;
  },
  roomPaused: boolean,
  gt: ReturnType<typeof useGT>,
): string {
  const parts: string[] = [];
  if (seat.environmentStatus === "offline") {
    parts.push(gt({ context: "room seat status offline" })`offline`);
  } else if (roomPaused) {
    parts.push(gt({ context: "room status paused" })`paused`);
  } else if (seat.state === "working" || seat.state === "cooking") {
    parts.push(
      seat.letCook
        ? gt({ context: "room seat busy will queue" })`working · will queue`
        : gt({ context: "room seat busy" })`working`,
    );
  } else if (seat.state === "waiting_owner") {
    parts.push(gt({ context: "room seat waiting owner" })`waiting`);
  } else if (seat.state === "error") {
    parts.push(gt({ context: "room seat error" })`error`);
  } else if (seat.state === "paused") {
    parts.push(gt({ context: "room seat stopped" })`stopped`);
  } else {
    parts.push(gt({ context: "room seat idle" })`idle`);
  }
  if (seat.workspaceMode === "read_only") {
    parts.push(gt({ context: "room seat read-only badge" })`read-only`);
  }
  return parts.join(" · ");
}

/**
 * Lightweight recipient switcher next to the composer send controls inside a project room.
 * Selecting `@handle` sends directly to that seat's native thread without waking the lead.
 */
export function RoomRecipientSwitcher(props: {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly roomPaused?: boolean | undefined;
  readonly selectedSeatId: RoomSeatId | null;
  readonly onSelectSeatId: (seatId: RoomSeatId | null) => void;
}) {
  const gt = useGT();
  const roomPaused = props.roomPaused === true;
  if (props.activeThreadId === null || props.seats.length <= 1) return null;
  const target = resolveRoomDirectSendTarget({
    activeThreadId: props.activeThreadId,
    seats: props.seats,
    selectedSeatId: props.selectedSeatId,
  });
  if (!target) return null;
  const targetStatus = formatRoomSeatRoutingStatus(target, roomPaused, gt);
  const triggerLabel = `@${target.name || target.handle} · ${targetStatus}`;

  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl
            size="xs"
            data-testid="room-recipient-switcher"
            aria-label={gt`Send directly to ${{ target: triggerLabel }}`}
            title={triggerLabel}
            className="shrink-0"
          />
        }
      >
        <AtSignIcon aria-hidden className="size-3" />
        <span className="max-w-24 truncate text-2xs">{target.name || target.handle}</span>
        {target.environmentStatus === "offline" || roomPaused ? (
          <span className="text-3xs text-destructive">
            {target.environmentStatus === "offline" ? <T>offline</T> : <T>paused</T>}
          </span>
        ) : target.state === "working" || target.state === "cooking" ? (
          <span className="text-3xs text-warning-foreground">
            {target.letCook ? <T>queue</T> : <T>busy</T>}
          </span>
        ) : target.workspaceMode === "read_only" ? (
          <span className="text-3xs text-muted-foreground">
            <T>RO</T>
          </span>
        ) : null}
      </MenuTrigger>
      <MenuPopup align="start">
        {props.seats.map((seat) => {
          const isActive = seat.seatId === target.seatId;
          const status = formatRoomSeatRoutingStatus(seat, roomPaused, gt);
          return (
            <MenuItem
              key={seat.seatId}
              onClick={() =>
                props.onSelectSeatId(seat.threadId === props.activeThreadId ? null : seat.seatId)
              }
            >
              <span className="min-w-0 flex-1 truncate">@{seat.name || seat.handle}</span>
              <span className="ml-2 shrink-0 text-2xs text-muted-foreground">
                {seat.role === "lead" ? (
                  <>
                    <T>lead</T> · {status}
                  </>
                ) : isActive ? (
                  <>
                    <T>selected</T> · {status}
                  </>
                ) : (
                  status
                )}
              </span>
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}
