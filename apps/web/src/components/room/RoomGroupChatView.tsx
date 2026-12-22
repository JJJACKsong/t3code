import type {
  EnvironmentId,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FileTextIcon,
  PauseIcon,
  PlayIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { projectRoomTimeline, type RoomTimelineBubbleItem } from "./roomInbox.logic";

const AVATAR_COLOR_CLASSES = [
  "bg-blue-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-cyan-500",
] as const;

function avatarColorClass(handle: string): string {
  let hash = 0;
  for (let i = 0; i < handle.length; i += 1) {
    hash = (hash * 31 + handle.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLOR_CLASSES[hash % AVATAR_COLOR_CLASSES.length]!;
}

function formatBubbleTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function TimelineBubble(props: {
  readonly item: RoomTimelineBubbleItem;
  readonly seat: ProjectRoomSeatView | undefined;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
  readonly fallbackEnvironmentId: EnvironmentId;
}) {
  const { item, seat, onOpenThread, fallbackEnvironmentId } = props;
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const isOwner = item.type === "owner_bubble";
  const displayName = isOwner
    ? gt`You`
    : item.isWorkflow
      ? gt`Workflow`
      : seat?.name || item.fromHandle;

  const canInspectProcess = item.sourceThreadId !== null && !isOwner;

  return (
    <div
      data-testid={isOwner ? "room-chat-owner-bubble" : "room-chat-member-bubble"}
      className={cn("flex w-full gap-2.5", isOwner ? "justify-end" : "justify-start")}
    >
      {!isOwner ? (
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-2xs font-semibold text-white",
            item.isWorkflow ? "bg-muted-foreground" : avatarColorClass(item.fromHandle),
          )}
        >
          {displayName.slice(0, 1).toUpperCase()}
        </span>
      ) : null}

      <div
        className={cn(
          "flex max-w-[78%] min-w-0 flex-col gap-1",
          isOwner ? "items-end" : "items-start",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-1.5 text-2xs text-muted-foreground",
            isOwner ? "flex-row-reverse" : "flex-row",
          )}
        >
          <span className="font-medium text-foreground/80">{displayName}</span>
          {item.toHandles.length > 0 ? (
            <span className="truncate font-mono text-3xs">
              → {item.toHandles.map((h) => `@${h}`).join(" ")}
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums">{formatBubbleTime(item.createdAt)}</span>
        </div>

        <div
          className={cn(
            "rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap",
            isOwner
              ? "rounded-tr-sm bg-primary text-primary-foreground"
              : "rounded-tl-sm border border-border bg-card text-foreground",
          )}
        >
          <div className={cn(!expanded && item.isLong && "line-clamp-5")}>{item.text}</div>
          {item.isLong ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className={cn(
                "mt-1 text-2xs font-medium underline-offset-2 hover:underline",
                isOwner ? "text-primary-foreground/85" : "text-primary",
              )}
            >
              {expanded ? <T>Collapse</T> : <T>Expand</T>}
            </button>
          ) : null}
        </div>

        {item.artifactRefs.length > 0 || canInspectProcess ? (
          <div
            className={cn(
              "flex flex-wrap items-center gap-1.5",
              isOwner ? "justify-end" : "justify-start",
            )}
          >
            {item.artifactRefs.map((ref) => (
              <span
                key={`${item.id}:${ref.path}`}
                aria-label={ref.path}
                className="inline-flex max-w-56 items-center gap-1 truncate rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-3xs text-muted-foreground"
              >
                <FileTextIcon aria-hidden className="size-2.5 shrink-0" />
                <span className="truncate">{ref.label || ref.path}</span>
              </span>
            ))}
            {canInspectProcess ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  onOpenThread({
                    environmentId: seat?.environmentId ?? fallbackEnvironmentId,
                    threadId: item.sourceThreadId!,
                  })
                }
              >
                <ExternalLinkIcon aria-hidden className="size-3" />
                <T>View process</T>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Lightweight WeChat-style room chat timeline rendered inside the lead thread's main pane.
 * Never mounts a second ChatView; clicking "View process" navigates directly to the seat thread.
 */
export function RoomGroupChatView(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: ProjectRoomSnapshot;
  readonly canOperate: boolean;
  readonly bottomInset?: number | undefined;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
}) {
  const { environmentId, detail, canOperate, bottomInset = 0, onOpenThread } = props;
  const gt = useGT();
  const updateRoom = useAtomCommand(roomsEnvironment.updateRoom, { reportFailure: true });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });

  const [boardExpanded, setBoardExpanded] = useState(false);
  const [boardDraft, setBoardDraft] = useState(detail.room.whiteboard);
  const [savingBoard, setSavingBoard] = useState(false);

  const items = projectRoomTimeline(detail.entries);
  const seatById = new Map(detail.seats.map((seat) => [seat.seatId, seat]));
  const isPaused = detail.room.pausedAt != null;
  const whiteboardPreview = detail.room.whiteboard.trim().split("\n")[0] ?? "";

  const handleSaveBoard = async () => {
    setSavingBoard(true);
    try {
      await updateRoom({
        environmentId,
        input: { roomId: detail.room.id, whiteboard: boardDraft },
      });
      setBoardExpanded(false);
    } finally {
      setSavingBoard(false);
    }
  };

  return (
    <div data-testid="room-group-chat-view" className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="shrink-0 border-b border-border bg-muted/20 px-4 py-2">
        <button
          type="button"
          onClick={() => {
            if (!boardExpanded) setBoardDraft(detail.room.whiteboard);
            setBoardExpanded((prev) => !prev);
          }}
          className="flex w-full items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {boardExpanded ? (
            <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
          )}
          <span className="shrink-0 font-medium text-foreground/85">
            <T>Whiteboard</T>
          </span>
          <span className="min-w-0 flex-1 truncate">
            {whiteboardPreview.length > 0 ? whiteboardPreview : gt`No whiteboard notes yet`}
          </span>
        </button>

        {boardExpanded ? (
          <div className="mt-2 flex flex-col gap-2">
            <Textarea
              value={boardDraft}
              onChange={(event) => setBoardDraft(event.target.value)}
              rows={3}
              readOnly={!canOperate}
              placeholder={gt`Shared room goals, decisions, and handoff guidelines`}
            />
            {canOperate ? (
              <div className="flex justify-end gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setBoardExpanded(false)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  type="button"
                  size="xs"
                  disabled={savingBoard}
                  onClick={() => void handleSaveBoard()}
                >
                  <T>Save whiteboard</T>
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {isPaused ? (
        <div
          data-testid="room-paused-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-warning/30 bg-warning/10 px-4 py-1.5 text-xs text-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <PauseIcon aria-hidden className="size-3.5 shrink-0 text-warning" />
            <span className="truncate">
              {detail.room.pauseReason ? (
                <>
                  <T>Room paused</T>: {detail.room.pauseReason}
                </>
              ) : (
                <T>Room paused: new agent wakes and workflow starts are blocked</T>
              )}
            </span>
          </span>
          {canOperate ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void resumeRoom({ environmentId, input: { roomId: detail.room.id } })}
            >
              <PlayIcon aria-hidden className="size-3" />
              <T>Resume</T>
            </Button>
          ) : null}
        </div>
      ) : null}

      <div
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-4"
        style={{ paddingBottom: Math.max(16, bottomInset + 16) }}
      >
        {items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
            <T>No room messages yet. Send a message below to @lead or any seat.</T>
          </div>
        ) : (
          items.map((item) => {
            if (item.type === "system_line") {
              return (
                <div
                  key={item.id}
                  data-testid="room-chat-system-line"
                  className="flex justify-center py-0.5"
                >
                  <span className="max-w-[90%] truncate rounded-full bg-muted/60 px-2.5 py-0.5 text-3xs text-muted-foreground">
                    {item.text}
                  </span>
                </div>
              );
            }
            return (
              <TimelineBubble
                key={item.id}
                item={item}
                seat={item.fromSeatId ? seatById.get(item.fromSeatId) : undefined}
                fallbackEnvironmentId={environmentId}
                onOpenThread={onOpenThread}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
