import type {
  AssetResource,
  ScopedThreadRef,
  EnvironmentId,
  OrchestrationV2ConversationMessage,
  RunId,
  ProjectRoomArtifactRef,
  ProjectRoomPendingRequestRef,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ImageIcon,
  PauseIcon,
  PlayIcon,
  SearchIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type Ref } from "react";
import { useRoomFind, useRoomHistory } from "./RoomHistory";

import { useAssetUrlState, useShownImageAssetUrlState } from "~/assets/assetUrls";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { MESSAGE_HEADING_LEVEL } from "../chat/TimelineRowParts";
import ChatMarkdown from "../ChatMarkdown";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImageItem, ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  isImageArtifactRef,
  projectRoomTimeline,
  selectRunningSeats,
  type RoomTimelineBubbleItem,
} from "./roomInbox.logic";
import { RoomLiveStatus } from "./RoomLiveStatus";
import { PendingRequestItem } from "./RoomPendingRequest";

const AVATAR_COLOR_CLASSES = [
  "bg-blue-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-cyan-500",
] as const;

const pendingRequestKey = (request: ProjectRoomPendingRequestRef) =>
  `${request.environmentId}:${request.threadId}:${request.requestId}`;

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

// Keep the message order even when thumbnails become available out of order.
export function roomImagePreview(
  gallery: ReadonlyMap<number, ExpandedImageItem>,
  index: number,
): ExpandedImagePreview | null {
  const entries = [...gallery].sort(([a], [b]) => a - b);
  const selected = entries.findIndex(([key]) => key === index);
  return selected < 0 ? null : { images: entries.map(([, value]) => value), index: selected };
}

