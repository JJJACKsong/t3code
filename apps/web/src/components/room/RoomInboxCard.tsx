import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { taskboardEnvironment } from "~/taskboard/taskboardAtoms";
import { useThreadOutline, useQuietThreadShell } from "~/state/entities";
import { findLatestTaskList } from "~/session-logic";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
  ROOM_DEFAULT_WARN_CONTEXT_TOKENS,
  ROOM_HARD_CONTEXT_RATIO,
  ROOM_WARN_CONTEXT_RATIO,
  type ProjectRoomEntry,
  type ProjectRoomSeatView,
  type ProjectRoomWorkflowSummary,
  type RoomContextPolicy,
  type RoomDispatchContextMode,
  type RoomId,
} from "@t3tools/contracts/room";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Link, useNavigate } from "@tanstack/react-router";
import { remoteWorkLabel, taskCompositeKey } from "@t3tools/client-runtime/taskboard";
import { T, useGT, Var, useMessages } from "gt-react";
import {
  AlertTriangleIcon,
  BotIcon,
  CheckCheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  GitBranchIcon,
  GlobeIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  TerminalIcon,
  UsersIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { RoomLeadBadge } from "./RoomLeadBadge";
import { PendingRequestItem } from "./RoomPendingRequest";
import { dispatchContextOptions, RoomSelect } from "./RoomSelect";
import { RoomWhiteboard } from "./RoomWhiteboard";
import {
  buildLeadSummaryFilter,
  countOwnerUnreadSummaries,
  extractUnconfirmedHandles,
  orderSubagentsTree,
  isLeadRoomSeat,
  selectFailedSeats,
  selectRoomLiveActivity,
  selectRoomWork,
  selectTurnSummaryCards,
  selectStoppedSeats,
  sortRoomSeatsByPriority,
} from "./roomInbox.logic";
import { roomUnconfirmedHandlesFor } from "./roomDeliveryState";
import { useRoomSeatActions } from "./useRoomSeatActions";

const HOUR_MS = 60 * 60 * 1000;

function contextUsageLabel(
  usage: ProjectRoomSeatView["contextWatermark"],
  gt: ReturnType<typeof useGT>,
): string | null {
  if (!usage) return null;
  if (usage.usageUnknown === true) return gt`Context size unknown`;
  if (usage.ratio === null || !Number.isFinite(usage.ratio)) return null;
  return gt`Context ${{ percent: Math.max(0, Math.round(usage.ratio * 100)) }}% full`;
}

function stateBadgeText(
  seat: Pick<ProjectRoomSeatView, "state" | "waitingOnChildren" | "activeSubagentCount">,
  gt: ReturnType<typeof useGT>,
): string {
  const subCount = seat.activeSubagentCount ?? 0;
  switch (seat.state) {
    case "waiting_owner":
      return gt({ context: "room seat state: awaiting owner decision" })`Waiting`;
    case "error":
      return gt({ context: "room seat state: error" })`Error`;
    case "paused":
      return gt({ context: "room seat state: interrupted" })`Stopped`;
    case "cooking":
      return seat.waitingOnChildren && subCount > 0
        ? gt`Waiting · ${{ count: subCount }} subagents`
        : seat.waitingOnChildren
          ? gt`Waiting for subagents`
          : gt({ context: "room lead active state" })`Cooking`;
    case "working":
      return seat.waitingOnChildren && subCount > 0
        ? gt`Waiting · ${{ count: subCount }} subagents`
        : seat.waitingOnChildren
          ? gt`Waiting for subagents`
          : gt({ context: "room seat active state" })`Working`;
    case "idle":
      return seat.waitingOnChildren && subCount > 0
        ? gt`Waiting · ${{ count: subCount }} subagents`
        : seat.waitingOnChildren
          ? gt`Waiting for subagents`
          : subCount > 0
            ? gt({ context: "room seat active state" })`Working`
            : gt({ context: "room seat idle state" })`Idle`;
  }
}

function stateDotClass(
  seat: Pick<ProjectRoomSeatView, "state" | "waitingOnChildren" | "activeSubagentCount">,
): string {
  switch (seat.state) {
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
      return seat.waitingOnChildren || (seat.activeSubagentCount ?? 0) > 0
        ? "bg-primary"
        : "bg-muted-foreground/40";
  }
}

function TurnSummaryRow(props: {
  readonly entry: ProjectRoomEntry;
  readonly isLead: boolean;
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
          <span
            className={cn(
              "shrink-0 font-medium",
              props.isLead
                ? "font-semibold text-primary dark:text-info-foreground"
                : "text-foreground",
            )}
          >
            @{props.entry.fromHandle}
          </span>
          {props.isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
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

function SeatHandoffCardForm(props: {
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
  readonly seat: ProjectRoomSeatView;
  readonly disabled: boolean;
  readonly onClose: () => void;
}) {
  const { environmentId, roomId, seat, disabled, onClose } = props;
  const gt = useGT();
  const updateSeat = useAtomCommand(roomsEnvironment.updateSeat, { reportFailure: true });
  const card = seat.handoffCard ?? null;

  const [completed, setCompleted] = useState(card?.completedAndDecisions ?? "");
  const [blockers, setBlockers] = useState(card?.inProgressAndBlockers ?? "");
  const [artifacts, setArtifacts] = useState((card?.artifactRefs ?? []).join("\n"));
  const [constraints, setConstraints] = useState(card?.constraints ?? "");
  const [saving, setSaving] = useState(false);

  const handleSave = () => {
    setSaving(true);
    const artifactRefs = artifacts
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    void updateSeat({
      environmentId,
      input: {
        roomId,
        seatId: seat.seatId,
        handoffCard: {
          completedAndDecisions: completed,
          inProgressAndBlockers: blockers,
          artifactRefs,
          constraints,
        },
      },
    }).then((result) => {
      setSaving(false);
      if (result._tag === "Success") {
        toastManager.add({
          type: "info",
          title: gt`Handoff card saved for @${{ name: seat.name || seat.handle }}`,
        });
        onClose();
      }
    });
  };

  return (
    <DialogPopup className="max-w-lg">
      <DialogHeader>
        <DialogTitle>
          <T>
            Handoff card · @<Var>{seat.name || seat.handle}</Var>
          </T>
        </DialogTitle>
        <DialogDescription>
          <T>Structured state preserved across context rotations for this seat.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          {card?.rotationReason ? (
            <div className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-xs">
              <div className="text-3xs font-medium text-muted-foreground">
                <T>Last rotation reason (read-only)</T>
              </div>
              <p className="mt-0.5 text-foreground/90">{card.rotationReason}</p>
            </div>
          ) : null}
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-foreground">
              <T>Constraints & guardrails</T>
            </span>
            <Textarea
              rows={2}
              value={constraints}
              readOnly={disabled}
              disabled={saving}
              placeholder={gt`Approval limits, forbidden actions, style rules`}
              onChange={(event) => setConstraints(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-foreground">
              <T>In progress & blockers</T>
            </span>
            <Textarea
              rows={3}
              value={blockers}
              readOnly={disabled}
              disabled={saving}
              placeholder={gt`Current step, open issues, next concrete action`}
              onChange={(event) => setBlockers(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-foreground">
              <T>Completed & decisions</T>
            </span>
            <Textarea
              rows={3}
              value={completed}
              readOnly={disabled}
              disabled={saving}
              placeholder={gt`Finished milestones and key decisions`}
              onChange={(event) => setCompleted(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-foreground">
              <T>Artifact paths (one per line)</T>
            </span>
            <Textarea
              rows={2}
              value={artifacts}
              readOnly={disabled}
              disabled={saving}
              placeholder={gt`path/to/artifact.md`}
              onChange={(event) => setArtifacts(event.target.value)}
            />
          </label>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          <T>Close</T>
        </Button>
        {!disabled ? (
          <Button type="button" size="sm" disabled={saving} onClick={handleSave}>
            <T>Save handoff card</T>
          </Button>
        ) : null}
      </DialogFooter>
    </DialogPopup>
  );
}

function EditSeatForm(props: {
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
  readonly seat: ProjectRoomSeatView;
  readonly onClose: () => void;
}) {
  const { environmentId, roomId, seat, onClose } = props;
  const gt = useGT();
  const updateSeat = useAtomCommand(roomsEnvironment.updateSeat, { reportFailure: true });
  const currentPolicy = seat.contextPolicy ?? null;

  const [name, setName] = useState(seat.name);
  const [responsibility, setResponsibility] = useState(seat.responsibility);
  const [letCook, setLetCook] = useState(seat.letCook);
  const [writeScopePath, setWriteScopePath] = useState(seat.writeScopePath ?? "");
  const [useCustomPolicy, setUseCustomPolicy] = useState(currentPolicy !== null);
  const [maxContextTokens, setMaxContextTokens] = useState(
    String(currentPolicy?.maxContextTokens ?? ROOM_DEFAULT_MAX_CONTEXT_TOKENS),
  );
  const [warnContextTokens, setWarnContextTokens] = useState(
    String(currentPolicy?.warnContextTokens ?? ROOM_DEFAULT_WARN_CONTEXT_TOKENS),
  );
  const [hardRatioPercent, setHardRatioPercent] = useState(
    String(Math.round((currentPolicy?.hardContextRatio ?? ROOM_HARD_CONTEXT_RATIO) * 100)),
  );
  const [warnRatioPercent, setWarnRatioPercent] = useState(
    String(Math.round((currentPolicy?.warnContextRatio ?? ROOM_WARN_CONTEXT_RATIO) * 100)),
  );
  const [idleRotateHours, setIdleRotateHours] = useState(
    currentPolicy?.idleRotateAfterMs != null
      ? String(Math.max(1, Math.round(currentPolicy.idleRotateAfterMs / HOUR_MS)))
      : "",
  );
  const [rotateOnNewLocalDay, setRotateOnNewLocalDay] = useState(
    currentPolicy?.rotateOnNewLocalDay === true,
  );
  const [defaultDispatchContext, setDefaultDispatchContext] = useState<RoomDispatchContextMode>(
    currentPolicy?.defaultDispatchContext ?? "continue",
  );
  const [saving, setSaving] = useState(false);

  const handleSave = () => {
    setSaving(true);
    let contextPolicy: RoomContextPolicy | null = null;
    if (useCustomPolicy) {
      const parsedMax = Math.max(
        10_000,
        Number.parseInt(maxContextTokens, 10) || ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
      );
      const parsedWarn = Math.min(
        parsedMax,
        Math.max(
          10_000,
          Number.parseInt(warnContextTokens, 10) || ROOM_DEFAULT_WARN_CONTEXT_TOKENS,
        ),
      );
      const parsedHard = Math.min(
        0.95,
        Math.max(0.2, (Number.parseFloat(hardRatioPercent) || 70) / 100),
      );
      const parsedWarnRatio = Math.min(
        parsedHard,
        Math.max(0.1, (Number.parseFloat(warnRatioPercent) || 60) / 100),
      );
      const parsedIdle = idleRotateHours.trim().length > 0 ? Number(idleRotateHours) : NaN;
      contextPolicy = {
        maxContextTokens: parsedMax,
        warnContextTokens: parsedWarn,
        hardContextRatio: parsedHard,
        warnContextRatio: parsedWarnRatio,
        idleRotateAfterMs:
          Number.isFinite(parsedIdle) && parsedIdle > 0 ? Math.round(parsedIdle * HOUR_MS) : null,
        rotateOnNewLocalDay,
        defaultDispatchContext,
      };
    }

    void updateSeat({
      environmentId,
      input: {
        roomId,
        seatId: seat.seatId,
        name: name.trim(),
        responsibility: responsibility.trim(),
        letCook,
        writeScopePath: writeScopePath.trim().length > 0 ? writeScopePath.trim() : null,
        contextPolicy,
      },
    }).then((result) => {
      setSaving(false);
      if (result._tag === "Success") {
        toastManager.add({
          type: "info",
          title: gt`Updated seat @${{ name: name.trim() || seat.handle }}`,
        });
        onClose();
      }
    });
  };

  return (
    <DialogPopup className="max-w-md">
      <DialogHeader>
        <DialogTitle>
          <T>
            Edit seat · @<Var>{seat.handle}</Var>
          </T>
        </DialogTitle>
        <DialogDescription>
          <T>Adjust display name, focus, write scope, and seat-level context policy.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-foreground">
              <T>Display name</T>
            </span>
            <Input
              value={name}
              disabled={saving}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-foreground">
              <T>Responsibility</T>
            </span>
            <Textarea
              rows={2}
              value={responsibility}
              disabled={saving}
              onChange={(event) => setResponsibility(event.target.value)}
            />
          </label>
          {seat.workspaceMode === "local" ? (
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Write scope subpath (optional)</T>
              </span>
              <Input
                value={writeScopePath}
                disabled={saving}
                placeholder={gt`e.g. apps/web`}
                onChange={(event) => setWriteScopePath(event.target.value)}
              />
            </label>
          ) : null}
          <label className="flex items-center justify-between gap-3 text-xs text-foreground">
            <span className="flex min-w-0 flex-col">
              <span>
                <T>Don’t interrupt while working</T>
              </span>
              <span className="text-2xs text-muted-foreground">
                <T>Messages wait until this seat finishes its current run.</T>
              </span>
            </span>
            <Switch
              size="sm"
              checked={letCook}
              disabled={saving}
              onCheckedChange={setLetCook}
              aria-label={gt`Don’t interrupt while working`}
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <Checkbox
              checked={useCustomPolicy}
              disabled={saving}
              onCheckedChange={setUseCustomPolicy}
            />
            <span>
              <T>Use its own fresh-context limits instead of the room’s</T>
            </span>
          </label>
          {useCustomPolicy ? (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/25 p-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Warn tokens</T>
                  </span>
                  <Input
                    type="number"
                    min={10000}
                    step={10000}
                    value={warnContextTokens}
                    disabled={saving}
                    onChange={(event) => setWarnContextTokens(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Max tokens</T>
                  </span>
                  <Input
                    type="number"
                    min={10000}
                    step={10000}
                    value={maxContextTokens}
                    disabled={saving}
                    onChange={(event) => setMaxContextTokens(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Warn (%)</T>
                  </span>
                  <Input
                    type="number"
                    min={10}
                    max={95}
                    value={warnRatioPercent}
                    disabled={saving}
                    onChange={(event) => setWarnRatioPercent(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Cap (%)</T>
                  </span>
                  <Input
                    type="number"
                    min={20}
                    max={95}
                    value={hardRatioPercent}
                    disabled={saving}
                    onChange={(event) => setHardRatioPercent(event.target.value)}
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Fresh start after idle (hours)</T>
                  </span>
                  <Input
                    type="number"
                    min={0}
                    value={idleRotateHours}
                    placeholder={gt`Off`}
                    disabled={saving}
                    onChange={(event) => setIdleRotateHours(event.target.value)}
                  />
                </label>
                <div className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>New tasks start with</T>
                  </span>
                  <RoomSelect<RoomDispatchContextMode>
                    label={gt`New tasks start with`}
                    value={defaultDispatchContext}
                    disabled={saving}
                    options={dispatchContextOptions(gt)}
                    onValueChange={setDefaultDispatchContext}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-foreground">
                <Checkbox
                  checked={rotateOnNewLocalDay}
                  disabled={saving}
                  onCheckedChange={setRotateOnNewLocalDay}
                />
                <span>
                  <T>Start fresh on the first task of each day</T>
                </span>
              </label>
            </div>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="button" size="sm" disabled={saving} onClick={handleSave}>
          <T>Save seat</T>
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}

function RoomWorkflowsCard(props: {
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
}) {
  const workflowsQuery = useEnvironmentQuery(
    roomsEnvironment.listWorkflows({
      environmentId: props.environmentId,
      input: { roomId: props.roomId, limit: 10 },
    }),
  );
  const data = workflowsQuery.data;
  if (!data || !data.available || data.workflows.length === 0) return null;
  return <RoomWorkflowLinks environmentId={props.environmentId} workflows={data.workflows} />;
}

export function RoomWorkflowLinks(props: {
  readonly environmentId: EnvironmentId;
  readonly workflows: ReadonlyArray<
    Pick<
      ProjectRoomWorkflowSummary,
      "workflowRunId" | "workflowName" | "status" | "pausedAt" | "detail" | "pauseReason"
    >
  >;
}) {
  const gt = useGT();

  return (
    <div data-testid="room-workflows-card" className="flex flex-col gap-1">
      <div className="flex items-center gap-1 px-1 text-3xs font-medium text-muted-foreground">
        <WorkflowIcon aria-hidden className="size-3" />
        <T>
          Linked workflows (<Var>{props.workflows.length}</Var>)
        </T>
      </div>
      <div className="flex flex-col gap-1">
        {props.workflows.map((wf) => {
          const isPaused = wf.pausedAt !== null;
          return (
            <Link
              key={wf.workflowRunId}
              to="/workflows"
              search={{ env: props.environmentId, run: wf.workflowRunId, detail: "run" }}
              className="block min-w-0 rounded-md border border-border/70 bg-muted/25 px-2 py-1.5 text-xs hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset focus-visible:outline-none"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                  {wf.workflowName}
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded px-1 py-px text-3xs font-medium",
                    wf.status === "failed"
                      ? "bg-destructive/15 text-destructive"
                      : isPaused
                        ? "bg-warning/20 text-warning-foreground"
                        : wf.status === "completed"
                          ? "bg-success/15 text-success-foreground"
                          : "bg-primary/15 text-primary",
                  )}
                >
                  {isPaused ? gt`paused` : (wf.status ?? gt`unknown`)}
                </span>
                <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              </div>
              {wf.pauseReason || wf.detail ? (
                <p className="mt-0.5 line-clamp-2 text-2xs text-muted-foreground">
                  {wf.pauseReason ?? wf.detail}
                </p>
              ) : null}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function SeatNotice(props: {
  readonly seat: ProjectRoomSeatView;
  readonly isLead: boolean;
  readonly panelRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
  readonly failed?: boolean;
}) {
  const { seat, isLead, failed = false } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const openSeat = trigger((intent) => {
    openSideThread({
      threadRef: scopeThreadRef(seat.environmentId, seat.threadId),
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
    <button
      type="button"
      onClick={openSeat.onClick}
      className={cn(
        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1 text-left text-xs",
        failed
          ? "border-destructive/30 bg-destructive/5 hover:bg-destructive/10"
          : "border-border bg-muted/30 hover:bg-muted/60",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className={cn("truncate font-medium", isLead && "text-primary dark:text-info-foreground")}
        >
          @{seat.name || seat.handle}
        </span>
        {isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
      </span>
      <span
        className={cn("shrink-0 text-2xs", failed ? "text-destructive" : "text-muted-foreground")}
      >
        {stateBadgeText(seat, gt)}
      </span>
    </button>
  );
}

type PanelRef = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

function TaskLink({
  task,
  host,
  environmentId,
  environmentLabel,
}: {
  task: TaskboardTask;
  host: EnvironmentId;
  environmentId?: EnvironmentId | undefined;
  environmentLabel?: string | undefined;
}) {
  const navigate = useNavigate();
  const targetEnv = environmentId ?? host;
  const showEnv = targetEnv !== host || Boolean(environmentLabel);
  return (
    <button
      type="button"
      className="flex w-full min-w-0 items-baseline gap-1 text-left text-xs font-medium hover:underline"
      onClick={() => void navigate({ to: "/board", search: { env: targetEnv, taskId: task.id } })}
    >
      <span className="shrink-0 text-primary tabular-nums">#{task.id}</span>
      {showEnv ? (
        <span className="shrink-0 rounded bg-muted px-1 py-px text-3xs font-normal text-muted-foreground">
          {environmentLabel ?? targetEnv}
        </span>
      ) : null}
      <span className="line-clamp-2 min-w-0 break-all">{task.title}</span>
    </button>
  );
}

// Only inspect the already-open thread. Other seats must not pull in their timelines.
function useCurrentStep(ref: PanelRef) {
  const shell = useQuietThreadShell(ref);
  const active = shell?.runtime?.activeRunId;
  const outline = useThreadOutline(active ? ref : null)?.projection;
  if (!active || !outline) return null;
  const list = findLatestTaskList(outline);
  if (!list || list.status === "completed" || (list.reportedByRunId ?? list.runId) !== active)
    return null;
  const i = list.steps.findIndex((s) => s.status === "running");
  return i < 0 ? null : (
    <div className="line-clamp-2 text-2xs break-words text-foreground/90">
      <span className="text-muted-foreground tabular-nums">
        {i + 1}/{list.steps.length}
      </span>{" "}
      {list.steps[i]?.text}
    </div>
  );
}

function WorkToggle({
  count,
  expanded,
  toggle,
}: {
  count: number;
  expanded: boolean;
  toggle: () => void;
}) {
  const gt = useGT();
  return count > 2 ? (
    <button
      type="button"
      className="text-2xs text-muted-foreground hover:text-foreground"
      onClick={toggle}
      aria-expanded={expanded}
    >
      {expanded ? gt`Show less` : gt`Show more`}
      {!expanded ? " (+" + (count - 2) + ")" : null}
    </button>
  ) : null;
}
function WorkDetails({
  tasks,
  host,
  taskEnvironmentId,
  taskEnvironmentLabel,
  step,
  viewer,
}: {
  tasks: readonly TaskboardTask[];
  host: EnvironmentId;
  taskEnvironmentId?: EnvironmentId | undefined;
  taskEnvironmentLabel?: string | undefined;
  step: React.ReactNode;
  viewer: PanelRef | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const resolve = useMessages();
  const children = useThreadOutline(tasks.length ? viewer : null)?.projection.subagents;
  const next = tasks.length === 1 ? tasks[0]?.nextStep?.trim() : null;
  const ownerEnv = taskEnvironmentId ?? host;
  return (
    <>
      {(expanded ? tasks : tasks.slice(0, 2)).map((task) => {
        const child = children?.findLast(
          (c) =>
            c.taskboardTaskId === task.id &&
            c.taskboardEnvironmentId === ownerEnv &&
            c.remoteChild &&
            c.result === null &&
            (c.status === "pending" || c.status === "running" || c.status === "waiting"),
        );
        return (
          <div key={taskCompositeKey(ownerEnv, task.id)} className="min-w-0">
            <TaskLink
              task={task}
              host={host}
              environmentId={ownerEnv}
              environmentLabel={ownerEnv !== host ? taskEnvironmentLabel : undefined}
            />
            {child?.remoteChild ? (
              <div className="line-clamp-2 break-words text-2xs text-muted-foreground">
                {child.remoteChild.label} ·{" "}
                {remoteWorkLabel(
                  { status: child.remoteChild.waitingForInput ? "waiting" : child.status },
                  resolve,
                )}
                {child.progress ? " · " + child.progress : null}
              </div>
            ) : null}
          </div>
        );
      })}
      <WorkToggle count={tasks.length} expanded={expanded} toggle={() => setExpanded(!expanded)} />
      {step}
      {next && !step ? (
        <div className="truncate text-2xs text-muted-foreground">
          <T>Next step</T> · {next}
        </div>
      ) : null}
    </>
  );
}

function SessionWork({ panelRef, tasks }: { panelRef: PanelRef; tasks: readonly TaskboardTask[] }) {
  const step = useCurrentStep(panelRef);
  const doing = tasks.filter((t) => t.status === "doing");
  if (!doing.length && !step) return null;
  return (
    <section className="space-y-1 px-3 py-2">
      <h3 className="text-2xs font-medium text-muted-foreground">
        <T context="current work in the thread sidebar">In progress</T>
      </h3>
      <WorkDetails viewer={panelRef} tasks={doing} host={panelRef.environmentId} step={step} />
    </section>
  );
}

function useSeatTrigger(panelRef: PanelRef) {
  const trigger = useSideThreadTrigger();
  const navigate = useNavigate();
  return (seat: ProjectRoomSeatView) =>
    trigger((intent) =>
      openSideThread({
        threadRef: scopeThreadRef(seat.environmentId, seat.threadId),
        panelRef,
        intent,
        navigate: (ref) =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(ref),
          }),
      }),
    );
}

function useOpenRoomTarget(panelRef: PanelRef) {
  const navigate = useNavigate();
  return (targetRef: PanelRef, openSubagentsPanel = false) => {
    openSideThread({
      threadRef: targetRef,
      panelRef,
      intent: "panel",
      navigate: (ref) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        }),
    });
    if (openSubagentsPanel) {
      useRightPanelStore.getState().open(targetRef, "subagents");
    }
  };
}

function RoomWork({
  seats,
  panelRef,
}: {
  seats: readonly ProjectRoomSeatView[];
  panelRef: PanelRef;
}) {
  const snapshot = useAtomValue(taskboardEnvironment.snapshot(panelRef.environmentId));
  const work = selectRoomWork(
    seats,
    AsyncResult.getOrElse(snapshot, () => null)?.tasks ?? [],
    panelRef,
  );
  const [expanded, setExpanded] = useState(false);
  const step = useCurrentStep(panelRef);
  const seatTrigger = useSeatTrigger(panelRef);
  const gt = useGT();
  if (!work.length) return null;
  return (
    <section className="space-y-1.5 px-1">
      <h3 className="flex items-center gap-1.5 text-2xs font-medium text-foreground">
        <ClipboardListIcon aria-hidden className="size-3.5 text-primary" />
        <T context="current work in the thread sidebar">In progress</T>
      </h3>
      {(expanded ? work : work.slice(0, 2)).map(({ seat, live, tasks }) => {
        const current =
          seat.environmentId === panelRef.environmentId && seat.threadId === panelRef.threadId;
        const open = seatTrigger(seat);
        return (
          <div
            key={seat.seatId}
            className={cn(
              "min-w-0 space-y-0.5 border-l-2 pl-2",
              live ? "border-primary/60" : "border-border",
            )}
          >
            <button
              type="button"
              {...open}
              className="flex w-full items-center gap-1 text-left text-2xs text-muted-foreground hover:text-foreground"
            >
              <span className="min-w-0 flex-1 truncate">
                @{seat.name || seat.handle}
                {seat.environmentLabel ? " · " + seat.environmentLabel : ""}
              </span>
              <span className="shrink-0">
                {seat.environmentStatus === "offline"
                  ? gt`Offline`
                  : seat.environmentStatus === "connecting"
                    ? gt`Connecting`
                    : stateBadgeText(seat, gt)}
              </span>
            </button>
            <WorkDetails
              tasks={tasks}
              host={panelRef.environmentId}
              viewer={current ? panelRef : null}
              step={live && current ? step : null}
            />
            {!tasks.length && !(current && step) ? (
              <div className="truncate text-xs">
                {seat.activeStepSummary || seat.threadTitle || seat.activeRunSummary}
              </div>
            ) : null}
          </div>
        );
      })}
      <WorkToggle count={work.length} expanded={expanded} toggle={() => setExpanded(!expanded)} />
    </section>
  );
}

export function RoomInboxCard(props: {
  readonly sessionTasks?: readonly TaskboardTask[];
  readonly unconfirmedHandles?: readonly string[];
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const seatTrigger = useSeatTrigger({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const openRoomTarget = useOpenRoomTarget({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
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
  const [historyRoom, setHistoryRoom] = useState<RoomId | null>(null);
  const [seatList, setSeatList] = useState<{ roomId: RoomId; open: boolean } | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [handoffCardSeatId, setHandoffCardSeatId] = useState<string | null>(null);
  const [editingSeatId, setEditingSeatId] = useState<string | null>(null);

  const detail = sub.data?.detail ?? null;
  const seatActions = useRoomSeatActions(props.environmentId, detail?.room.id ?? null);
  const fallbackUnconfirmedAtom = roomUnconfirmedHandlesFor(
    props.environmentId,
    (detail?.room.id ?? "__none__") as RoomId,
  );
  const storedUnconfirmed = useAtomValue(fallbackUnconfirmedAtom);
  const unconfirmedHandles = extractUnconfirmedHandles({
    unconfirmedHandles: [...(props.unconfirmedHandles ?? []), ...storedUnconfirmed],
  });
  if (detail === null)
    return props.sessionTasks && sub.data ? (
      <SessionWork panelRef={props} tasks={props.sessionTasks} />
    ) : null;

  const panelRef = { environmentId: props.environmentId, threadId: props.threadId };
  const sortedSeats = sortRoomSeatsByPriority(detail.seats);
  const liveActivity = selectRoomLiveActivity(sortedSeats);
  const showHistory = historyRoom === detail.room.id;
  const showSeats =
    seatList?.roomId === detail.room.id
      ? seatList.open
      : liveActivity.active.length === 0 ||
        sortedSeats.some(
          (s) => s.contextWatermark?.level === "warn" || s.contextWatermark?.level === "urgent",
        );
  const failedSeats = selectFailedSeats(sortedSeats);
  const stoppedSeats = selectStoppedSeats(sortedSeats);
  const summaryFilter = buildLeadSummaryFilter(detail);
  const summaryCards = selectTurnSummaryCards(detail.entries, 10, summaryFilter);
  const maxDisplayedSummarySeq = summaryCards.reduce(
    (max, entry) => (entry.seq > max ? entry.seq : max),
    detail.room.ownerLastReadSeq,
  );
  const unreadSummaries = countOwnerUnreadSummaries(
    summaryCards,
    detail.room.ownerLastReadSeq,
    summaryFilter,
  );
  const pendingCount = detail.pendingRequests.length;

  const handoffCardSeat =
    handoffCardSeatId === null
      ? null
      : (detail.seats.find((seat) => seat.seatId === handoffCardSeatId) ?? null);
  const editingSeat =
    editingSeatId === null
      ? null
      : (detail.seats.find((seat) => seat.seatId === editingSeatId) ?? null);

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
          {showHistory && !collapsed && unreadSummaries > 0 ? (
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
          {detail.pendingRequests.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="px-1 text-3xs font-medium text-warning-foreground">
                <T>Waiting for me</T>
              </div>
              {detail.pendingRequests.map((requestRef) => {
                const reqSeat = detail.seats.find(
                  (seat) =>
                    seat.environmentId === requestRef.environmentId &&
                    seat.threadId === requestRef.threadId,
                );
                const isLeadRequest = reqSeat
                  ? isLeadRoomSeat(reqSeat, detail.room.leadSeatId)
                  : requestRef.threadId === detail.room.leadThreadId;
                return (
                  <PendingRequestItem
                    key={`${requestRef.environmentId}:${requestRef.threadId}:${requestRef.requestId}`}
                    requestRef={requestRef}
                    panelRef={panelRef}
                    operateDenied={operateDenied}
                    isLead={isLeadRequest}
                  />
                );
              })}
            </div>
          ) : null}

          {failedSeats.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1 px-1 text-3xs font-medium text-destructive">
                <AlertTriangleIcon aria-hidden className="size-3" />
                <T>Blocked or failed</T>
              </div>
              {failedSeats.map((seat) => (
                <SeatNotice
                  key={seat.seatId}
                  seat={seat}
                  isLead={isLeadRoomSeat(seat, detail.room.leadSeatId)}
                  panelRef={panelRef}
                  failed
                />
              ))}
            </div>
          ) : null}

          {stoppedSeats.length > 0 ? (
            <div className="flex flex-col gap-1">
              <div className="px-1 text-3xs font-medium text-muted-foreground">
                <T context="room seats whose run the user stopped">Stopped</T>
              </div>
              {stoppedSeats.map((seat) => (
                <SeatNotice
                  key={seat.seatId}
                  seat={seat}
                  isLead={isLeadRoomSeat(seat, detail.room.leadSeatId)}
                  panelRef={panelRef}
                />
              ))}
            </div>
          ) : null}

          {unconfirmedHandles.length > 0 ? (
            <div
              role="status"
              data-testid="room-unconfirmed-delivery-banner"
              className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-2xs text-warning-foreground"
            >
              <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <p className="min-w-0 leading-relaxed">
                <T>
                  Delivery unconfirmed for{" "}
                  <Var>{unconfirmedHandles.map((h) => `@${h}`).join(", ")}</Var>. Paused. Verify
                  receipt before resending.
                </T>
              </p>
            </div>
          ) : null}

          {detail.room.pausedAt == null && detail.room.archivedAt == null ? (
            <RoomWork key={detail.room.id} seats={sortedSeats} panelRef={panelRef} />
          ) : null}
          <RoomWhiteboard
            environmentId={props.environmentId}
            room={detail.room}
            canOperate={!operateDenied}
          />

          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              aria-expanded={showSeats}
              onClick={() => setSeatList({ roomId: detail.room.id, open: !showSeats })}
              className="flex items-center gap-1 px-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
            >
              <ChevronRightIcon aria-hidden className={cn("size-3", showSeats && "rotate-90")} />
              <T>
                Seats (<Var>{sortedSeats.length}</Var>)
              </T>
            </button>
            {showSeats &&
              sortedSeats.map((seat) => {
                const openSeat = seatTrigger(seat);
                const watermarkLabel = contextUsageLabel(seat.contextWatermark, gt);
                const watermarkLevel = seat.contextWatermark?.level ?? "ok";
                const isOffline = seat.environmentStatus === "offline";
                const isConnecting = seat.environmentStatus === "connecting";
                const subCount = seat.activeSubagentCount ?? 0;
                const isLead = isLeadRoomSeat(seat, detail.room.leadSeatId);
                const subagentTree = orderSubagentsTree(seat.activeSubagents);
                return (
                  <div key={seat.seatId} className="flex flex-col">
                    <div className="group/seat flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-black/[0.045] dark:hover:bg-white/[0.06]">
                      <ThreadDetailsControl
                        size="sm"
                        variant="ghost"
                        part="row"
                        multiline
                        {...openSeat}
                      >
                        <span
                          aria-hidden
                          className={cn("size-1.5 shrink-0 rounded-full", stateDotClass(seat))}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1 truncate text-xs font-medium text-foreground/90">
                            <span className="truncate">@{seat.name || seat.handle}</span>
                            {isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
                            {subCount > 0 ? (
                              <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1 py-px text-3xs text-muted-foreground tabular-nums">
                                <BotIcon aria-hidden className="size-2.5" />
                                {subCount}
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
                              <span>
                                {gt({
                                  context: "room seat that edits the project folder",
                                })`project folder`}
                              </span>
                            ) : (
                              <span>{gt`read-only`}</span>
                            )}
                            {watermarkLabel ? (
                              <span
                                className={cn(
                                  "rounded px-1 py-px tabular-nums",
                                  seat.contextWatermark?.usageUnknown
                                    ? "bg-muted/70 text-muted-foreground"
                                    : watermarkLevel === "urgent"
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
                          {seat.activeStepSummary ? (
                            <span className="block truncate text-3xs text-muted-foreground">
                              {seat.activeStepSummary}
                            </span>
                          ) : null}
                        </span>
                        {!isOffline && !isConnecting ? (
                          <span className="shrink-0 text-2xs text-muted-foreground">
                            {stateBadgeText(seat, gt)}
                          </span>
                        ) : null}
                      </ThreadDetailsControl>
                      <span
                        className={cn(
                          "flex shrink-0 items-center gap-0.5 transition-opacity",
                          watermarkLevel === "warn" || watermarkLevel === "urgent"
                            ? "opacity-100"
                            : "opacity-0 group-hover/seat:opacity-100 focus-within:opacity-100",
                        )}
                      >
                        <Menu>
                          <MenuTrigger
                            render={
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
                                aria-label={gt`Seat actions for ${{ name: seat.name || seat.handle }}`}
                              />
                            }
                          >
                            <MoreHorizontalIcon aria-hidden className="size-3" />
                          </MenuTrigger>
                          <MenuPopup align="end">
                            <MenuItem onClick={() => setHandoffCardSeatId(seat.seatId)}>
                              <ClipboardListIcon aria-hidden className="size-3.5" />
                              <span>
                                <T>Edit handoff card</T>
                              </span>
                            </MenuItem>
                            {!operateDenied ? (
                              <>
                                <MenuItem onClick={() => setEditingSeatId(seat.seatId)}>
                                  <PencilIcon aria-hidden className="size-3.5" />
                                  <span>
                                    <T>Edit seat</T>
                                  </span>
                                </MenuItem>
                                <MenuSeparator />
                                <MenuItem
                                  disabled={seatActions.busySeatId !== null || isOffline}
                                  onClick={() => void seatActions.handoff(seat, "handoff")}
                                >
                                  <RefreshCwIcon aria-hidden className="size-3.5" />
                                  <span>
                                    <T>Handoff with card…</T>
                                  </span>
                                </MenuItem>
                                <MenuItem
                                  disabled={seatActions.busySeatId !== null || isOffline}
                                  onClick={() => void seatActions.handoff(seat, "clean")}
                                >
                                  <RotateCcwIcon aria-hidden className="size-3.5" />
                                  <span>
                                    <T>Clean start…</T>
                                  </span>
                                </MenuItem>
                                {seat.role !== "lead" ? (
                                  <>
                                    <MenuSeparator />
                                    <MenuItem
                                      variant="destructive"
                                      disabled={seatActions.busySeatId !== null}
                                      onClick={() => void seatActions.remove(seat)}
                                    >
                                      <XIcon aria-hidden className="size-3.5" />
                                      <span>
                                        <T>Remove seat…</T>
                                      </span>
                                    </MenuItem>
                                  </>
                                ) : null}
                              </>
                            ) : null}
                          </MenuPopup>
                        </Menu>
                      </span>
                    </div>
                    {subagentTree.length > 0 ? (
                      <div className="ml-4 flex flex-col gap-0.5 border-l border-border/70 pl-2 pb-1">
                        {subagentTree.map(({ subagent, depth }) => {
                          const targetRef = subagent.threadId
                            ? scopeThreadRef(subagent.environmentId, subagent.threadId)
                            : scopeThreadRef(seat.environmentId, seat.threadId);
                          return (
                            <button
                              key={subagent.id}
                              type="button"
                              onClick={() => openRoomTarget(targetRef, !subagent.threadId)}
                              style={{ paddingInlineStart: `${depth * 0.5}rem` }}
                              className="flex min-w-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left text-3xs text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                            >
                              {subagent.role === "command" ? (
                                <TerminalIcon aria-hidden className="size-2.5 shrink-0" />
                              ) : subagent.isRemote ? (
                                <GlobeIcon aria-hidden className="size-2.5 shrink-0" />
                              ) : (
                                <BotIcon aria-hidden className="size-2.5 shrink-0" />
                              )}
                              <span
                                className={cn(
                                  "min-w-0 flex-1 truncate",
                                  subagent.waitingForOwner && "font-medium text-warning-foreground",
                                )}
                              >
                                {subagent.title || subagent.role}
                              </span>
                              {subagent.waitingForOwner ? (
                                <span className="shrink-0 text-warning-foreground">
                                  {subagent.requestKind === "user_input"
                                    ? gt`Needs answer`
                                    : gt`Needs approval`}
                                </span>
                              ) : subagent.stepSummary ? (
                                <span className="max-w-24 shrink-0 truncate">
                                  {subagent.stepSummary}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
          </div>

          <RoomWorkflowsCard environmentId={props.environmentId} roomId={detail.room.id} />

          {summaryCards.length > 0 ? (
            <div className="flex flex-col gap-1">
              <button
                type="button"
                aria-expanded={showHistory}
                onClick={() => setHistoryRoom(showHistory ? null : detail.room.id)}
                className="flex items-center gap-1 px-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
              >
                <ChevronRightIcon
                  aria-hidden
                  className={cn("size-3", showHistory && "rotate-90")}
                />
                <T>Recent activity</T>
                {unreadSummaries > 0 ? (
                  <span aria-hidden className="size-1.5 rounded-full bg-primary" />
                ) : null}
                <span className="tabular-nums">{summaryCards.length}</span>
              </button>
              {showHistory &&
                summaryCards.map((entry) => {
                  const sourceSeat =
                    entry.sourceThreadId === null
                      ? undefined
                      : detail.seats.find((seat) => seat.threadId === entry.sourceThreadId);
                  return (
                    <TurnSummaryRow
                      key={entry.id}
                      isLead={
                        sourceSeat
                          ? isLeadRoomSeat(sourceSeat, detail.room.leadSeatId)
                          : entry.fromSeatId === detail.room.leadSeatId
                      }
                      entry={entry}
                      unread={entry.seq > detail.room.ownerLastReadSeq}
                      sourceEnvironmentId={
                        entry.sourceEnvironmentId ??
                        sourceSeat?.environmentId ??
                        props.environmentId
                      }
                      panelRef={panelRef}
                    />
                  );
                })}
            </div>
          ) : null}
        </div>
      )}

      <Dialog
        open={handoffCardSeat !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setHandoffCardSeatId(null);
        }}
      >
        {handoffCardSeat ? (
          <SeatHandoffCardForm
            key={handoffCardSeat.seatId}
            environmentId={props.environmentId}
            roomId={detail.room.id}
            seat={handoffCardSeat}
            disabled={operateDenied}
            onClose={() => setHandoffCardSeatId(null)}
          />
        ) : null}
      </Dialog>

      <Dialog
        open={editingSeat !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEditingSeatId(null);
        }}
      >
        {editingSeat ? (
          <EditSeatForm
            key={editingSeat.seatId}
            environmentId={props.environmentId}
            roomId={detail.room.id}
            seat={editingSeat}
            onClose={() => setEditingSeatId(null)}
          />
        ) : null}
      </Dialog>
    </section>
  );
}
