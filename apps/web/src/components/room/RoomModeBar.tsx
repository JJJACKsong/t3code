import type { EnvironmentId, ProjectRoomSnapshot, ThreadId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  ArrowLeftIcon,
  MessageSquareIcon,
  OctagonXIcon,
  PauseIcon,
  PlayIcon,
  SettingsIcon,
  TerminalSquareIcon,
} from "lucide-react";
import { useState } from "react";

import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { RoomSettingsDialog } from "./RoomSettingsDialog";

export type RoomLeadViewMode = "chat" | "details";

export function RoomModeBar(props: {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly detail: ProjectRoomSnapshot;
  readonly mode: RoomLeadViewMode;
  readonly onModeChange: (mode: RoomLeadViewMode) => void;
  readonly canOperate: boolean;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
}) {
  const { environmentId, activeThreadId, detail, mode, onModeChange, canOperate, onOpenThread } =
    props;
  const gt = useGT();
  const pauseRoom = useAtomCommand(roomsEnvironment.pauseRoom, { reportFailure: true });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });
  const stopRoom = useAtomCommand(roomsEnvironment.stopRoom, { reportFailure: true });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pausePopoverOpen, setPausePopoverOpen] = useState(false);
  const [pauseReason, setPauseReason] = useState("");
  const [stoppingAll, setStoppingAll] = useState(false);
  const [pausing, setPausing] = useState(false);

  const isLeadThread = detail.room.leadThreadId === activeThreadId;
  const isPaused = detail.room.pausedAt != null;
  const leadSeat = detail.seats.find((seat) => seat.seatId === detail.room.leadSeatId) ?? null;

  const handleConfirmPause = () => {
    if (pausing) return;
    setPausing(true);
    const trimmed = pauseReason.trim();
    void pauseRoom({
      environmentId,
      input: {
        roomId: detail.room.id,
        ...(trimmed.length > 0 ? { reason: trimmed } : {}),
      },
    }).then((result) => {
      setPausing(false);
      if (result._tag === "Success") {
        setPauseReason("");
        setPausePopoverOpen(false);
        toastManager.add({ type: "info", title: gt`Room paused` });
      }
    });
  };

  const handleStopAll = () => {
    if (stoppingAll) return;
    setStoppingAll(true);
    void stopRoom({
      environmentId,
      input: { roomId: detail.room.id },
    }).then((result) => {
      setStoppingAll(false);
      if (result._tag !== "Success") return;
      const value = result.value;
      const interruptedCount = value.interruptedHandles.length;
      const cancelledQueuedCount = (value.results ?? []).reduce(
        (sum, row) => sum + (row.cancelledQueuedCount ?? 0),
        0,
      );
      const cancelledWorkflowCount = value.cancelledWorkflowRunIds?.length ?? 0;
      const failedHandles = (value.results ?? [])
        .filter((row) => row.outcome === "failed" || row.outcome === "unknown")
        .map((row) => `@${row.handle}`);
      const failedWorkflowCount = value.failedWorkflowRunIds?.length ?? 0;
      const summary = gt`Interrupted: ${{ interruptedCount }} · Queued cancelled: ${{ cancelledQueuedCount }} · Workflows cancelled: ${{ cancelledWorkflowCount }}`;
      if (value.allStopped === false || failedHandles.length > 0 || failedWorkflowCount > 0) {
        const failedDetail =
          failedHandles.length > 0
            ? `${summary} · ${gt`Failed: ${{ failed: failedHandles.join(", ") }}`}`
            : summary;
        toastManager.add({
          type: "error",
          title: gt`Emergency stop completed with issues`,
          description: failedDetail,
        });
      } else {
        toastManager.add({
          type: "info",
          title: gt`Room stopped`,
          description: summary,
        });
      }
    });
  };

  if (!isLeadThread) {
    return (
      <div
        data-testid="room-back-to-chat-bar"
        className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-1.5"
      >
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() =>
            onOpenThread({
              environmentId: leadSeat?.environmentId ?? environmentId,
              threadId: detail.room.leadThreadId,
            })
          }
        >
          <ArrowLeftIcon aria-hidden className="size-3.5" />
          <T>Back to room chat</T>
        </Button>
        <span className="truncate text-2xs text-muted-foreground">{detail.room.title}</span>
      </div>
    );
  }

  return (
    <>
      <div
        data-testid="room-mode-bar"
        className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/15 px-3 py-1.5"
      >
        <div className="flex items-center gap-1 rounded-md border border-border bg-background p-0.5">
          <Button
            type="button"
            size="xs"
            variant={mode === "chat" ? "secondary" : "ghost"}
            onClick={() => onModeChange("chat")}
          >
            <MessageSquareIcon aria-hidden className="size-3" />
            <T>Group chat</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant={mode === "details" ? "secondary" : "ghost"}
            onClick={() => onModeChange("details")}
          >
            <TerminalSquareIcon aria-hidden className="size-3" />
            <T>Execution details</T>
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="hidden text-2xs text-muted-foreground sm:inline">
            <T>
              <Var>{detail.seats.length}</Var> seats
            </T>
          </span>
          {isPaused ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={!canOperate}
              onClick={() => void resumeRoom({ environmentId, input: { roomId: detail.room.id } })}
            >
              <PlayIcon aria-hidden className="size-3" />
              <T>Resume</T>
            </Button>
          ) : (
            <Popover open={pausePopoverOpen} onOpenChange={setPausePopoverOpen}>
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={!canOperate}
                    data-testid="room-pause-button"
                  />
                }
              >
                <PauseIcon aria-hidden className="size-3" />
                <T>Pause</T>
              </PopoverTrigger>
              <PopoverPopup align="end" className="w-64">
                <div className="flex flex-col gap-2">
                  <PopoverTitle>
                    <T>Pause new dispatches</T>
                  </PopoverTitle>
                  <p className="text-2xs text-muted-foreground">
                    <T>Blocks new agent wakes while keeping active runs going.</T>
                  </p>
                  <Input
                    value={pauseReason}
                    onChange={(event) => setPauseReason(event.target.value)}
                    placeholder={gt`Optional pause reason`}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        handleConfirmPause();
                      }
                    }}
                  />
                  <div className="flex justify-end gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => setPausePopoverOpen(false)}
                    >
                      <T>Cancel</T>
                    </Button>
                    <Button type="button" size="xs" disabled={pausing} onClick={handleConfirmPause}>
                      <T>Confirm pause</T>
                    </Button>
                  </div>
                </div>
              </PopoverPopup>
            </Popover>
          )}
          <Button
            type="button"
            size="xs"
            variant="destructive-outline"
            disabled={!canOperate || stoppingAll}
            data-testid="room-stop-all-button"
            onClick={handleStopAll}
          >
            <OctagonXIcon aria-hidden className="size-3" />
            <T>Stop all</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={!canOperate}
            onClick={() => setSettingsOpen(true)}
          >
            <SettingsIcon aria-hidden className="size-3.5" />
            <T>Settings</T>
          </Button>
        </div>
      </div>

      <RoomSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        environmentId={environmentId}
        detail={detail}
        disabled={!canOperate}
      />
    </>
  );
}
