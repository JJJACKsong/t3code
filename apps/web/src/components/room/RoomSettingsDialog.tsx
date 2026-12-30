import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { buildThreadRouteParams } from "~/threadRoutes";
import { forgetThreadTab } from "../threadTabs.logic";
import {
  ROOM_AUTO_PRODUCTION_PRESET,
  ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
  ROOM_DEFAULT_WARN_CONTEXT_TOKENS,
  ROOM_HARD_CONTEXT_RATIO,
  ROOM_WARN_CONTEXT_RATIO,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
  type RoomDispatchContextMode,
  type RoomPreset,
  type RoomWakePolicy,
} from "@t3tools/contracts/room";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useVisibleThreadShells } from "../../state/entities";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { taskboardEnvironment } from "~/taskboard/taskboardAtoms";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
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
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { dispatchContextOptions, RoomSelect } from "./RoomSelect";

const HOUR_MS = 60 * 60 * 1000;

function inferRoomPreset(
  detail: ProjectRoomSnapshot,
  leadSeat: ProjectRoomSeatView | null,
): RoomPreset {
  if (
    detail.room.wakePolicy === ROOM_AUTO_PRODUCTION_PRESET.wakePolicy &&
    detail.room.hopBudgetPerHumanTurn >= ROOM_AUTO_PRODUCTION_PRESET.hopBudgetPerHumanTurn &&
    (leadSeat?.letCook ?? true) === ROOM_AUTO_PRODUCTION_PRESET.leadLetCook
  ) {
    return "auto_production";
  }
  return "standard";
}

function DirectorTransfer({
  environmentId,
  detail,
  onDone,
  busy,
  setBusy,
}: {
  environmentId: EnvironmentId;
  detail: ProjectRoomSnapshot;
  onDone: () => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { room, seats } = detail;
  const lead = seats.find((seat) => seat.seatId === room.leadSeatId);
  const options = useVisibleThreadShells(true)
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.projectId === room.projectId &&
        thread.lineage.parentThreadId === null &&
        thread.worktreePath === lead?.worktreePath &&
        !seats.some((seat) => seat.threadId === thread.id && seat.environmentId === environmentId),
    )
    .map((thread) => ({ value: thread.id, label: thread.title + " · " + thread.id.slice(-6) }));
  const [selected, setSelected] = useState("");
  const target = options.find((option) => option.value === selected);
  const update = useAtomCommand(roomsEnvironment.updateSeat, { reportFailure: true });
  const board = useAtomValue(taskboardEnvironment.snapshot(environmentId));
  const cards = AsyncResult.getOrElse(board, () => null)?.tasks.filter(
    (task) => task.currentThreadId === room.leadThreadId && task.status !== "done",
  );
  if (!lead) return null;
  const transfer = () => {
    if (!target || busy) return;
    setBusy(true);
    void update({
      environmentId,
      input: {
        roomId: room.id,
        seatId: lead.seatId,
        takeover: {
          expectedDirectoryVersion: room.directoryVersion,
          expectedThreadId: room.leadThreadId,
          threadId: target.value,
        },
      },
    }).then((result) => {
      setBusy(false);
      if (result._tag === "Failure") return;
      if (result.value.room.leadThreadId !== target.value) {
        toastManager.add({
          type: "error",
          title: gt`Update the room server before transferring control`,
        });
        return;
      }
      toastManager.add({ type: "info", title: gt`Director transferred` });
      forgetThreadTab(scopedThreadKey({ environmentId, threadId: room.leadThreadId }));
      onDone();
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams({ environmentId, threadId: target.value }),
      });
    });
  };
  return (
    <div className="space-y-2 rounded-md border p-3 text-xs">
      <div className="font-medium">{lead.threadTitle}</div>
      <p className="text-muted-foreground">
        <T>
          Choose an idle conversation in this workspace. Its Director takes over locally claimed
          open tasks. Workers keep running. The former Director loses control.
        </T>
      </p>
      {room.whiteboard && <p className="line-clamp-3 whitespace-pre-wrap">{room.whiteboard}</p>}
      {lead.handoffCard && (
        <p className="line-clamp-3">
          {lead.handoffCard.completedAndDecisions} {lead.handoffCard.inProgressAndBlockers}
        </p>
      )}
      {cards?.slice(0, 5).map((task) => (
        <div key={task.id} className="truncate">
          #{task.id} {task.title} · {task.status}
        </div>
      ))}
      {lead.pendingRequestCount > 0 && (
        <p>
          <T>Resolve the Director's pending requests first.</T>
        </p>
      )}
      <RoomSelect
        label={gt`New Director`}
        placeholder={
          options.length
            ? gt`Choose a conversation`
            : gt`Create another conversation in this workspace first`
        }
        options={options}
        value={target?.value ?? ""}
        onValueChange={setSelected}
        disabled={busy || !options.length}
      />
      <Button
        size="sm"
        type="button"
        disabled={busy || !target || lead.pendingRequestCount > 0}
        onClick={transfer}
      >
        <T>Confirm transfer</T>
      </Button>
    </div>
  );
}

