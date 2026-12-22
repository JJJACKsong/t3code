import type { EnvironmentId, ProjectRoomSnapshot, ThreadId } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import {
  ArrowLeftIcon,
  MessageSquareIcon,
  PauseIcon,
  PlayIcon,
  SettingsIcon,
  TerminalSquareIcon,
} from "lucide-react";
import { useState } from "react";

import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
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
  const pauseRoom = useAtomCommand(roomsEnvironment.pauseRoom, { reportFailure: true });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });
  const [settingsOpen, setSettingsOpen] = useState(false);

  const isLeadThread = detail.room.leadThreadId === activeThreadId;
  const isPaused = detail.room.pausedAt != null;
  const leadSeat = detail.seats.find((seat) => seat.seatId === detail.room.leadSeatId) ?? null;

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
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!canOperate}
            onClick={() => {
              if (isPaused) {
                void resumeRoom({ environmentId, input: { roomId: detail.room.id } });
              } else {
                void pauseRoom({ environmentId, input: { roomId: detail.room.id } });
              }
            }}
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
