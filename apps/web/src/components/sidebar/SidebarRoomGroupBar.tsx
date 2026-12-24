import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSummary, RoomId } from "@t3tools/contracts/room";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, T, useGT } from "gt-react";
import { ChevronRightIcon, PauseIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { roomsEnvironment } from "../../state/rooms";

/**
 * Single shared subscription per environment for sidebar room summaries.
 * Never opens per-row subscriptions; caches automatically via `roomsEnvironment.subscribe`.
 */
export function makeSidebarRoomSummariesAtom(envIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>) {
  return Atom.make((get) => {
    const envIds = get(envIdsAtom);
    const map = new Map<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>();
    for (const environmentId of envIds) {
      const result = get(roomsEnvironment.subscribe({ environmentId, input: {} }));
      if (AsyncResult.isSuccess(result) && result.value.rooms.length > 0) {
        map.set(environmentId, result.value.rooms);
      }
    }
    return map as ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  }).pipe(Atom.withLabel("sidebar:room-summaries-by-env"));
}

/** The strip's sidebar tree row; its seat rows name it as their parent. */
export function sidebarRoomRowId(roomId: RoomId) {
  return `room:${roomId}`;
}

/** Opens and closes the seats under the lead's row, and says the one thing that matters most. */
export function SidebarRoomLeadStrip(props: {
  readonly roomId: RoomId;
  readonly parentRowId: string;
  readonly seatCount: number;
  readonly workingCount: number;
  readonly attentionCount: number;
  readonly ownerUnreadCount: number;
  readonly paused: boolean;
  readonly expanded: boolean;
  readonly onToggle: (roomId: RoomId) => void;
}) {
  const gt = useGT();
  const { attentionCount, ownerUnreadCount, seatCount, workingCount } = props;
  const status =
    attentionCount > 0
      ? {
          className: "text-warning-foreground",
          label: gt`${plural(
            { count: attentionCount },
            {
              one: part`${{ count: attentionCount }} needs you`,
              other: part`${{ count: attentionCount }} need you`,
            },
          )}`,
        }
      : ownerUnreadCount > 0
        ? {
            className: "text-primary",
            label: gt`${{ count: ownerUnreadCount > 99 ? "99+" : ownerUnreadCount }} unread`,
          }
        : workingCount > 0
          ? {
              className: "text-info-foreground",
              label: gt`${{ count: workingCount }} working`,
            }
          : {
              className: "",
              label: gt`${plural(
                { count: seatCount },
                {
                  one: part`${{ count: seatCount }} seat`,
                  other: part`${{ count: seatCount }} seats`,
                },
              )}`,
            };

  return (
    <li className="list-none">
      <button
        type="button"
        data-testid={`sidebar-room-lead-strip-${props.roomId}`}
        data-sidebar-row={sidebarRoomRowId(props.roomId)}
        data-sidebar-parent={props.parentRowId}
        aria-expanded={props.expanded}
        onClick={() => props.onToggle(props.roomId)}
        className="flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-md pr-2.5 pl-4 text-left text-2xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3 shrink-0", props.expanded && "rotate-90")}
        />
        <span className="shrink-0 font-medium">
          <T context="sidebar project room">Room</T>
        </span>
        <span className={cn("min-w-0 truncate tabular-nums", status.className)}>
          {status.label}
        </span>
        {props.paused ? (
          <PauseIcon
            role="img"
            aria-label={gt`Room paused`}
            className="ml-auto size-3 shrink-0 text-warning-foreground"
          />
        ) : null}
      </button>
    </li>
  );
}
