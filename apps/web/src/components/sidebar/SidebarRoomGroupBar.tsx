import type {
  EnvironmentId,
  ProjectRoomSeatSummary,
  ProjectRoomSummary,
  RoomId,
  RoomWorkspaceMode,
  ThreadId,
} from "@t3tools/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, PauseIcon, UsersIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { roomsEnvironment } from "../../state/rooms";
import { formatSeatSummaryWatermark } from "../room/roomInbox.logic";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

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

export function SidebarRoomLeadStrip(props: {
  readonly roomId: RoomId;
  readonly seatCount: number;
  readonly workingCount: number;
  readonly attentionCount: number;
  readonly ownerUnreadCount: number;
  readonly paused: boolean;
  readonly expanded: boolean;
  readonly onToggle: (roomId: RoomId) => void;
}) {
  const gt = useGT();
  const memberCount = Math.max(0, props.seatCount - 1);

  return (
    <button
      type="button"
      data-testid={`sidebar-room-lead-strip-${props.roomId}`}
      aria-expanded={props.expanded}
      onClick={() => props.onToggle(props.roomId)}
      className={cn(
        "flex w-full items-center gap-1.5 rounded-md py-0.5 pr-2 pl-7 text-left text-3xs text-sidebar-muted-foreground transition-colors hover:bg-accent/50 hover:text-sidebar-foreground",
      )}
    >
      {props.expanded ? (
        <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
      ) : (
        <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
      )}
      <UsersIcon aria-hidden className="size-3 shrink-0 text-primary/80" />
      <span className="truncate font-medium">
        <T>
          Room · <Var>{props.seatCount}</Var>
        </T>
      </span>
      {props.paused ? (
        <span
          aria-label={gt`Room paused`}
          className="inline-flex shrink-0 items-center gap-0.5 rounded bg-warning/15 px-1 py-px text-warning"
        >
          <PauseIcon aria-hidden className="size-2.5" />
          <T>Paused</T>
        </span>
      ) : null}
      {props.attentionCount > 0 ? (
        <span
          aria-label={gt`Room attention items`}
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-destructive/15 px-1.5 py-px font-mono tabular-nums text-destructive"
        >
          <span aria-hidden className="size-1.5 rounded-full bg-destructive" />
          {props.attentionCount}
        </span>
      ) : props.workingCount > 0 ? (
        <span
          aria-label={gt`Working room seats`}
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-1.5 py-px font-mono tabular-nums text-primary"
        >
          <span aria-hidden className="size-1.5 rounded-full bg-primary" />
          {props.workingCount}
        </span>
      ) : memberCount > 0 ? (
        <span className="shrink-0 tabular-nums opacity-70">{memberCount}</span>
      ) : null}
      {props.ownerUnreadCount > 0 ? (
        <span className="ml-auto shrink-0 rounded-full bg-primary px-1.5 py-px font-mono text-3xs font-medium tabular-nums text-primary-foreground">
          {props.ownerUnreadCount > 99 ? "99+" : props.ownerUnreadCount}
        </span>
      ) : null}
    </button>
  );
}

function memberStatusDotClass(thread: EnvironmentThreadShell): string {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return "bg-warning";
  if (thread.latestRun?.status === "failed") return "bg-destructive";
  if (thread.latestRun?.status === "running" || thread.latestRun?.status === "starting") {
    return "bg-primary";
  }
  return "bg-muted-foreground/40";
}

function workspaceBadgeLabel(mode: RoomWorkspaceMode, gt: ReturnType<typeof useGT>): string {
  switch (mode) {
    case "read_only":
      return gt({ context: "sidebar room seat read-only badge" })`RO`;
    case "local":
      return gt({ context: "sidebar room seat local badge" })`Local`;
    case "worktree":
      return gt({ context: "sidebar room seat worktree badge" })`Worktree`;
  }
}

export function SidebarRoomMemberRows(props: {
  readonly roomId: RoomId;
  readonly members: ReadonlyArray<EnvironmentThreadShell>;
  readonly seatSummaryByThreadKey?: ReadonlyMap<string, ProjectRoomSeatSummary> | undefined;
  readonly projectTitleByKey: ReadonlyMap<string, string>;
  readonly activeThreadKey: string | null;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
}) {
  const gt = useGT();
  return (
    <div
      data-testid={`sidebar-room-members-${props.roomId}`}
      className="flex flex-col gap-0.5 pl-6 pb-1"
    >
      {props.members.map((member) => {
        const key = `${member.environmentId}:${member.id}`;
        const isActive = props.activeThreadKey === key;
        const summary = props.seatSummaryByThreadKey?.get(key);
        const watermarkLabel = summary ? formatSeatSummaryWatermark(summary) : null;
        const projectTitle =
          props.projectTitleByKey.get(`${member.environmentId}:${member.projectId}`) ?? "";
        const displayName = summary ? `@${summary.handle}` : member.title;
        return (
          <button
            key={key}
            type="button"
            data-testid={`sidebar-room-member-${member.id}`}
            onClick={() =>
              props.onOpenThread({
                environmentId: member.environmentId,
                threadId: member.id,
              })
            }
            className={cn(
              "flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-2xs transition-colors",
              isActive
                ? "bg-accent text-accent-foreground"
                : "text-sidebar-muted-foreground hover:bg-accent/50 hover:text-sidebar-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn("size-1.5 shrink-0 rounded-full", memberStatusDotClass(member))}
            />
            <span className="min-w-0 flex-1 truncate font-medium">{displayName}</span>
            {summary ? (
              <span className="shrink-0 rounded bg-muted/70 px-1 py-px text-3xs text-muted-foreground">
                {workspaceBadgeLabel(summary.workspaceMode, gt)}
              </span>
            ) : null}
            {watermarkLabel ? (
              <span
                data-testid={`sidebar-room-member-watermark-${member.id}`}
                className={cn(
                  "shrink-0 rounded px-1 py-px font-mono text-3xs tabular-nums",
                  summary?.contextUsageUnknown
                    ? "bg-muted/70 text-muted-foreground"
                    : summary?.contextLevel === "urgent"
                      ? "bg-destructive/15 text-destructive"
                      : summary?.contextLevel === "warn"
                        ? "bg-warning/20 text-warning-foreground"
                        : "bg-muted/70 text-muted-foreground",
                )}
              >
                {watermarkLabel}
              </span>
            ) : projectTitle ? (
              <span className="max-w-20 shrink-0 truncate text-3xs opacity-70">{projectTitle}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
