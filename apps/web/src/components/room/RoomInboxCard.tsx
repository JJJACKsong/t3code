import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectRoomEntry,
  type ProjectRoomPendingRequestRef,
  type ProjectRoomSeatView,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckCheckIcon,
  ChevronDownIcon,
  GitBranchIcon,
  RefreshCwIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScopeDenied } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import {
  countOwnerUnreadSummaries,
  formatWatermarkBadge,
  selectAttentionSeats,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
} from "./roomInbox.logic";

function stateBadgeText(state: ProjectRoomSeatView["state"], gt: ReturnType<typeof useGT>): string {
  switch (state) {
    case "waiting_owner":
      return gt({ context: "room seat state: awaiting owner decision" })`Waiting`;
    case "error":
      return gt({ context: "room seat state: error" })`Error`;
    case "paused":
      return gt({ context: "room seat state: interrupted" })`Stopped`;
    case "cooking":
      return gt({ context: "room lead active state" })`Cooking`;
    case "working":
      return gt({ context: "room seat active state" })`Working`;
    case "idle":
      return gt({ context: "room seat idle state" })`Idle`;
  }
}

function stateDotClass(state: ProjectRoomSeatView["state"]): string {
  switch (state) {
    case "waiting_owner":
      return "bg-warning";
    case "error":
      return "bg-destructive";
    case "cooking":
    case "working":
      return "bg-primary";
    case "paused":
      return "bg-muted-foreground/70";
    default:
      return "bg-muted-foreground/40";
  }
}

function PendingRequestItem(props: {
  readonly requestRef: ProjectRoomPendingRequestRef;
  readonly panelRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
  readonly operateDenied: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const targetRef = scopeThreadRef(props.requestRef.environmentId, props.requestRef.threadId);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(targetRef));
  const respondApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const liveApproval = pending?.approvals.find(
    (entry) => entry.requestId === props.requestRef.requestId,
  );
  const openSeat = trigger((intent) => {
    openSideThread({
      threadRef: targetRef,
      panelRef: props.panelRef,
      intent,
      navigate: (ref) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        }),
    });
  });

  if (liveApproval) {
    return (
      <div className="rounded-md border border-warning/35 bg-warning/5 p-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium text-foreground">
            @{props.requestRef.name || props.requestRef.handle}
          </span>
          <button
            type="button"
            onClick={openSeat.onClick}
            className="shrink-0 cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
          >
            <T>Open seat</T>
          </button>
        </div>
        <p className="mt-1 line-clamp-2 font-mono text-2xs text-muted-foreground">
          {liveApproval.detail || liveApproval.requestKind}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <ComposerPendingApprovalActions
            environmentId={props.requestRef.environmentId}
            requestId={liveApproval.requestId}
            isResponding={responding}
            canRespond={liveApproval.responseCapability === "live"}
            disabled={props.operateDenied}
            options={liveApproval.options}
            onRespondToApproval={async (requestId, decision) => {
              if (props.operateDenied || responding) return;
              setResponding(true);
              setError(null);
              const result = await respondApproval({
                environmentId: props.requestRef.environmentId,
                input: { threadId: props.requestRef.threadId, requestId, decision },
              });
              if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                const failure = squashAtomCommandFailure(result);
                setError(
                  failure instanceof Error
                    ? failure.message
                    : gt`Failed to submit approval decision.`,
                );
              }
              setResponding(false);
              return result;
            }}
          />
        </div>
        {error ? (
          <p role="alert" className="mt-1 text-2xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={openSeat.onClick}
      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-warning/35 bg-warning/5 px-2 py-1.5 text-left text-xs hover:bg-warning/10"
    >
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">@{props.requestRef.name || props.requestRef.handle}</span>
        <span className="ml-1.5 text-2xs text-muted-foreground">{props.requestRef.title}</span>
      </span>
      <span className="shrink-0 text-2xs font-medium text-warning-foreground">
        <T>Respond</T>
      </span>
    </button>
  );
}

function TurnSummaryRow(props: {
  readonly entry: ProjectRoomEntry;
  readonly unread: boolean;
  readonly sourceEnvironmentId: EnvironmentId;
  readonly panelRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
}) {
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const sourceThreadId = props.entry.sourceThreadId;
  const openSource =
    sourceThreadId === null
      ? undefined
      : trigger((intent) => {
          openSideThread({
            threadRef: scopeThreadRef(props.sourceEnvironmentId, sourceThreadId),
            panelRef: props.panelRef,
            intent,
            navigate: (ref) =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(ref),
              }),
          });
        });

  return (
    <div
      className={cn(
        "rounded-md border px-2 py-1.5 text-xs",
        props.entry.kind === "watermark"
          ? "border-warning/40 bg-warning/5"
          : props.unread
            ? "border-primary/35 bg-primary/5"
            : "border-border/60 bg-background/40",
      )}
    >
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
        >
          {props.unread ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
          ) : null}
          <span className="shrink-0 font-medium text-foreground">@{props.entry.fromHandle}</span>
          <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
            {props.entry.text}
          </span>
        </button>
        {openSource ? (
          <button
            type="button"
            onClick={openSource.onClick}
            className="shrink-0 cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
          >
            <T>Open</T>
          </button>
        ) : null}
      </div>
      {expanded ? (
        <p className="mt-1 whitespace-pre-wrap break-words text-2xs leading-4 text-foreground/90">
          {props.entry.text}
        </p>
      ) : null}
    </div>
  );
}

