import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  ProjectRoomSeatSubagentView,
  ProjectRoomSeatView,
  RoomSeatId,
} from "@t3tools/contracts/room";
import { part, plural, T, useGT, Var } from "gt-react";
import { BotIcon, ChevronDownIcon, ChevronRightIcon, GlobeIcon, TerminalIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadShellSelector } from "../../state/entities";
import { AgentElapsed } from "../chat/AgentElapsed";
import { RoomLeadBadge } from "./RoomLeadBadge";
import { isLeadRoomSeat, orderSubagentsTree, selectRoomLiveActivity } from "./roomInbox.logic";

function subagentRoleFallback(
  gt: ReturnType<typeof useGT>,
  role: ProjectRoomSeatSubagentView["role"],
): string {
  switch (role) {
    case "command":
      return gt({ context: "room subagent role" })`Command`;
    case "background_task":
      return gt({ context: "room subagent role" })`Background task`;
    case "monitor":
      return gt({ context: "room subagent role" })`Monitor`;
    case "provider_native":
      return gt({ context: "room subagent role" })`Native subagent`;
    case "app_owned":
      return gt({ context: "room subagent role" })`Subagent`;
  }
}

function SubagentIcon({ subagent }: { readonly subagent: ProjectRoomSeatSubagentView }) {
  if (subagent.role === "command") {
    return <TerminalIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  }
  if (subagent.isRemote) {
    return <GlobeIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  }
  return <BotIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
}

/**
 * Collapsible live workspace showing active seats and their subagent trees, steps, and elapsed
 * time. Renders nothing once all work completes so no empty shell or chat noise remains.
 */
