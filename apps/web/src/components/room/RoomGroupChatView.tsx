import type {
  AssetResource,
  EnvironmentId,
  ProjectRoomArtifactRef,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ImageIcon,
  PauseIcon,
  PlayIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrlState, useShownImageAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImageItem, ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  isImageArtifactRef,
  projectRoomTimeline,
  type RoomTimelineBubbleItem,
} from "./roomInbox.logic";

const AVATAR_COLOR_CLASSES = [
  "bg-blue-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-cyan-500",
] as const;

const SCROLL_BOTTOM_THRESHOLD_PX = 80;
const AUTO_READ_DEBOUNCE_MS = 300;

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

function buildArtifactAssetResource(
  ref: ProjectRoomArtifactRef,
  sourceThreadId: ThreadId | null,
): AssetResource | null {
  if (ref.attachmentId && ref.attachmentId.trim().length > 0) {
    return {
      _tag: "attachment",
      attachmentId: ref.attachmentId.trim(),
      ...(ref.label && ref.label.trim().length > 0 ? { fileName: ref.label.trim() } : {}),
      ...(ref.mimeType && ref.mimeType.trim().length > 0 ? { mimeType: ref.mimeType.trim() } : {}),
      disposition: "inline",
    };
  }
  if (sourceThreadId !== null && ref.path.trim().length > 0) {
    return {
      _tag: "media-file",
      threadId: sourceThreadId,
      path: ref.path.trim(),
    };
  }
  return null;
}

function RoomImageArtifactCard(props: {
  readonly artifactRef: ProjectRoomArtifactRef;
  readonly environmentId: EnvironmentId;
  readonly sourceThreadId: ThreadId | null;
  readonly onPreviewImage: (item: ExpandedImageItem) => void;
}) {
  const { artifactRef, environmentId, sourceThreadId, onPreviewImage } = props;
  const gt = useGT();
  const displayName = artifactRef.label || artifactRef.path;
  const resource = buildArtifactAssetResource(artifactRef, sourceThreadId);
  const rawState = useAssetUrlState(resource ? environmentId : null, resource);
  const state = useShownImageAssetUrlState(resource ? environmentId : null, resource, rawState);
  const [loadFailed, setLoadFailed] = useState(false);

  if (resource !== null && state._tag === "Success" && !loadFailed) {
    return (
      <button
        type="button"
        data-testid="room-chat-image-thumbnail"
        aria-label={gt`Preview image ${{ name: displayName }}`}
        onClick={() =>
          onPreviewImage({
            src: state.url,
            name: displayName,
            ...(artifactRef.mimeType ? { mimeType: artifactRef.mimeType } : {}),
            actionsSource: {
              kind: "image",
              name: displayName,
              src: state.url,
              asset: { environmentId, resource },
            },
          })
        }
        className="group/img relative overflow-hidden rounded-xl border border-border bg-muted/30 transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <AttachmentImage
          src={state.url}
          alt={displayName}
          name={displayName}
          mimeType={artifactRef.mimeType}
          onError={() => setLoadFailed(true)}
          onDecodeError={() => setLoadFailed(true)}
          className="block max-h-48 max-w-64 object-cover"
        />
      </button>
    );
  }

  return (
    <span
      data-testid="room-chat-image-fallback"
      aria-label={artifactRef.path}
      className="inline-flex max-w-56 items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2 py-1 text-2xs text-muted-foreground"
    >
      <ImageIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{displayName}</span>
    </span>
  );
}

