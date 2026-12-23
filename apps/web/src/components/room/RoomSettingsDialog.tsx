import {
  ROOM_AUTO_PRODUCTION_PRESET,
  ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
  ROOM_DEFAULT_WARN_CONTEXT_TOKENS,
  ROOM_HARD_CONTEXT_RATIO,
  ROOM_WARN_CONTEXT_RATIO,
  type EnvironmentId,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
  type RoomDispatchContextMode,
  type RoomPreset,
  type RoomWakePolicy,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PauseIcon, PlayIcon, RefreshCwIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { roomsEnvironment } from "../../state/rooms";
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
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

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
  const pauseRoom = useAtomCommand(roomsEnvironment.pauseRoom, { reportFailure: true });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });
  const handoffSeat = useAtomCommand(roomsEnvironment.handoffSeat, { reportFailure: true });

  const leadSeat = detail.seats.find((seat) => seat.seatId === detail.room.leadSeatId) ?? null;
  const currentPolicy = detail.room.contextPolicy ?? null;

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
  const [pauseReason, setPauseReason] = useState(detail.room.pauseReason ?? "");
  const [busy, setBusy] = useState(false);

  const isPaused = detail.room.pausedAt != null;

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

  const handleTogglePause = () => {
    setBusy(true);
    if (isPaused) {
      void resumeRoom({ environmentId, input: { roomId: detail.room.id } }).then((result) => {
        setBusy(false);
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Failed to resume room` });
          return;
        }
        toastManager.add({ type: "info", title: gt`Room resumed` });
      });
    } else {
      void pauseRoom({
        environmentId,
        input: {
          roomId: detail.room.id,
          ...(pauseReason.trim().length > 0 ? { reason: pauseReason.trim() } : {}),
        },
      }).then((result) => {
        setBusy(false);
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Failed to pause room` });
          return;
        }
        toastManager.add({ type: "info", title: gt`Room paused` });
      });
    }
  };

  const handleManualHandoff = (seat: ProjectRoomSeatView, contextMode: "handoff" | "clean") => {
    setBusy(true);
    void handoffSeat({
      environmentId,
      input: {
        roomId: detail.room.id,
        seatId: seat.seatId,
        contextMode,
      },
    }).then((result) => {
      setBusy(false);
      if (result._tag === "Failure") {
        toastManager.add({ type: "error", title: gt`Failed to hand off seat` });
        return;
      }
      const status = result.value.status;
      const seatLabel = seat.name || seat.handle;
      toastManager.add({
        type: "info",
        title:
          status === "completed"
            ? contextMode === "clean"
              ? gt`Clean session started for @${{ name: seatLabel }}`
              : gt`Handoff completed for @${{ name: seatLabel }}`
            : status === "started"
              ? gt`Handoff started for @${{ name: seatLabel }}`
              : gt`Handoff queued for @${{ name: seatLabel }}`,
      });
    });
  };

  return (
    <DialogPopup className="max-w-xl">
      <DialogHeader>
        <DialogTitle>
          <T>Room settings</T>
        </DialogTitle>
        <DialogDescription>
          <T>Configure room rules, presets, context rotation limits, pause state, and handoffs.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                {isPaused ? <T>Room is paused</T> : <T>Pause room</T>}
              </span>
              <Button
                type="button"
                size="xs"
                variant={isPaused ? "default" : "outline"}
                disabled={disabled || busy}
                onClick={handleTogglePause}
              >
                {isPaused ? (
                  <>
                    <PlayIcon aria-hidden className="size-3" />
                    <T>Resume</T>
                  </>
                ) : (
                  <>
                    <PauseIcon aria-hidden className="size-3" />
                    <T>Pause</T>
                  </>
                )}
              </Button>
            </div>
            {!isPaused ? (
              <Input
                value={pauseReason}
                onChange={(event) => setPauseReason(event.target.value)}
                placeholder={gt`Optional pause reason`}
              />
            ) : detail.room.pauseReason ? (
              <p className="text-xs text-muted-foreground">{detail.room.pauseReason}</p>
            ) : null}
          </div>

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
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="xs"
                variant={preset === "standard" ? "secondary" : "outline"}
                disabled={disabled || busy}
                onClick={() => handleApplyPreset("standard")}
              >
                <T>Standard</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={preset === "auto_production" ? "secondary" : "outline"}
                disabled={disabled || busy}
                onClick={() => handleApplyPreset("auto_production")}
              >
                <T>Auto production</T>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Wake policy</T>
              </span>
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                value={wakePolicy}
                disabled={disabled || busy}
                onChange={(event) => setWakePolicy(event.target.value as RoomWakePolicy)}
              >
                <option value="human_only">{gt`Human only`}</option>
                <option value="bench_only">{gt`Bench seats only`}</option>
                <option value="assisted">{gt`Assisted`}</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Relay hop limit</T>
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

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-foreground">
                <T>Default dispatch context</T>
              </span>
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                value={defaultDispatchContext}
                disabled={disabled || busy}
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

          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={leadLetCook}
                disabled={disabled || busy}
                onChange={(event) => setLeadLetCook(event.target.checked)}
                className="size-3.5 rounded border border-input"
              />
              <span>
                <T>Do not disturb room lead (letCook)</T>
              </span>
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={rotateOnNewLocalDay}
                disabled={disabled || busy}
                onChange={(event) => setRotateOnNewLocalDay(event.target.checked)}
                className="size-3.5 rounded border border-input"
              />
              <span>
                <T>Rotate context on first task of a new local day</T>
              </span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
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
                <T>Idle rotate (h)</T>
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

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">
              <T>Manual seat handoff</T>
            </span>
            <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
              {detail.seats.map((seat) => (
                <div
                  key={seat.seatId}
                  className="flex items-center justify-between gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1 truncate">
                    <span className="font-medium">@{seat.name || seat.handle}</span>
                    <span className="ml-1.5 text-2xs text-muted-foreground">
                      G{seat.contextGeneration ?? 1}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={disabled || busy}
                      onClick={() => handleManualHandoff(seat, "handoff")}
                    >
                      <RefreshCwIcon aria-hidden className="size-3" />
                      <T>Handoff card</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={disabled || busy}
                      onClick={() => handleManualHandoff(seat, "clean")}
                    >
                      <RotateCcwIcon aria-hidden className="size-3" />
                      <T>Clean start</T>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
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
