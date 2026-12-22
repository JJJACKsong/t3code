import {
  type EnvironmentId,
  type ProjectRoomSeatView,
  type RoomId,
  type RoomSeatId,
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
): { readonly roomId: RoomId | null; readonly seats: ReadonlyArray<ProjectRoomSeatView> } {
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
    seats: sub.data?.detail?.seats ?? [],
  };
}

/**
 * Lightweight recipient switcher next to the composer send controls inside a project room.
 * Selecting `@handle` sends directly to that seat's native thread without waking the lead.
 */
export function RoomRecipientSwitcher(props: {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly selectedSeatId: RoomSeatId | null;
  readonly onSelectSeatId: (seatId: RoomSeatId | null) => void;
}) {
  const gt = useGT();
  if (props.activeThreadId === null || props.seats.length <= 1) return null;
  const target = resolveRoomDirectSendTarget({
    activeThreadId: props.activeThreadId,
    seats: props.seats,
    selectedSeatId: props.selectedSeatId,
  });
  if (!target) return null;

  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl
            size="xs"
            aria-label={gt`Send directly to @${{ name: target.name || target.handle }}`}
            className="shrink-0"
          />
        }
      >
        <AtSignIcon aria-hidden className="size-3" />
        <span className="max-w-24 truncate text-2xs">{target.name || target.handle}</span>
      </MenuTrigger>
      <MenuPopup align="start">
        {props.seats.map((seat) => {
          const isActive = seat.seatId === target.seatId;
          return (
            <MenuItem
              key={seat.seatId}
              onClick={() =>
                props.onSelectSeatId(seat.threadId === props.activeThreadId ? null : seat.seatId)
              }
            >
              <span className="min-w-0 flex-1 truncate">@{seat.name || seat.handle}</span>
              <span className="text-2xs text-muted-foreground">
                {seat.role === "lead" ? <T>lead</T> : isActive ? <T>selected</T> : <T>direct</T>}
              </span>
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}