export function RoomInboxCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const sub = useEnvironmentQuery(
    roomsEnvironment.subscribe({
      environmentId: props.environmentId,
      input: { threadId: props.threadId },
    }),
  );
  const markOwnerRead = useAtomCommand(roomsEnvironment.markOwnerRead, { reportFailure: true });
  const removeSeat = useAtomCommand(roomsEnvironment.removeSeat, { reportFailure: true });
  const handoffSeat = useAtomCommand(roomsEnvironment.handoffSeat, { reportFailure: true });
  const [collapsed, setCollapsed] = useState(false);
  const [handingOffSeatId, setHandingOffSeatId] = useState<string | null>(null);

  const detail = sub.data?.detail ?? null;
  if (detail === null) return null;

  const panelRef = { environmentId: props.environmentId, threadId: props.threadId };
  const sortedSeats = sortRoomSeatsByPriority(detail.seats);
  const attentionSeats = selectAttentionSeats(sortedSeats);
  const summaryCards = selectTurnSummaryCards(detail.entries, 10);
  const maxDisplayedSummarySeq = summaryCards.reduce(
    (max, entry) => (entry.seq > max ? entry.seq : max),
    detail.room.ownerLastReadSeq,
  );
  const unreadSummaries = countOwnerUnreadSummaries(summaryCards, detail.room.ownerLastReadSeq);
  const pendingCount = detail.pendingRequests.length;

  return (
    <section aria-label={gt`Project room inbox`} className="px-2 pt-2 pb-2">
      <div className="flex min-h-7 items-center justify-between gap-2 px-2">
        <button
          type="button"
          onClick={() => setCollapsed((current) => !current)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
        >
          <UsersIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <h3 className="truncate text-2xs font-medium text-muted-foreground select-none">
            <T>Project room inbox</T>
          </h3>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {pendingCount > 0 ? (
            <span className="inline-flex items-center rounded-full bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground tabular-nums">
              <Var>{pendingCount}</Var>
            </span>
          ) : null}
          {unreadSummaries > 0 ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={operateDenied}
              onClick={() =>
                void markOwnerRead({
                  environmentId: props.environmentId,
                  input: { roomId: detail.room.id, seq: maxDisplayedSummarySeq },
                })
              }
              aria-label={gt`Mark room summaries read`}
            >
              <CheckCheckIcon aria-hidden className="size-3" />
              <span className="tabular-nums">{unreadSummaries}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {collapsed ? null : (
        <div className="mt-1.5 flex flex-col gap-2.5 px-1">
          {/* 1. Waiting for Owner (native approval / question refs) */}
          {detail.pendingRequests.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="px-1 text-3xs font-medium text-warning-foreground">
                <T>Waiting for me</T>
              </div>
              {detail.pendingRequests.map((requestRef) => (
                <PendingRequestItem
                  key={`${requestRef.environmentId}:${requestRef.threadId}:${requestRef.requestId}`}
                  requestRef={requestRef}
                  panelRef={panelRef}
                  operateDenied={operateDenied}
                />
              ))}
            </div>
          ) : null}

          {/* 2. Errors / Interrupted */}
          {attentionSeats.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1 px-1 text-3xs font-medium text-destructive">
                <AlertTriangleIcon aria-hidden className="size-3" />
                <T>Blocked or failed</T>
              </div>
              {attentionSeats.map((seat) => {
                const openSeat = trigger((intent) => {
                  openSideThread({
                    threadRef: scopeThreadRef(seat.environmentId, seat.threadId),
                    panelRef,
                    intent,
                    navigate: (ref) =>
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(ref),
                      }),
                  });
                });
                return (
                  <button
                    key={seat.seatId}
                    type="button"
                    onClick={openSeat.onClick}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1 text-left text-xs hover:bg-destructive/10"
                  >
                    <span className="truncate font-medium">@{seat.name || seat.handle}</span>
                    <span className="shrink-0 text-2xs text-destructive">
                      {stateBadgeText(seat.state, gt)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* 3. Seat directory & live status */}
          <div className="flex flex-col gap-0.5">
            <div className="px-1 text-3xs font-medium text-muted-foreground">
              <T>
                Seats (<Var>{sortedSeats.length}</Var>)
              </T>
            </div>
            {sortedSeats.map((seat) => {
              const openSeat = trigger((intent) => {
                openSideThread({
                  threadRef: scopeThreadRef(seat.environmentId, seat.threadId),
                  panelRef,
                  intent,
                  navigate: (ref) =>
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams(ref),
                    }),
                });
              });
              const watermarkLabel = formatWatermarkBadge(seat.contextWatermark);
              const watermarkLevel = seat.contextWatermark?.level ?? "ok";
              const isOffline = seat.environmentStatus === "offline";
              const isConnecting = seat.environmentStatus === "connecting";
              return (
                <div
                  key={seat.seatId}
                  className="group/seat flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-black/[0.045] dark:hover:bg-white/[0.06]"
                >
                  <ThreadDetailsControl
                    size="sm"
                    variant="ghost"
                    part="row"
                    multiline
                    {...openSeat}
                  >
                    <span
                      aria-hidden
                      className={cn("size-1.5 shrink-0 rounded-full", stateDotClass(seat.state))}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 truncate text-xs font-medium text-foreground/90">
                        <span className="truncate">@{seat.name || seat.handle}</span>
                        {seat.role === "lead" ? (
                          <span className="shrink-0 rounded bg-primary/10 px-1 py-px text-3xs text-primary">
                            <T>lead</T>
                          </span>
                        ) : null}
                        {seat.isRemote && seat.environmentLabel ? (
                          <span className="shrink-0 rounded bg-muted px-1 py-px text-3xs text-muted-foreground">
                            {seat.environmentLabel}
                          </span>
                        ) : null}
                        {isOffline ? (
                          <span className="shrink-0 rounded bg-destructive/15 px-1 py-px text-3xs text-destructive">
                            <T>offline</T>
                          </span>
                        ) : isConnecting ? (
                          <span className="shrink-0 rounded bg-warning/15 px-1 py-px text-3xs text-warning-foreground">
                            <T>connecting</T>
                          </span>
                        ) : null}
                      </span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1 text-3xs text-muted-foreground">
                        <span className="truncate">{seat.projectTitle}</span>
                        {seat.workspaceMode === "worktree" ? (
                          <span className="inline-flex items-center gap-0.5 font-mono">
                            <GitBranchIcon aria-hidden className="size-2.5" />
                            <span>{seat.branch ?? gt`worktree`}</span>
                          </span>
                        ) : seat.workspaceMode === "local" ? (
                          <span>{gt`local`}</span>
                        ) : (
                          <span>{gt`read-only`}</span>
                        )}
                        {watermarkLabel ? (
                          <span
                            className={cn(
                              "rounded px-1 py-px font-mono tabular-nums",
                              watermarkLevel === "urgent"
                                ? "bg-destructive/15 text-destructive"
                                : watermarkLevel === "warn"
                                  ? "bg-warning/20 text-warning-foreground"
                                  : "bg-muted/70 text-muted-foreground",
                            )}
                          >
                            {watermarkLabel}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {stateBadgeText(seat.state, gt)}
                    </span>
                  </ThreadDetailsControl>
                  {!operateDenied ? (
                    <span
                      className={cn(
                        "flex shrink-0 items-center gap-0.5 transition-opacity",
                        watermarkLevel === "warn" || watermarkLevel === "urgent"
                          ? "opacity-100"
                          : "opacity-0 group-hover/seat:opacity-100 focus-within:opacity-100",
                      )}
                    >
                      <Button
                        type="button"
                        size="icon-xs"
                        variant={
                          watermarkLevel === "urgent"
                            ? "destructive"
                            : watermarkLevel === "warn"
                              ? "secondary"
                              : "ghost"
                        }
                        disabled={handingOffSeatId === seat.seatId || isOffline}
                        aria-label={gt`Hand off seat ${{ name: seat.name || seat.handle }}`}
                        title={gt`Fresh context handoff`}
                        onClick={() => {
                          setHandingOffSeatId(seat.seatId);
                          void handoffSeat({
                            environmentId: props.environmentId,
                            input: { roomId: detail.room.id, seatId: seat.seatId },
                          }).finally(() => setHandingOffSeatId(null));
                        }}
                      >
                        <RefreshCwIcon
                          aria-hidden
                          className={cn(
                            "size-3",
                            handingOffSeatId === seat.seatId && "animate-spin",
                          )}
                        />
                      </Button>
                      {seat.role !== "lead" ? (
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={gt`Remove seat ${{ name: seat.name || seat.handle }}`}
                          onClick={() =>
                            void removeSeat({
                              environmentId: props.environmentId,
                              input: { roomId: detail.room.id, seatId: seat.seatId },
                            })
                          }
                        >
                          <XIcon aria-hidden className="size-3" />
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* 4. Turn-complete summary cards */}
          {summaryCards.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="px-1 text-3xs font-medium text-muted-foreground">
                <T>Turn summaries</T>
              </div>
              {summaryCards.map((entry) => {
                const sourceSeat =
                  entry.sourceThreadId === null
                    ? undefined
                    : detail.seats.find((seat) => seat.threadId === entry.sourceThreadId);
                return (
                  <TurnSummaryRow
                    key={entry.id}
                    entry={entry}
                    unread={entry.seq > detail.room.ownerLastReadSeq}
                    sourceEnvironmentId={sourceSeat?.environmentId ?? props.environmentId}
                    panelRef={panelRef}
                  />
                );
              })}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