function RoomSettingsForm(props: {
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly detail: ProjectRoomSnapshot;
  readonly disabled: boolean;
}) {
  const { onOpenChange, environmentId, detail, disabled } = props;
  const gt = useGT();
  const updateRoom = useAtomCommand(roomsEnvironment.updateRoom, { reportFailure: true });
  const updateSeat = useAtomCommand(roomsEnvironment.updateSeat, { reportFailure: true });

  const leadSeat = detail.seats.find((seat) => seat.seatId === detail.room.leadSeatId) ?? null;
  const currentPolicy = detail.room.contextPolicy ?? null;

  const [transferring, setTransferring] = useState(false);
  const [title, setTitle] = useState(detail.room.title);
  const [rules, setRules] = useState(detail.room.rules);
  const [preset, setPreset] = useState<RoomPreset>(() => inferRoomPreset(detail, leadSeat));
  const [wakePolicy, setWakePolicy] = useState<RoomWakePolicy>(detail.room.wakePolicy);
  const [hopBudget, setHopBudget] = useState(String(detail.room.hopBudgetPerHumanTurn));
  const [leadLetCook, setLeadLetCook] = useState(leadSeat?.letCook ?? true);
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
  const [defaultDispatchContext, setDefaultDispatchContext] = useState<RoomDispatchContextMode>(
    currentPolicy?.defaultDispatchContext ?? "continue",
  );
  const [rotateOnNewLocalDay, setRotateOnNewLocalDay] = useState(
    currentPolicy?.rotateOnNewLocalDay === true,
  );
  const [busy, setBusy] = useState(false);

  const handleApplyPreset = (nextPreset: RoomPreset) => {
    setPreset(nextPreset);
    if (nextPreset === "auto_production") {
      setWakePolicy(ROOM_AUTO_PRODUCTION_PRESET.wakePolicy);
      setHopBudget(String(ROOM_AUTO_PRODUCTION_PRESET.hopBudgetPerHumanTurn));
      setLeadLetCook(ROOM_AUTO_PRODUCTION_PRESET.leadLetCook);
    } else {
      setWakePolicy("bench_only");
      setHopBudget("4");
      setLeadLetCook(true);
    }
  };

  const handleSave = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      toastManager.add({ type: "warning", title: gt`Room title cannot be empty` });
      return;
    }
    setBusy(true);
    const parsedHop = Math.max(0, Number.parseInt(hopBudget, 10) || 0);
    const parsedMaxTokens = Math.max(
      10_000,
      Number.parseInt(maxContextTokens, 10) || ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
    );
    const parsedWarnTokens = Math.min(
      parsedMaxTokens,
      Math.max(10_000, Number.parseInt(warnContextTokens, 10) || ROOM_DEFAULT_WARN_CONTEXT_TOKENS),
    );
    const parsedHardRatio = Math.min(
      0.95,
      Math.max(0.2, (Number.parseFloat(hardRatioPercent) || 70) / 100),
    );
    const parsedWarnRatio = Math.min(
      parsedHardRatio,
      Math.max(0.1, (Number.parseFloat(warnRatioPercent) || 60) / 100),
    );
    const parsedIdleHours = idleRotateHours.trim().length > 0 ? Number(idleRotateHours) : NaN;
    const idleRotateAfterMs =
      Number.isFinite(parsedIdleHours) && parsedIdleHours > 0
        ? Math.round(parsedIdleHours * HOUR_MS)
        : null;

    void updateRoom({
      environmentId,
      input: {
        roomId: detail.room.id,
        title: trimmedTitle,
        rules,
        preset,
        wakePolicy,
        hopBudgetPerHumanTurn: parsedHop,
        contextPolicy: {
          ...currentPolicy,
          maxContextTokens: parsedMaxTokens,
          warnContextTokens: parsedWarnTokens,
          hardContextRatio: parsedHardRatio,
          warnContextRatio: parsedWarnRatio,
          idleRotateAfterMs,
          rotateOnNewLocalDay,
          defaultDispatchContext,
        },
      },
    }).then((updateResult) => {
      if (updateResult._tag === "Failure") {
        setBusy(false);
        toastManager.add({ type: "error", title: gt`Failed to save room settings` });
        return;
      }
      if (leadSeat !== null && leadLetCook !== leadSeat.letCook) {
        void updateSeat({
          environmentId,
          input: {
            roomId: detail.room.id,
            seatId: leadSeat.seatId,
            letCook: leadLetCook,
          },
        }).then((seatResult) => {
          setBusy(false);
          if (seatResult._tag === "Failure") {
            toastManager.add({ type: "error", title: gt`Failed to save room lead protection` });
            return;
          }
          toastManager.add({ type: "info", title: gt`Room settings saved` });
          onOpenChange(false);
        });
        return;
      }
      setBusy(false);
      toastManager.add({ type: "info", title: gt`Room settings saved` });
      onOpenChange(false);
    });
  };

  return (
    <DialogPopup className="max-w-xl">
      <DialogHeader>
        <DialogTitle>
          <T>Room settings</T>
        </DialogTitle>
        <DialogDescription>
          <T>How this room wakes agents and when a seat starts over with a fresh context.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {!disabled && detail.room.archivedAt === null && (
          <div className="mb-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              aria-expanded={transferring}
              onClick={() => setTransferring(!transferring)}
            >
              <T>Change Director</T>
            </Button>
            {transferring && (
              <DirectorTransfer
                key={detail.room.directoryVersion}
                environmentId={environmentId}
                detail={detail}
                busy={busy}
                setBusy={setBusy}
                onDone={() => onOpenChange(false)}
              />
            )}
          </div>
        )}
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Room title</T>
              </span>
              <Input
                value={title}
                disabled={disabled || busy}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Room rules</T>
              </span>
              <Textarea
                rows={3}
                value={rules}
                disabled={disabled || busy}
                placeholder={gt`Shared collaboration rules, approval boundaries, and routing norms`}
                onChange={(event) => setRules(event.target.value)}
              />
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">
              <T>Workflow preset</T>
            </span>
            <ToggleGroup
              aria-label={gt`Workflow preset`}
              variant="segmented"
              value={[preset]}
              disabled={disabled || busy}
              onValueChange={(next) => {
                const selected = next[0];
                if (selected === "standard" || selected === "auto_production") {
                  handleApplyPreset(selected);
                }
              }}
            >
              <Toggle value="standard">
                <T>Standard</T>
              </Toggle>
              <Toggle value="auto_production">
                <T>Auto production</T>
              </Toggle>
            </ToggleGroup>
          </div>

          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Wake policy</T>
              </span>
              <RoomSelect<RoomWakePolicy>
                label={gt`Wake policy`}
                value={wakePolicy}
                disabled={disabled || busy}
                options={[
                  { value: "human_only", label: gt`Human only` },
                  { value: "bench_only", label: gt`Bench seats only` },
                  { value: "assisted", label: gt`Assisted` },
                ]}
                onValueChange={setWakePolicy}
              />
            </div>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Agent handoffs per message</T>
              </span>
              <Input
                type="number"
                min={0}
                max={64}
                value={hopBudget}
                disabled={disabled || busy}
                onChange={(event) => setHopBudget(event.target.value)}
              />
            </label>

            <div className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>New tasks start with</T>
              </span>
              <RoomSelect<RoomDispatchContextMode>
                label={gt`New tasks start with`}
                value={defaultDispatchContext}
                disabled={disabled || busy}
                options={dispatchContextOptions(gt)}
                onValueChange={setDefaultDispatchContext}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label className="flex items-center justify-between gap-3 text-xs text-foreground">
              <span className="flex min-w-0 flex-col">
                <span>
                  <T>Don’t interrupt the lead while it works</T>
                </span>
                <span className="text-2xs text-muted-foreground">
                  <T>Messages wait until the lead finishes its current run.</T>
                </span>
              </span>
              <Switch
                size="sm"
                checked={leadLetCook}
                disabled={disabled || busy}
                onCheckedChange={setLeadLetCook}
                aria-label={gt`Don’t interrupt the lead while it works`}
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground">
              <Checkbox
                checked={rotateOnNewLocalDay}
                disabled={disabled || busy}
                onCheckedChange={setRotateOnNewLocalDay}
              />
              <span>
                <T>Start fresh on the first task of each day</T>
              </span>
            </label>
          </div>

          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-5">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Warn tokens</T>
              </span>
              <Input
                type="number"
                min={10000}
                step={10000}
                value={warnContextTokens}
                disabled={disabled || busy}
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
                disabled={disabled || busy}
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
                disabled={disabled || busy}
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
                disabled={disabled || busy}
                onChange={(event) => setHardRatioPercent(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Fresh start after idle (hours)</T>
              </span>
              <Input
                type="number"
                min={0}
                value={idleRotateHours}
                placeholder={gt`Off`}
                disabled={disabled || busy}
                onChange={(event) => setIdleRotateHours(event.target.value)}
              />
            </label>
          </div>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
          <T>Cancel</T>
        </Button>
        <Button type="button" size="sm" disabled={disabled || busy} onClick={handleSave}>
          <T>Save settings</T>
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}

export function RoomSettingsDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly detail: ProjectRoomSnapshot;
  readonly disabled?: boolean;
}) {
  const { open, onOpenChange, environmentId, detail, disabled = false } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <RoomSettingsForm
          key={detail.room.id}
          onOpenChange={onOpenChange}
          environmentId={environmentId}
          detail={detail}
          disabled={disabled}
        />
      ) : null}
    </Dialog>
  );
}
