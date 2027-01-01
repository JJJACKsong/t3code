import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ProjectRoomSeatView,
  RoomId,
  RoomSeatId,
  RoomSeatState,
} from "@t3tools/contracts/room";
import { T, useGT, Var } from "gt-react";
import { AtSignIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ComposerControl } from "../chat/ComposerControl";
import { isLeadRoomSeat, resolveRoomDirectSendTarget } from "./roomInbox.logic";
import { RoomLeadBadge } from "./RoomLeadBadge";

export function useActiveRoomContext(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): {
  readonly roomId: RoomId | null;
  readonly leadSeatId: RoomSeatId | null;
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
    leadSeatId: sub.data?.detail?.room.leadSeatId ?? null,
    paused: sub.data?.detail?.room.pausedAt != null,
    seats: sub.data?.detail?.seats ?? [],
  };
}

function formatRoomSeatRoutingStatus(
  seat: {
    readonly state: RoomSeatState;
    readonly workspaceMode: ProjectRoomSeatView["workspaceMode"];
    readonly letCook?: boolean | undefined;
    readonly waitingOnChildren?: boolean | undefined;
    readonly activeSubagentCount?: number | undefined;
    readonly environmentStatus?: ProjectRoomSeatView["environmentStatus"] | undefined;
  },
  roomPaused: boolean,
  gt: ReturnType<typeof useGT>,
  hasAttachments = false,
): string {
  const parts: string[] = [];
  if (seat.environmentStatus === "offline") {
    parts.push(
      hasAttachments ? gt`Unavailable` : gt({ context: "room seat status offline" })`offline`,
    );
  } else if (roomPaused) {
    parts.push(gt({ context: "room status paused" })`paused`);
  } else if (seat.state === "waiting_owner") {
    parts.push(gt({ context: "room seat waiting owner" })`waiting`);
  } else if (seat.state === "error") {
    parts.push(gt({ context: "room seat error" })`error`);
  } else if (seat.state === "paused") {
    parts.push(gt({ context: "room seat stopped" })`stopped`);
  } else if (seat.waitingOnChildren && (seat.activeSubagentCount ?? 0) > 0) {
    parts.push(
      seat.letCook
        ? gt`waiting on ${{ count: seat.activeSubagentCount ?? 0 }} subagents · will queue`
        : gt`waiting on ${{ count: seat.activeSubagentCount ?? 0 }} subagents`,
    );
  } else if (seat.waitingOnChildren) {
    parts.push(seat.letCook ? gt`waiting on subagents · will queue` : gt`waiting on subagents`);
  } else if (
    seat.state === "working" ||
    seat.state === "cooking" ||
    (seat.activeSubagentCount ?? 0) > 0
  ) {
    parts.push(
      seat.letCook
        ? gt({ context: "room seat busy will queue" })`working · will queue`
        : gt({ context: "room seat busy" })`working`,
    );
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
  readonly leadSeatId?: RoomSeatId | null | undefined;
  readonly roomPaused?: boolean | undefined;
  readonly hasAttachments?: boolean;
  readonly groupChat?: boolean | undefined;
  readonly needsConfirmation?: boolean | undefined;
  readonly selectedSeatId: RoomSeatId | null;
  readonly onSelectSeatId: (seatId: RoomSeatId | null) => void;
}) {
  const gt = useGT();
  const roomPaused = props.roomPaused === true;
  if (props.activeThreadId === null) return null;
  if (
    !props.groupChat &&
    !props.needsConfirmation &&
    props.seats.length <= 1 &&
    props.selectedSeatId === null
  )
    return null;
  const target = props.needsConfirmation
    ? null
    : resolveRoomDirectSendTarget({
        activeThreadId: props.activeThreadId,
        activeEnvironmentId: props.environmentId,
        seats: props.seats,
        selectedSeatId: props.selectedSeatId,
      });
  const choose = gt`Choose a recipient`;
  if (!target && props.seats.length === 0) {
    if (props.selectedSeatId === null) return null;
    return (
      <ComposerControl
        size="xs"
        className="text-destructive"
        onClick={() => props.onSelectSeatId(null)}
      >
        <T>Clear recipient</T>
      </ComposerControl>
    );
  }
  const targetName = target ? target.name || target.handle : null;
  const isTargetLead = target?.isLead === true;
  // Sending anywhere but where the user would expect is spelled out next to the send button.
  const elsewhere = target !== null && (props.groupChat ? !target.isLead : target.isRedirected);
  const triggerLabel = target
    ? `@${target.handle} · ${formatRoomSeatRoutingStatus(target, roomPaused, gt, props.hasAttachments)}`
    : choose;
  const label = target ? gt`Send directly to ${{ target: triggerLabel }}` : choose;

  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl
            size="xs"
            data-testid="room-recipient-switcher"
            aria-label={label}
            title={label}
            className={cn(
              "shrink-0",
              isTargetLead &&
                "border-primary/25 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary dark:border-info-foreground/40 dark:text-info-foreground dark:hover:text-info-foreground",
            )}
          />
        }
      >
        <AtSignIcon
          aria-hidden
          className={cn("size-3", isTargetLead && "text-primary dark:text-info-foreground")}
        />
        <span
          className={cn(
            "text-2xs",
            target ? "max-w-32 truncate" : "text-destructive",
            isTargetLead && "font-semibold text-primary dark:text-info-foreground",
            elsewhere && "font-medium text-warning-foreground",
          )}
        >
          {!target ? (
            choose
          ) : elsewhere ? (
            <T context="recipient of the message being written">
              To @<Var>{targetName}</Var>
            </T>
          ) : (
            targetName
          )}
        </span>
        {!target ? null : target.environmentStatus === "offline" || roomPaused ? (
          <span className="text-3xs text-destructive">
            {target.environmentStatus === "offline" ? (
              props.hasAttachments ? (
                gt`Unavailable`
              ) : (
                <T>offline</T>
              )
            ) : (
              <T>paused</T>
            )}
          </span>
        ) : target.state === "working" || target.state === "cooking" ? (
          <span className="text-3xs text-warning-foreground">
            {target.letCook ? (
              <T context="the message waits until the busy room seat finishes">will wait</T>
            ) : (
              <T context="room seat is working right now">busy</T>
            )}
          </span>
        ) : target.workspaceMode === "read_only" ? (
          <span className="text-3xs text-muted-foreground">
            <T context="room seat that cannot edit files">read-only</T>
          </span>
        ) : null}
      </MenuTrigger>
      <MenuPopup align="start">
        {props.seats.map((seat) => {
          const isActive = seat.seatId === target?.seatId;
          const isLead = isLeadRoomSeat(seat, props.leadSeatId);
          const status = formatRoomSeatRoutingStatus(seat, roomPaused, gt, props.hasAttachments);
          return (
            <MenuItem key={seat.seatId} onClick={() => props.onSelectSeatId(seat.seatId)}>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  isLead && "font-medium text-primary dark:text-info-foreground",
                )}
              >
                @{seat.handle}
                {seat.name && seat.name !== seat.handle ? ` · ${seat.name}` : null}
              </span>
              <span className="ml-2 flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
                {isLead ? (
                  <>
                    <RoomLeadBadge className="px-1 py-0" />
                    <span>{status}</span>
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