function RoomImageArtifactCard(props: {
  readonly artifactRef: ProjectRoomArtifactRef;
  readonly environmentId: EnvironmentId;
  readonly sourceThreadId: ThreadId | null;
  readonly index: number;
  readonly gallery: React.RefObject<Map<number, ExpandedImageItem>>;
  readonly onPreviewImage: (preview: ExpandedImagePreview) => void;
}) {
  const { artifactRef, environmentId, sourceThreadId, onPreviewImage, gallery, index } = props;
  const gt = useGT();
  const displayName = artifactRef.label || artifactRef.path;
  const resource = buildArtifactAssetResource(artifactRef, sourceThreadId);
  const rawState = useAssetUrlState(resource ? environmentId : null, resource);
  const state = useShownImageAssetUrlState(resource ? environmentId : null, resource, rawState);
  const [loadFailed, setLoadFailed] = useState(false);

  if (resource !== null && state._tag === "Success" && !loadFailed) {
    const image: ExpandedImageItem = {
      src: state.url,
      name: displayName,
      ...(artifactRef.mimeType ? { mimeType: artifactRef.mimeType } : {}),
      actionsSource: {
        kind: "image",
        name: displayName,
        src: state.url,
        asset: { environmentId, resource },
      },
    };
    return (
      <button
        type="button"
        data-testid="room-chat-image-thumbnail"
        aria-label={gt`Preview image ${{ name: displayName }}`}
        ref={(element) => {
          if (!element) return;
          const entries = gallery.current;
          entries.set(index, image);
          return () => {
            entries.delete(index);
          };
        }}
        onClick={() => {
          const preview = roomImagePreview(gallery.current, index);
          if (preview) onPreviewImage(preview);
        }}
        className="group/img relative max-w-64 overflow-hidden rounded-xl border border-border bg-muted/30 transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-inset"
      >
        <AttachmentImage
          src={state.url}
          alt={displayName}
          name={displayName}
          mimeType={artifactRef.mimeType}
          onError={() => setLoadFailed(true)}
          onDecodeError={() => setLoadFailed(true)}
          className="block max-h-48 max-w-full object-contain"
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
  readonly selected: boolean;
  readonly seat: ProjectRoomSeatView | undefined;
  readonly fallbackEnvironmentId: EnvironmentId;
  /** Opens the thread, at one of its runs if given. */
  readonly onOpenThread: (target: ScopedThreadRef, runId?: RunId | null) => void;
  readonly onOpenFile?:
    | ((file: ProjectRoomArtifactRef, source: ScopedThreadRef | null) => void)
    | undefined;
  readonly onPreviewImage: (preview: ExpandedImagePreview) => void;
}) {
  const { item, seat, fallbackEnvironmentId, onOpenThread, onOpenFile, onPreviewImage } = props;
  const gt = useGT();

  const gallery = useRef(new Map<number, ExpandedImageItem>());
  const isOwner = item.type === "owner_bubble";
  const displayName = isOwner
    ? gt`You`
    : item.isWorkflow
      ? gt`Workflow`
      : seat?.name || item.fromHandle;

  // A removed member's old thread id is not a reference into the lead's environment.
  const missingSeat = item.fromSeatId !== null && !seat;
  const targetEnvironmentId = seat?.environmentId ?? fallbackEnvironmentId;
  const source =
    item.sourceThreadId === null || missingSeat
      ? null
      : { environmentId: targetEnvironmentId, threadId: item.sourceThreadId };
  const hasText = item.text.trim().length > 0;
  const imageRefs = missingSeat ? [] : item.artifactRefs.filter(isImageArtifactRef);
  const fileRefs = item.artifactRefs.filter((ref) => missingSeat || !isImageArtifactRef(ref));
  const canInspectProcess = source !== null && !isOwner;

  if (!hasText && item.artifactRefs.length === 0) {
    return null;
  }

  return (
    <div
      data-testid={isOwner ? "room-chat-owner-bubble" : "room-chat-member-bubble"}
      data-room-seq={item.seq}
      className={cn(
        "group/bubble flex w-full gap-2.5",
        props.selected && "rounded-md bg-primary/10 ring-2 ring-primary/60",
        isOwner ? "justify-end" : "justify-start",
      )}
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
          "flex min-w-0 flex-col gap-1",
          isOwner ? "max-w-[85%] items-end" : "flex-1 items-start",
        )}
      >
        <div
          className={cn(
            "flex max-w-full items-center gap-1.5 text-2xs text-muted-foreground",
            isOwner ? "flex-row-reverse" : "flex-row",
          )}
        >
          <span className="font-medium text-foreground/80">{displayName}</span>
          {item.visibility === "private" ? (
            <span className="shrink-0 rounded bg-muted px-1 text-3xs">{gt`Direct message`}</span>
          ) : null}
          {item.toHandles.length > 0 ? (
            <span className="truncate font-mono text-3xs">
              → {item.toHandles.map((h) => `@${h}`).join(" ")}
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums">{formatBubbleTime(item.createdAt)}</span>
          {canInspectProcess ? (
            <ViewRunAction onViewRun={() => onOpenThread(source, item.sourceRunId)} />
          ) : null}
        </div>

        {hasText && missingSeat ? (
          <div className="max-w-full whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
            {item.text}
          </div>
        ) : hasText ? (
          <ChatMarkdown
            text={item.text}
            cwd={seat?.worktreePath ?? undefined}
            environmentId={targetEnvironmentId}
            threadRef={source ?? undefined}
            lineBreaks={isOwner || shouldPreserveAssistantLineBreaks(item.text)}
            headingLevelOffset={MESSAGE_HEADING_LEVEL}
            parseRawHtml={false}
            className={
              isOwner
                ? "rounded-2xl rounded-tr-sm bg-primary px-3.5 py-2 text-primary-foreground [&_a]:text-primary-foreground [&_code]:bg-primary-foreground/15 [&_code]:text-primary-foreground"
                : "text-foreground"
            }
          />
        ) : null}

        {imageRefs.length > 0 ? (
          <div className={cn("flex flex-wrap gap-1.5", isOwner ? "justify-end" : "justify-start")}>
            {imageRefs.map((ref, index) => (
              <RoomImageArtifactCard
                key={`${item.id}:img:${ref.attachmentId ?? ref.path}`}
                index={index}
                gallery={gallery}
                artifactRef={ref}
                environmentId={targetEnvironmentId}
                sourceThreadId={item.sourceThreadId}
                onPreviewImage={onPreviewImage}
              />
            ))}
          </div>
        ) : null}

        {fileRefs.length > 0 ? (
          <div
            className={cn(
              "flex flex-wrap items-center gap-1.5",
              isOwner ? "justify-end" : "justify-start",
            )}
          >
            {fileRefs.map((ref) => {
              const label = ref.label || ref.path;
              const clickable = source !== null || (isOwner && ref.attachmentId && onOpenFile);
              if (clickable) {
                return (
                  <button
                    key={`${item.id}:file:${ref.attachmentId ?? ref.path}`}
                    type="button"
                    data-testid="room-chat-file-chip"
                    aria-label={label}
                    onClick={() => {
                      if (onOpenFile) onOpenFile(ref, source);
                      else if (source) onOpenThread(source);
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
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Appears with the pointer or focus on its message; touch, which has neither, gets a menu. */
function ViewRunAction(props: { readonly onViewRun: () => void }) {
  const gt = useGT();
  return (
    <>
      <button
        type="button"
        onClick={props.onViewRun}
        className="shrink-0 cursor-pointer rounded-sm opacity-0 outline-none group-hover/bubble:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:none)]:hidden"
      >
        <T>View process</T>
      </button>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={gt`Message actions`}
              className="relative hidden shrink-0 cursor-pointer rounded-sm outline-none after:absolute after:-inset-3 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:none)]:inline-flex"
            />
          }
        >
          <EllipsisIcon aria-hidden className="size-3.5" />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuItem onClick={props.onViewRun}>
            <ExternalLinkIcon aria-hidden className="size-3.5" />
            <T>View process</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}

type RoomGroupChatProps = {
  readonly findStepRef?: Ref<(delta: 1 | -1) => void> | undefined;
  readonly onFindClose?: (() => void) | undefined;
  readonly background?: boolean | undefined;
  readonly messages?:
    | ReadonlyArray<
        Pick<
          OrchestrationV2ConversationMessage,
          "threadId" | "runId" | "role" | "streaming" | "text"
        >
      >
    | undefined;
  readonly environmentId: EnvironmentId;
  readonly detail: ProjectRoomSnapshot;
  readonly canOperate: boolean;
  readonly bottomInset?: number | undefined;
  /** Opens the thread, at one of its runs if given. */
  readonly onOpenThread: (target: ScopedThreadRef, runId?: RunId | null) => void;
  readonly onOpenFile?:
    | ((file: ProjectRoomArtifactRef, source: ScopedThreadRef | null) => void)
    | undefined;
};

export function RoomGroupChatView(props: RoomGroupChatProps) {
  return (
    <div className="chat-composer-lane flex min-h-0 flex-1 flex-col">
      <RoomConversation
        key={JSON.stringify([props.environmentId, props.detail.room.id])}
        {...props}
      />
    </div>
  );
}

function RoomConversation(props: RoomGroupChatProps) {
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
  const tailRef = useRef<HTMLDivElement | null>(null);
  const lastMarkedReadSeqRef = useRef(detail.room.ownerLastReadSeq);

  // Only reuse replies already visible in this lead thread. Never fetch other seats' private history.
  const replies = new Map<RunId, string>();
  for (const message of props.messages ?? []) {
    if (
      message.threadId === detail.room.leadThreadId &&
      message.runId !== null &&
      message.role === "assistant" &&
      !message.streaming &&
      message.text.trim()
    ) {
      replies.set(message.runId, message.text);
    }
  }
  const history = useRoomHistory(environmentId, detail, scrollContainerRef);
  const items = projectRoomTimeline(history.entries).map((item) => {
    if (item.type === "system_line") return item;
    const reply =
      item.kind === "turn_summary" &&
      item.runStatus === "completed" &&
      item.fromSeatId === detail.room.leadSeatId &&
      item.sourceThreadId === detail.room.leadThreadId &&
      item.sourceRunId !== null
        ? replies.get(item.sourceRunId)
        : undefined;

    return reply ? { ...item, text: reply } : item;
  });
  const find = useRoomFind({
    environmentId,
    detail,
    items,
    scroller: scrollContainerRef,
    stepRef: props.findStepRef,
    onClose: props.onFindClose,
  });
  const seatById = new Map(detail.seats.map((seat) => [seat.seatId, seat]));
  const isPaused = detail.room.pausedAt != null;
  const runningSeats = selectRunningSeats(detail.seats);
  // The composer below already asks for the lead's own approvals.
  const pendingRequests = detail.pendingRequests.filter(
    (request) => request.threadId !== detail.room.leadThreadId,
  );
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
      if (isNearBottomRef.current && !find.open) {
        el.scrollTop = el.scrollHeight;
        setHasNewBelow(false);
      } else {
        setHasNewBelow(true);
      }
    }
  }, [detail.room.id, detail.latestSeq, detail.room.ownerLastReadSeq, find.open]);

  const followTail = useEffectEvent((grew: boolean) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (isNearBottomRef.current && !find.open) el.scrollTop = el.scrollHeight;
    else if (grew && pendingRequests.length > 0) setHasNewBelow(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the DOM scroll position at the end while approvals and live status come, load and go below the messages
  useEffect(() => {
    const tail = tailRef.current;
    if (!tail) return;
    let height = tail.offsetHeight;
    return observeResize([tail], () => {
      const previous = height;
      height = tail.offsetHeight;
      if (height !== previous) followTail(height > previous);
    });
  }, []);

  const acknowledge = useEffectEvent((seq: number) => {
    if (seq <= lastMarkedReadSeqRef.current) return;
    lastMarkedReadSeqRef.current = seq;
    void markOwnerRead({ environmentId, input: { roomId: detail.room.id, seq } }).then((result) => {
      if (result._tag === "Failure" && lastMarkedReadSeqRef.current === seq) {
        lastMarkedReadSeqRef.current = detail.room.ownerLastReadSeq;
      }
    });
  });
  const readBlocked = !canOperate || props.background || find.open || lightboxPreview !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acknowledge only after the foreground viewport stays at the end
  useEffect(() => {
    const el = scrollContainerRef.current;
    const doc = el?.ownerDocument;
    const view = doc?.defaultView;
    if (
      !el ||
      !doc ||
      !view ||
      readBlocked ||
      !isNearBottom ||
      detail.latestSeq <= detail.room.ownerLastReadSeq
    )
      return;
    const visibleAtEnd = () =>
      doc.visibilityState === "visible" &&
      doc.hasFocus() &&
      el.clientHeight > 0 &&
      el.checkVisibility() &&
      !el.closest('[inert], [aria-hidden="true"], [data-base-ui-inert]') &&
      el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
    let timer: number | undefined;
    const schedule = () => {
      view.clearTimeout(timer);
      if (!visibleAtEnd()) return;
      timer = view.setTimeout(() => {
        if (visibleAtEnd()) acknowledge(detail.latestSeq);
      }, AUTO_READ_DEBOUNCE_MS);
    };
    // Modal dialogs can cover the chat without blurring the window.
    const observer = new view.MutationObserver(schedule);
    for (let node: Element | null = el; node; node = node.parentElement) {
      observer.observe(node, { attributeFilter: ["inert", "aria-hidden", "data-base-ui-inert"] });
    }
    schedule();
    view.addEventListener("focus", schedule);
    view.addEventListener("blur", schedule);
    doc.addEventListener("visibilitychange", schedule);
    el.addEventListener("scroll", schedule);
    return () => {
      view.clearTimeout(timer);
      observer.disconnect();
      view.removeEventListener("focus", schedule);
      view.removeEventListener("blur", schedule);
      doc.removeEventListener("visibilitychange", schedule);
      el.removeEventListener("scroll", schedule);
    };
  }, [readBlocked, isNearBottom, detail.latestSeq, detail.room.ownerLastReadSeq]);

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
      className="relative mx-auto flex min-h-0 w-full max-w-(--chat-content-max-width) flex-1 flex-col bg-background"
    >
      {find.bar}
      {find.open ? history.loadButton : null}
      <div className="shrink-0 border-b border-border bg-muted/20 px-4 py-2">
        <div className="flex items-center gap-1">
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
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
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
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Search loaded room messages`}
            onClick={find.start}
          >
            <SearchIcon aria-hidden className="size-3.5" />
          </Button>
        </div>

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
        data-thread-find-key={find.key}
        onScroll={handleScroll}
        data-testid="room-chat-scroll-container"
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-1 pt-4"
        style={{ paddingBottom: Math.max(16, bottomInset + 16) }}
      >
        {!find.open ? history.loadButton : null}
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
                  data-room-seq={item.seq}
                  className={cn(
                    "flex justify-center py-0.5",
                    find.selected === item.seq && "rounded-md bg-primary/10 ring-2 ring-primary/60",
                  )}
                >
                  <span
                    className={cn(
                      "max-w-[90%] rounded-md bg-muted/60 px-2.5 py-0.5 text-3xs text-muted-foreground",
                      find.selected === item.seq ? "break-words" : "truncate",
                    )}
                  >
                    {item.text}
                  </span>
                </div>
              );
            }
            return (
              <TimelineBubble
                key={item.id}
                item={item}
                selected={find.selected === item.seq}
                seat={item.fromSeatId ? seatById.get(item.fromSeatId) : undefined}
                fallbackEnvironmentId={environmentId}
                onOpenThread={onOpenThread}
                onOpenFile={onOpenFile}
                onPreviewImage={setLightboxPreview}
              />
            );
          })
        )}
        <div ref={tailRef} className="flex flex-col gap-3 empty:hidden">
          {pendingRequests.length > 0 ? (
            <div
              role="group"
              aria-label={gt`Waiting for me`}
              data-testid="room-chat-pending-requests"
              className="flex flex-col gap-1.5"
            >
              {pendingRequests.map((request) => (
                <PendingRequestItem
                  key={pendingRequestKey(request)}
                  requestRef={request}
                  panelRef={{ environmentId, threadId: detail.room.leadThreadId }}
                  operateDenied={!canOperate}
                />
              ))}
            </div>
          ) : null}
          {runningSeats.length > 0 ? (
            <RoomLiveStatus seats={runningSeats} onOpenThread={onOpenThread} />
          ) : null}
        </div>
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