function TimelineBubble(props: {
  readonly item: RoomTimelineBubbleItem;
  readonly seat: ProjectRoomSeatView | undefined;
  readonly fallbackEnvironmentId: EnvironmentId;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
  readonly onOpenFile?: ((relativePath: string) => void) | undefined;
  readonly onPreviewImage: (item: ExpandedImageItem) => void;
}) {
  const { item, seat, fallbackEnvironmentId, onOpenThread, onOpenFile, onPreviewImage } = props;
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const isOwner = item.type === "owner_bubble";
  const displayName = isOwner
    ? gt`You`
    : item.isWorkflow
      ? gt`Workflow`
      : seat?.name || item.fromHandle;

  const targetEnvironmentId = seat?.environmentId ?? fallbackEnvironmentId;
  const hasText = item.text.trim().length > 0;
  const imageRefs = item.artifactRefs.filter(isImageArtifactRef);
  const fileRefs = item.artifactRefs.filter((ref) => !isImageArtifactRef(ref));
  const canInspectProcess = item.sourceThreadId !== null && !isOwner;

  if (!hasText && item.artifactRefs.length === 0) {
    return null;
  }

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

        {hasText ? (
          <div
            className={cn(
              "rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words",
              isOwner
                ? "rounded-tr-sm bg-primary text-primary-foreground"
                : "rounded-tl-sm border border-border bg-card text-foreground",
            )}
          >
            <div className={cn(!expanded && item.isLong && "line-clamp-5")}>
              <ChatMarkdown
                text={item.text}
                cwd={seat?.worktreePath ?? undefined}
                environmentId={targetEnvironmentId}
                threadRef={
                  item.sourceThreadId !== null
                    ? { environmentId: targetEnvironmentId, threadId: item.sourceThreadId }
                    : undefined
                }
                lineBreaks
                parseRawHtml={false}
                className={cn(
                  "text-sm leading-relaxed [&_p]:my-0.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-1 [&_ol]:my-1",
                  isOwner
                    ? "text-primary-foreground [&_a]:text-primary-foreground [&_code]:bg-primary-foreground/15 [&_code]:text-primary-foreground"
                    : "text-foreground",
                )}
              />
            </div>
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
        ) : null}

        {imageRefs.length > 0 ? (
          <div className={cn("flex flex-wrap gap-1.5", isOwner ? "justify-end" : "justify-start")}>
            {imageRefs.map((ref) => (
              <RoomImageArtifactCard
                key={`${item.id}:img:${ref.attachmentId ?? ref.path}`}
                artifactRef={ref}
                environmentId={targetEnvironmentId}
                sourceThreadId={item.sourceThreadId}
                onPreviewImage={onPreviewImage}
              />
            ))}
          </div>
        ) : null}

        {fileRefs.length > 0 || canInspectProcess ? (
          <div
            className={cn(
              "flex flex-wrap items-center gap-1.5",
              isOwner ? "justify-end" : "justify-start",
            )}
          >
            {fileRefs.map((ref) => {
              const label = ref.label || ref.path;
              const clickable = onOpenFile !== undefined || item.sourceThreadId !== null;
              if (clickable) {
                return (
                  <button
                    key={`${item.id}:file:${ref.attachmentId ?? ref.path}`}
                    type="button"
                    data-testid="room-chat-file-chip"
                    aria-label={ref.path}
                    onClick={() => {
                      if (onOpenFile && !ref.attachmentId) {
                        onOpenFile(ref.path);
                      } else if (item.sourceThreadId !== null) {
                        onOpenThread({
                          environmentId: targetEnvironmentId,
                          threadId: item.sourceThreadId,
                        });
                      } else if (onOpenFile) {
                        onOpenFile(ref.path);
                      }
                    }}
                    className="inline-flex max-w-56 cursor-pointer items-center gap-1 truncate rounded-md border border-border bg-muted/40 px-2 py-0.5 text-3xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                  >
                    <FileTextIcon aria-hidden className="size-2.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              }
              return (
                <span
                  key={`${item.id}:file:${ref.attachmentId ?? ref.path}`}
                  aria-label={ref.path}
                  className="inline-flex max-w-56 items-center gap-1 truncate rounded-md border border-border bg-muted/40 px-2 py-0.5 text-3xs text-muted-foreground"
                >
                  <FileTextIcon aria-hidden className="size-2.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </span>
              );
            })}
            {canInspectProcess ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  onOpenThread({
                    environmentId: targetEnvironmentId,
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
  readonly onOpenFile?: ((relativePath: string) => void) | undefined;
}) {
  const { environmentId, detail, canOperate, bottomInset = 0, onOpenThread, onOpenFile } = props;
  const gt = useGT();
  const updateRoom = useAtomCommand(roomsEnvironment.updateRoom, { reportFailure: false });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });
  const markOwnerRead = useAtomCommand(roomsEnvironment.markOwnerRead, { reportFailure: false });

  const [boardEdit, setBoardEdit] = useState<{
    readonly roomId: string;
    readonly expanded: boolean;
    readonly draft: string;
    readonly baseVersion: number | undefined;
  } | null>(null);
  const [savingBoard, setSavingBoard] = useState(false);
  const [lightboxPreview, setLightboxPreview] = useState<ExpandedImagePreview | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [hasNewBelow, setHasNewBelow] = useState(false);

  const activeBoardEdit = boardEdit?.roomId === detail.room.id ? boardEdit : null;
  const boardExpanded = activeBoardEdit?.expanded ?? false;
  const boardDraft = activeBoardEdit?.draft ?? detail.room.whiteboard;
  const boardBaseVersion = activeBoardEdit?.baseVersion ?? detail.room.whiteboardVersion;

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const lastRoomIdRef = useRef<string | null>(null);
  const lastSeenSeqRef = useRef(0);
  const lastMarkedReadSeqRef = useRef(detail.room.ownerLastReadSeq);

  const items = projectRoomTimeline(detail.entries);
  const seatById = new Map(detail.seats.map((seat) => [seat.seatId, seat]));
  const isPaused = detail.room.pausedAt != null;
  const whiteboardPreview = detail.room.whiteboard.trim().split("\n")[0] ?? "";

  const scrollToBottom = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setIsNearBottom(true);
    setHasNewBelow(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs DOM scroll position on room change and incoming messages
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (lastRoomIdRef.current !== detail.room.id) {
      lastRoomIdRef.current = detail.room.id;
      lastSeenSeqRef.current = detail.latestSeq;
      lastMarkedReadSeqRef.current = detail.room.ownerLastReadSeq;
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      setIsNearBottom(true);
      setHasNewBelow(false);
      return;
    }
    if (detail.latestSeq > lastSeenSeqRef.current) {
      lastSeenSeqRef.current = detail.latestSeq;
      if (isNearBottomRef.current) {
        el.scrollTop = el.scrollHeight;
        setHasNewBelow(false);
      } else {
        setHasNewBelow(true);
      }
    }
  }, [detail.room.id, detail.latestSeq, detail.room.ownerLastReadSeq]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces owner read receipt RPC when latest messages are visible at bottom
  useEffect(() => {
    if (!canOperate || !isNearBottom) return;
    if (detail.latestSeq <= detail.room.ownerLastReadSeq) return;
    if (detail.latestSeq <= lastMarkedReadSeqRef.current) return;
    const targetSeq = detail.latestSeq;
    const roomId = detail.room.id;
    const timer = window.setTimeout(() => {
      if (!isNearBottomRef.current) return;
      if (targetSeq <= lastMarkedReadSeqRef.current) return;
      lastMarkedReadSeqRef.current = targetSeq;
      void markOwnerRead({
        environmentId,
        input: { roomId, seq: targetSeq },
      }).then((result) => {
        if (result._tag === "Failure" && lastMarkedReadSeqRef.current === targetSeq) {
          lastMarkedReadSeqRef.current = detail.room.ownerLastReadSeq;
        }
      });
    }, AUTO_READ_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [
    canOperate,
    isNearBottom,
    detail.latestSeq,
    detail.room.id,
    detail.room.ownerLastReadSeq,
    environmentId,
    markOwnerRead,
  ]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance <= SCROLL_BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = near;
    setIsNearBottom(near);
    if (near) setHasNewBelow(false);
  };

  const handleSaveBoard = () => {
    setSavingBoard(true);
    const frozenRoomId = detail.room.id;
    const frozenVersion = boardBaseVersion;
    const frozenDraft = boardDraft;
    void updateRoom({
      environmentId,
      input: {
        roomId: frozenRoomId,
        whiteboard: frozenDraft,
        ...(frozenVersion !== undefined ? { expectedWhiteboardVersion: frozenVersion } : {}),
      },
    }).then((result) => {
      setSavingBoard(false);
      if (result._tag === "Success") {
        setBoardEdit((prev) =>
          prev?.roomId === frozenRoomId ? { ...prev, expanded: false } : prev,
        );
        return;
      }
      const failure = squashAtomCommandFailure(result);
      const message = failure instanceof Error ? failure.message : String(failure ?? "");
      const isConflict = /conflict|version|白板已被|版本/i.test(message);
      toastManager.add({
        type: "error",
        title: isConflict ? gt`Whiteboard was updated elsewhere` : gt`Failed to save whiteboard`,
        description: isConflict
          ? gt`Reload the latest whiteboard before saving again. Your draft is preserved.`
          : message || undefined,
      });
    });
  };

  return (
    <div
      data-testid="room-group-chat-view"
      className="relative flex min-h-0 flex-1 flex-col bg-background"
    >
      <div className="shrink-0 border-b border-border bg-muted/20 px-4 py-2">
        <button
          type="button"
          onClick={() => {
            if (!boardExpanded) {
              setBoardEdit({
                roomId: detail.room.id,
                expanded: true,
                draft: detail.room.whiteboard,
                baseVersion: detail.room.whiteboardVersion,
              });
            } else {
              setBoardEdit((prev) =>
                prev?.roomId === detail.room.id ? { ...prev, expanded: false } : null,
              );
            }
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
              onChange={(event) => {
                const nextDraft = event.target.value;
                setBoardEdit({
                  roomId: detail.room.id,
                  expanded: true,
                  draft: nextDraft,
                  baseVersion: boardBaseVersion,
                });
              }}
              rows={3}
              readOnly={!canOperate}
              placeholder={gt`Shared room goals, decisions, and handoff guidelines`}
            />
            {canOperate ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-3xs text-muted-foreground tabular-nums">
                  {boardDraft.length}/8000
                </span>
                <div className="flex justify-end gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setBoardEdit({
                        roomId: detail.room.id,
                        expanded: true,
                        draft: detail.room.whiteboard,
                        baseVersion: detail.room.whiteboardVersion,
                      })
                    }
                  >
                    <T>Reload latest</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setBoardEdit((prev) =>
                        prev?.roomId === detail.room.id ? { ...prev, expanded: false } : null,
                      )
                    }
                  >
                    <T>Cancel</T>
                  </Button>
                  <Button type="button" size="xs" disabled={savingBoard} onClick={handleSaveBoard}>
                    <T>Save whiteboard</T>
                  </Button>
                </div>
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
        ref={scrollContainerRef}
        onScroll={handleScroll}
        data-testid="room-chat-scroll-container"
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
                onOpenFile={onOpenFile}
                onPreviewImage={(previewItem) =>
                  setLightboxPreview({ images: [previewItem], index: 0 })
                }
              />
            );
          })
        )}
      </div>

      {!isNearBottom ? (
        <div
          className="pointer-events-none absolute right-4 z-10"
          style={{ bottom: Math.max(16, bottomInset + 16) }}
        >
          <Button
            type="button"
            size="xs"
            variant="overlay"
            data-testid="room-chat-scroll-bottom-button"
            className="pointer-events-auto"
            onClick={scrollToBottom}
          >
            <ArrowDownIcon aria-hidden className="size-3" />
            <T>Back to bottom</T>
            {hasNewBelow ? <span aria-hidden className="size-1.5 rounded-full bg-primary" /> : null}
          </Button>
        </div>
      ) : null}

      {lightboxPreview ? (
        <ExpandedImageDialog preview={lightboxPreview} onClose={() => setLightboxPreview(null)} />
      ) : null}
    </div>
  );
}
