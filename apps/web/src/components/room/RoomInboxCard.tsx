import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
  ROOM_DEFAULT_WARN_CONTEXT_TOKENS,
  ROOM_HARD_CONTEXT_RATIO,
  ROOM_WARN_CONTEXT_RATIO,
  type EnvironmentId,
  type ProjectRoomEntry,
  type ProjectRoomPendingRequestRef,
  type ProjectRoomSeatView,
  type ProjectRoomWorkflowSummary,
  type RoomContextPolicy,
  type RoomDispatchContextMode,
  type RoomId,
  type ThreadId,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckCheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  GitBranchIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  UsersIcon,
  WorkflowIcon,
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
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import {
  countOwnerUnreadSummaries,
  formatWatermarkBadge,
  selectAttentionSeats,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
} from "./roomInbox.logic";

const HOUR_MS = 60 * 60 * 1000;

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
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={letCook}
              disabled={saving}
              onChange={(event) => setLetCook(event.target.checked)}
              className="size-3.5 rounded border border-input"
            />
            <span>
              <T>Do not disturb (letCook)</T>
            </span>
          </label>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={useCustomPolicy}
              disabled={saving}
              onChange={(event) => setUseCustomPolicy(event.target.checked)}
              className="size-3.5 rounded border border-input"
            />
            <span>
              <T>Override room context rotation policy</T>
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
                    <T>Idle rotate (h)</T>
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
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Default context</T>
                  </span>
                  <select
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    value={defaultDispatchContext}
                    disabled={saving}
                    onChange={(event) =>
                      setDefaultDispatchContext(event.target.value as RoomDispatchContextMode)
                    }
                  >
                    <option value="continue">{gt`Continue`}</option>
                    <option value="handoff">{gt`Handoff`}</option>
                    <option value="clean">{gt`Clean`}</option>
                  </select>
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={rotateOnNewLocalDay}
                  disabled={saving}
                  onChange={(event) => setRotateOnNewLocalDay(event.target.checked)}
                  className="size-3.5 rounded border border-input"
                />
                <span>
                  <T>Rotate on new local day</T>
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
  const [handoffCardSeatId, setHandoffCardSeatId] = useState<string | null>(null);
  const [editingSeatId, setEditingSeatId] = useState<string | null>(null);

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

  const handoffCardSeat =
    handoffCardSeatId === null
      ? null
      : (detail.seats.find((seat) => seat.seatId === handoffCardSeatId) ?? null);
  const editingSeat =
    editingSeatId === null
      ? null
      : (detail.seats.find((seat) => seat.seatId === editingSeatId) ?? null);

  const triggerSeatHandoff = (seat: ProjectRoomSeatView, contextMode: "handoff" | "clean") => {
    setHandingOffSeatId(seat.seatId);
    void handoffSeat({
      environmentId: props.environmentId,
      input: { roomId: detail.room.id, seatId: seat.seatId, contextMode },
    }).then((result) => {
      setHandingOffSeatId(null);
      if (result._tag === "Success") {
        const seatLabel = seat.name || seat.handle;
        toastManager.add({
          type: "info",
          title:
            contextMode === "clean"
              ? gt`Clean session started for @${{ name: seatLabel }}`
              : gt`Handoff requested for @${{ name: seatLabel }}`,
        });
      }
    });
  };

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
                    </span>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {stateBadgeText(seat.state, gt)}
                    </span>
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
                            <T>Handoff card</T>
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
                              disabled={handingOffSeatId === seat.seatId || isOffline}
                              onClick={() => triggerSeatHandoff(seat, "handoff")}
                            >
                              <RefreshCwIcon aria-hidden className="size-3.5" />
                              <span>
                                <T>Hand off with card</T>
                              </span>
                            </MenuItem>
                            <MenuItem
                              disabled={handingOffSeatId === seat.seatId || isOffline}
                              onClick={() => triggerSeatHandoff(seat, "clean")}
                            >
                              <RotateCcwIcon aria-hidden className="size-3.5" />
                              <span>
                                <T>Clean start</T>
                              </span>
                            </MenuItem>
                            {seat.role !== "lead" ? (
                              <>
                                <MenuSeparator />
                                <MenuItem
                                  variant="destructive"
                                  onClick={() =>
                                    void removeSeat({
                                      environmentId: props.environmentId,
                                      input: { roomId: detail.room.id, seatId: seat.seatId },
                                    })
                                  }
                                >
                                  <XIcon aria-hidden className="size-3.5" />
                                  <span>
                                    <T>Remove seat</T>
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
              );
            })}
          </div>

          <RoomWorkflowsCard environmentId={props.environmentId} roomId={detail.room.id} />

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