export function RoomLiveStatus(props: {
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly leadSeatId?: RoomSeatId | undefined;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(true);
  const activity = selectRoomLiveActivity(props.seats);

  const visibleSeats: ProjectRoomSeatView[] = [];
  const seenSeatIds = new Set<string>();
  for (const seat of [...activity.waitingForOwner, ...activity.active]) {
    if (seenSeatIds.has(seat.seatId)) continue;
    seenSeatIds.add(seat.seatId);
    visibleSeats.push(seat);
  }

  if (visibleSeats.length === 0 && activity.activeSubagentCount === 0) {
    return null;
  }

  const childWaitingCount = visibleSeats.reduce(
    (sum, seat) =>
      sum + (seat.activeSubagents?.filter((child) => child.waitingForOwner).length ?? 0),
    0,
  );
  const totalWaiting = activity.waitingForOwner.length + childWaitingCount;
  const totalExecutors = activity.active.length + activity.activeSubagentCount;

  const summaryLabel =
    totalExecutors > 0
      ? gt`${plural(
          { count: totalExecutors },
          {
            one: part`Working · ${{ count: totalExecutors }} active`,
            other: part`Working · ${{ count: totalExecutors }} active`,
          },
        )}`
      : gt`${plural(
          { count: visibleSeats.length },
          {
            one: part`${{ count: visibleSeats.length }} waiting for you`,
            other: part`${{ count: visibleSeats.length }} waiting for you`,
          },
        )}`;

  return (
    <section
      data-testid="room-live-status"
      aria-label={gt`Live workspace`}
      className="rounded-lg border border-border/70 bg-muted/20"
    >
      <button
        type="button"
        aria-expanded={expanded}
        data-testid="room-live-status-toggle"
        onClick={() => setExpanded((current) => !current)}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-2xs text-foreground outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {expanded ? (
          <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        )}
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            totalWaiting > 0 ? "bg-warning" : "bg-primary",
          )}
        />
        <span className="font-medium tabular-nums">{summaryLabel}</span>
        {totalWaiting > 0 && totalExecutors > 0 ? (
          <span
            data-testid="room-live-status-waiting"
            className="rounded bg-warning/15 px-1.5 py-px text-3xs font-medium text-warning-foreground tabular-nums"
          >
            {gt`${{ count: totalWaiting }} awaiting action`}
          </span>
        ) : null}
        {activity.activeSubagentCount > 0 ? (
          <span className="ms-auto text-3xs text-muted-foreground tabular-nums">
            {gt`${{ seats: activity.active.length }} seats · ${{ subagents: activity.activeSubagentCount }} subagents`}
          </span>
        ) : null}
      </button>

      {expanded ? (
        <div className="flex flex-col gap-1.5 border-t border-border/50 px-2.5 py-2">
          {visibleSeats.map((seat) => (
            <LiveSeatBranch
              isLead={isLeadRoomSeat(seat, props.leadSeatId)}
              key={seat.seatId}
              seat={seat}
              onOpenThread={props.onOpenThread}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function LiveSeatBranch(props: {
  readonly seat: ProjectRoomSeatView;
  readonly isLead: boolean;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  const { seat, onOpenThread } = props;
  const gt = useGT();
  const threadRef = scopeThreadRef(seat.environmentId, seat.threadId);
  const shellStartedAt = useQuietThreadShellSelector(threadRef, (shell) =>
    shell?.latestRun && shell.latestRun.completedAt === null ? shell.latestRun.startedAt : null,
  );
  const startedAt = seat.activeStartedAt ?? shellStartedAt;
  const subCount = seat.activeSubagentCount ?? seat.activeSubagents?.length ?? 0;
  const subagentTree = orderSubagentsTree(seat.activeSubagents);
  const seatName = seat.name || seat.handle;
  const isWaitingOwner = seat.state === "waiting_owner";
  const isWaitingChildren = seat.waitingOnChildren === true;

  return (
    <div data-testid="room-live-seat-branch" className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => onOpenThread(threadRef)}
        className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm px-1 py-0.5 text-left text-2xs text-foreground/90 outline-none hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            isWaitingOwner ? "bg-warning" : "bg-primary",
          )}
        />
        <span className="shrink-0 truncate font-medium">
          {isWaitingOwner ? (
            <T context="a room member waiting for the user">
              @<Var>{seatName}</Var> needs you
            </T>
          ) : isWaitingChildren && subCount > 0 ? (
            <T context="a room member waiting for subagents">
              @<Var>{seatName}</Var> · waiting for <Var>{subCount}</Var> subagents
            </T>
          ) : isWaitingChildren ? (
            <T context="a room member waiting for subagents">
              @<Var>{seatName}</Var> · waiting for subagents
            </T>
          ) : (
            <T context="a room member whose agent is working">
              @<Var>{seatName}</Var> is running
            </T>
          )}
        </span>
        {props.isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
        {seat.isRemote && seat.environmentLabel ? (
          <span className="shrink-0 rounded bg-muted px-1 py-px text-3xs text-muted-foreground">
            {seat.environmentLabel}
          </span>
        ) : null}
        {seat.activeStepSummary ? (
          <span className="min-w-0 flex-1 truncate text-3xs text-muted-foreground">
            {seat.activeStepSummary}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        {startedAt ? (
          <span className="shrink-0 text-3xs text-muted-foreground">
            <AgentElapsed agent={{ status: "running", startedAt, completedAt: null }} compact />
          </span>
        ) : null}
      </button>

      {subagentTree.length > 0 ? (
        <div className="ml-2 flex flex-col gap-0.5 border-l border-border/70 pl-2.5">
          {subagentTree.map(({ subagent, depth }) => {
            const label = subagent.title.trim() || subagentRoleFallback(gt, subagent.role);
            const targetRef = subagent.threadId
              ? scopeThreadRef(subagent.environmentId, subagent.threadId)
              : threadRef;
            return (
              <button
                key={subagent.id}
                type="button"
                data-testid="room-live-subagent-row"
                onClick={() => {
                  onOpenThread(targetRef);
                  if (!subagent.threadId) {
                    useRightPanelStore.getState().open(targetRef, "subagents");
                  }
                }}
                style={{ paddingInlineStart: `${0.25 + depth * 0.75}rem` }}
                className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm py-0.5 pe-1 text-left text-3xs text-muted-foreground outline-none hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <SubagentIcon subagent={subagent} />
                <span
                  className={cn(
                    "shrink-0 truncate font-medium",
                    subagent.waitingForOwner ? "text-warning-foreground" : "text-foreground/80",
                  )}
                >
                  {label}
                </span>
                {subagent.isRemote ? (
                  <span className="shrink-0 rounded bg-muted px-1 py-px text-3xs text-muted-foreground">
                    <T>Remote</T>
                  </span>
                ) : null}
                {subagent.waitingForOwner ? (
                  <span className="shrink-0 rounded bg-warning/15 px-1 py-px text-3xs font-medium text-warning-foreground">
                    {subagent.requestKind === "user_input"
                      ? gt({ context: "room subagent waiting for owner input" })`Needs answer`
                      : gt({ context: "room subagent waiting for owner approval" })`Needs approval`}
                  </span>
                ) : null}
                {subagent.stepSummary ? (
                  <span className="min-w-0 flex-1 truncate">{subagent.stepSummary}</span>
                ) : (
                  <span className="flex-1" />
                )}
                {subagent.startedAt ? (
                  <span className="shrink-0">
                    <AgentElapsed
                      agent={{
                        status: "running",
                        startedAt: subagent.startedAt,
                        completedAt: null,
                      }}
                      compact
                    />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
