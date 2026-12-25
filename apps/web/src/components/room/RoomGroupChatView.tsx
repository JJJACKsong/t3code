import type { AssetResource } from "@t3tools/contracts/assets";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import type {
  ProjectRoomArtifactRef,
  ProjectRoomPendingRequestRef,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { T, useGT, Var } from "gt-react";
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
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type Ref } from "react";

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
import { useRoomFind, useRoomHistory, type RoomFindItem } from "./RoomHistory";
import {
  isImageArtifactRef,
  projectGroupChatFeed,
  selectRunningSeats,
  sortRoomSeatsByPriority,
  type GroupChatFeedItem,
} from "./roomInbox.logic";
import { RoomLiveStatus } from "./RoomLiveStatus";
import { PendingRequestItem } from "./RoomPendingRequest";

const pendingRequestKey = (request: ProjectRoomPendingRequestRef) =>
  `${request.environmentId}:${request.threadId}:${request.requestId}`;

const SCROLL_BOTTOM_THRESHOLD_PX = 80;
const AUTO_READ_DEBOUNCE_MS = 300;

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

function attachmentToArtifactRef(attachment: ChatAttachment): ProjectRoomArtifactRef {
  return {
    path: attachment.id,
    label: attachment.name,
    type: attachment.type === "image" ? "image" : "file",
    attachmentId: attachment.id,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
  };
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
        className="group/img relative max-w-64 overflow-hidden rounded-xl border border-border bg-muted/30 transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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

function seatStatusLabel(
  state: ProjectRoomSeatView["state"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (state) {
    case "working":
    case "cooking":
      return gt`Busy`;
    case "waiting_owner":
      return gt`Needs you`;
    case "error":
      return gt`Error`;
    case "paused":
      return gt`Paused`;
    default:
      return gt`Idle`;
  }
}

function seatStatusDotClass(state: ProjectRoomSeatView["state"]): string {
  switch (state) {
    case "working":
    case "cooking":
      return "bg-primary";
    case "waiting_owner":
      return "bg-warning";
    case "error":
      return "bg-destructive";
    case "paused":
      return "bg-muted-foreground/60";
    default:
      return "bg-success/80";
  }
}

function RoomMemberStatusStrip(props: {
  readonly seats: ReadonlyArray<ProjectRoomSeatView>;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const ordered = sortRoomSeatsByPriority(props.seats);
  if (ordered.length === 0) return null;
  return (
    <div
      data-testid="room-member-status-strip"
      className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/60 px-2 py-1.5"
    >
      {ordered.map((seat) => (
        <button
          key={seat.seatId}
          type="button"
          onClick={() =>
            props.onOpenThread({ environmentId: seat.environmentId, threadId: seat.threadId })
          }
          aria-label={`@${seat.handle} · ${seatStatusLabel(seat.state, gt)}`}
          className="inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-muted/35 px-2.5 text-2xs text-foreground/85 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span
            aria-hidden
            className={cn("size-1.5 shrink-0 rounded-full", seatStatusDotClass(seat.state))}
          />
          <span className="max-w-28 truncate font-medium">{seat.name || `@${seat.handle}`}</span>
          <span className="text-3xs text-muted-foreground">{seatStatusLabel(seat.state, gt)}</span>
        </button>
      ))}
    </div>
  );
}

function ProgressFoldRow(props: {
  readonly item: Extract<GroupChatFeedItem, { readonly type: "progress_fold" }>;
  readonly selected: boolean;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const count = props.item.messages.length;
  return (
    <div
      data-testid="room-chat-progress-fold"
      data-room-item-key={props.item.key}
      className={cn("py-1", props.selected && "rounded-md bg-primary/10 ring-2 ring-primary/60")}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded-md border border-border/50 bg-muted/30 px-2.5 py-1 text-left text-2xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {expanded ? (
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
        )}
        <span className="font-medium tabular-nums">
          <T>
            <Var>{count}</Var> updates
          </T>
        </span>
        <span className="ml-auto shrink-0 tabular-nums text-3xs">
          {formatBubbleTime(props.item.createdAt)}
        </span>
      </button>
      {expanded ? (
        <div className="mt-1.5 flex flex-col gap-1.5 border-l border-border/60 pl-3">
          {props.item.messages.map((msg) => (
            <div key={msg.id} className="text-2xs text-muted-foreground">
              <div className="flex items-center justify-between gap-2 text-3xs opacity-80">
                <span>
                  {msg.delegatedCompletion
                    ? gt`Delegated`
                    : msg.scheduledTaskId
                      ? gt`Scheduled`
                      : msg.senderThreadId || msg.linkedSender
                        ? gt`Cross-thread`
                        : msg.notification
                          ? gt`Notification`
                          : gt`Background update`}
                </span>
                <span className="tabular-nums">{formatBubbleTime(String(msg.createdAt))}</span>
              </div>
              <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {msg.text.trim() || gt`(no text)`}
              </p>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DecisionCard(props: {
  readonly requestRef: ProjectRoomPendingRequestRef;
  readonly panelRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
  readonly operateDenied: boolean;
  readonly onSendToLead?: ((text: string) => void | Promise<unknown>) | undefined;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  const { requestRef, operateDenied, onSendToLead, onOpenThread } = props;
  const [sending, setSending] = useState(false);

  if (!onSendToLead) {
    return (
      <PendingRequestItem
        requestRef={requestRef}
        panelRef={props.panelRef}
        operateDenied={operateDenied}
      />
    );
  }

  const label = requestRef.name || requestRef.handle;
  const sendReply = (replyText: string) => {
    if (operateDenied || sending) return;
    setSending(true);
    void Promise.resolve(onSendToLead(replyText)).finally(() => setSending(false));
  };

  return (
    <div
      data-testid="room-decision-card"
      className="rounded-lg border border-warning/40 bg-warning/8 p-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium text-foreground">
          <T>
            Needs you · @<Var>{label}</Var>
          </T>
        </span>
        <button
          type="button"
          onClick={() =>
            onOpenThread({
              environmentId: requestRef.environmentId,
              threadId: requestRef.threadId,
            })
          }
          className="shrink-0 cursor-pointer text-2xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <T>Details</T>
        </button>
      </div>
      <p className="mt-1 line-clamp-2 text-2xs text-muted-foreground">{requestRef.title}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="xs"
          disabled={operateDenied || sending}
          onClick={() =>
            sendReply(
              `Regarding "${requestRef.title}" (@${label}): approved, continue as proposed.`,
            )
          }
        >
          <T>Approve</T>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={operateDenied || sending}
          onClick={() =>
            sendReply(
              `Regarding "${requestRef.title}" (@${label}): hold for now, waiting on my note.`,
            )
          }
        >
          <T>Hold</T>
        </Button>
      </div>
    </div>
  );
}

function FeedRowBubble(props: {
  readonly item: Exclude<GroupChatFeedItem, { readonly type: "progress_fold" }>;
  readonly selected: boolean;
  readonly seat: ProjectRoomSeatView | undefined;
  readonly leadSeat: ProjectRoomSeatView | undefined;
  readonly fallbackEnvironmentId: EnvironmentId;
  readonly onOpenThread: (target: ScopedThreadRef, runId?: RunId | null) => void;
  readonly onOpenFile?:
    | ((file: ProjectRoomArtifactRef, source: ScopedThreadRef | null) => void)
    | undefined;
  readonly onPreviewImage: (preview: ExpandedImagePreview) => void;
}) {
  const { item, seat, leadSeat, fallbackEnvironmentId, onOpenThread, onOpenFile, onPreviewImage } =
    props;
  const gt = useGT();
  const gallery = useRef(new Map<number, ExpandedImageItem>());

  const isOwner = item.type === "owner_message";
  const isLeadMessage = item.type === "lead_message";
  const text = item.type === "member_entry" ? item.displayText : item.message.text;
  const artifactRefs: ReadonlyArray<ProjectRoomArtifactRef> =
    item.type === "member_entry"
      ? (item.entry.artifactRefs ?? [])
      : item.message.attachments.map(attachmentToArtifactRef);
  const effectiveSeat = isLeadMessage ? leadSeat : seat;
  const missingSeat =
    item.type === "member_entry" && item.entry.fromSeatId !== null && !effectiveSeat;
  const targetEnvironmentId = effectiveSeat?.environmentId ?? fallbackEnvironmentId;
  const sourceThreadId =
    item.type === "member_entry" ? item.entry.sourceThreadId : item.message.threadId;
  const sourceRunId = item.type === "member_entry" ? item.entry.sourceRunId : item.message.runId;
  const source =
    sourceThreadId === null || missingSeat
      ? null
      : { environmentId: targetEnvironmentId, threadId: sourceThreadId };
  const displayName = isOwner
    ? gt`You`
    : isLeadMessage
      ? effectiveSeat?.name || "Lead"
      : effectiveSeat?.name || item.fromHandle;

  const hasText = text.trim().length > 0;
  const imageRefs = missingSeat ? [] : artifactRefs.filter(isImageArtifactRef);
  const fileRefs = artifactRefs.filter((ref) => missingSeat || !isImageArtifactRef(ref));
  const canInspectProcess = source !== null && !isOwner;

  if (!hasText && artifactRefs.length === 0) return null;

  return (
    <div
      data-testid={isOwner ? "room-chat-owner-bubble" : "room-chat-member-bubble"}
      data-room-item-key={item.key}
      data-room-seq={item.type === "member_entry" ? item.entry.seq : undefined}
      className={cn(
        "group/bubble flex w-full gap-2.5 py-2",
        props.selected && "rounded-md bg-primary/10 ring-2 ring-primary/60",
        isOwner ? "justify-end" : "justify-start",
      )}
    >
      {!isOwner ? (
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border text-2xs font-semibold",
            isLeadMessage
              ? "border-primary/30 bg-primary/10 text-primary"
              : "border-border bg-muted text-foreground/80",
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
          {item.type === "member_entry" && item.entry.visibility === "private" ? (
            <span className="shrink-0 rounded bg-muted px-1 text-3xs">{gt`Direct message`}</span>
          ) : null}
          {item.type === "member_entry" && item.entry.toHandles.length > 0 ? (
            <span className="truncate font-mono text-3xs">
              → {item.entry.toHandles.map((h) => `@${h}`).join(" ")}
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums">{formatBubbleTime(item.createdAt)}</span>
          {canInspectProcess ? (
            <ViewRunAction onViewRun={() => onOpenThread(source, sourceRunId)} />
          ) : null}
        </div>

        {hasText && missingSeat ? (
          <div className="max-w-full whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
            {text}
          </div>
        ) : hasText ? (
          <ChatMarkdown
            text={text}
            cwd={effectiveSeat?.worktreePath ?? undefined}
            environmentId={targetEnvironmentId}
            threadRef={source ?? undefined}
            lineBreaks={isOwner || shouldPreserveAssistantLineBreaks(text)}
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
                key={`${item.key}:img:${ref.attachmentId ?? ref.path}`}
                index={index}
                gallery={gallery}
                artifactRef={ref}
                environmentId={targetEnvironmentId}
                sourceThreadId={sourceThreadId}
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
                    key={`${item.key}:file:${ref.attachmentId ?? ref.path}`}
                    type="button"
                    data-testid="room-chat-file-chip"
                    aria-label={label}
                    onClick={() => {
                      if (onOpenFile) onOpenFile(ref, source);
                      else if (source) onOpenThread(source);
                    }}
                    className="inline-flex max-w-56 cursor-pointer items-center gap-1 truncate rounded-md border border-border bg-muted/40 px-2 py-0.5 text-3xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <FileTextIcon aria-hidden className="size-2.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              }
              return (
                <span
                  key={`${item.key}:file:${ref.attachmentId ?? ref.path}`}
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

type RoomGroupChatProps = {
  readonly findStepRef?: Ref<(delta: 1 | -1) => void> | undefined;
  readonly onFindClose?: (() => void) | undefined;
  readonly background?: boolean | undefined;
  readonly messages?: ReadonlyArray<OrchestrationV2ConversationMessage> | undefined;
  readonly onSendToLead?: ((text: string) => void | Promise<unknown>) | undefined;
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
  const {
    environmentId,
    detail,
    canOperate,
    bottomInset = 0,
    onOpenThread,
    onOpenFile,
    onSendToLead,
  } = props;
  const gt = useGT();
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });
  const markOwnerRead = useAtomCommand(roomsEnvironment.markOwnerRead, { reportFailure: false });

  const [lightboxPreview, setLightboxPreview] = useState<ExpandedImagePreview | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [hasNewBelow, setHasNewBelow] = useState(false);

  const listRef = useRef<LegendListRef | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollNode, setScrollNode] = useState<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const lastRoomIdRef = useRef<string | null>(null);
  const lastSeenSeqRef = useRef(0);
  const tailRef = useRef<HTMLDivElement | null>(null);
  const lastMarkedReadSeqRef = useRef(detail.room.ownerLastReadSeq);

  const seatById = new Map(detail.seats.map((seat) => [seat.seatId, seat]));
  const leadSeat = seatById.get(detail.room.leadSeatId);
  const leadMessages = (props.messages ?? []).filter(
    (message) => message.threadId === detail.room.leadThreadId,
  );

  const history = useRoomHistory(environmentId, detail, scrollContainerRef);
  const items = projectGroupChatFeed({
    leadMessages,
    roomEntries: history.entries,
    leadSeatId: detail.room.leadSeatId,
    leadHandle: leadSeat?.handle,
  });

  const findItems: RoomFindItem[] = items.map((item, index) => {
    if (item.type === "progress_fold") {
      return {
        key: item.key,
        index,
        text: item.messages.map((m) => m.text).join("\n"),
        fromHandle: "system",
      };
    }
    if (item.type === "member_entry") {
      return {
        key: item.key,
        index,
        text: item.displayText,
        fromHandle: item.fromHandle,
        artifactLabels: (item.entry.artifactRefs ?? []).map((r) => r.label || r.path),
      };
    }
    return {
      key: item.key,
      index,
      text: item.message.text,
      fromHandle: item.type === "owner_message" ? "owner" : (leadSeat?.handle ?? "lead"),
      artifactLabels: item.message.attachments.map((a) => a.name),
    };
  });

  const revealIndex = useEffectEvent((index: number) => {
    void listRef.current?.scrollToIndex({ index, viewOffset: 8, animated: false });
  });

  const find = useRoomFind({
    environmentId,
    detail,
    items: findItems,
    scroller: scrollContainerRef,
    onRevealIndex: revealIndex,
    stepRef: props.findStepRef,
    onClose: props.onFindClose,
  });

  const isPaused = detail.room.pausedAt != null;
  const runningSeats = selectRunningSeats(detail.seats);
  const pendingRequests = detail.pendingRequests.filter(
    (request) => request.threadId !== detail.room.leadThreadId,
  );

  const scrollToBottom = () => {
    void listRef.current?.scrollToEnd({ animated: false });
    const el = scrollContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setIsNearBottom(true);
    setHasNewBelow(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs scroll position on room change and incoming entries
  useEffect(() => {
    if (lastRoomIdRef.current !== detail.room.id) {
      lastRoomIdRef.current = detail.room.id;
      lastSeenSeqRef.current = detail.latestSeq;
      lastMarkedReadSeqRef.current = detail.room.ownerLastReadSeq;
      isNearBottomRef.current = true;
      setIsNearBottom(true);
      setHasNewBelow(false);
      return;
    }
    if (detail.latestSeq > lastSeenSeqRef.current) {
      lastSeenSeqRef.current = detail.latestSeq;
      if (isNearBottomRef.current && !find.open) {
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps scroll position at the end while decision cards and live status resize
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
    const el = scrollNode;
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
  }, [scrollNode, readBlocked, isNearBottom, detail.latestSeq, detail.room.ownerLastReadSeq]);

  const syncScrollNode = (node: HTMLDivElement | null) => {
    if (items.length > 0) return;
    scrollContainerRef.current = node;
    setScrollNode((current) => (current === node ? current : node));
  };

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance <= SCROLL_BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = near;
    setIsNearBottom(near);
    if (near) setHasNewBelow(false);
  };

  const footer = (
    <div
      ref={tailRef}
      className="flex flex-col gap-3 empty:hidden"
      style={{ paddingBottom: Math.max(16, bottomInset + 16) }}
    >
      {pendingRequests.length > 0 ? (
        <div
          role="group"
          aria-label={gt`Waiting for me`}
          data-testid="room-chat-pending-requests"
          className="flex flex-col gap-1.5"
        >
          {pendingRequests.map((request) => (
            <DecisionCard
              key={pendingRequestKey(request)}
              requestRef={request}
              panelRef={{ environmentId, threadId: detail.room.leadThreadId }}
              operateDenied={!canOperate}
              onSendToLead={onSendToLead}
              onOpenThread={onOpenThread}
            />
          ))}
        </div>
      ) : null}
      {runningSeats.length > 0 ? (
        <RoomLiveStatus seats={runningSeats} onOpenThread={onOpenThread} />
      ) : null}
    </div>
  );

  return (
    <div
      data-testid="room-group-chat-view"
      className="relative mx-auto flex min-h-0 w-full max-w-(--chat-content-max-width) flex-1 flex-col bg-background"
    >
      {find.bar}
      {find.open ? history.loadButton : null}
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

      <RoomMemberStatusStrip seats={detail.seats} onOpenThread={onOpenThread} />

      <div
        ref={syncScrollNode}
        data-thread-find-key={find.key}
        onScroll={handleScroll}
        data-testid="room-chat-scroll-container"
        className={cn(
          "flex min-h-0 flex-1 flex-col px-1",
          items.length === 0 ? "overflow-y-auto" : "overflow-hidden",
        )}
      >
        {items.length === 0 ? (
          <div className="scrollbar-gutter-both flex flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-4 pt-4 text-xs text-muted-foreground">
            {!find.open ? history.loadButton : null}
            <T>No room messages yet. Send a message below to @lead or any seat.</T>
            <div className="w-full">{footer}</div>
          </div>
        ) : (
          <LegendList<GroupChatFeedItem>
            ref={(instance) => {
              listRef.current = instance;
              const node =
                (instance?.getScrollableNode?.() as HTMLDivElement | null | undefined) ?? null;
              if (node && node !== scrollContainerRef.current) {
                scrollContainerRef.current = node;
                setScrollNode((current) => (current === node ? current : node));
              }
            }}
            data={items}
            recycleItems={false}
            extraData={{ selected: find.selected, seatById, leadSeat }}
            keyExtractor={(item) => item.key}
            estimatedItemSize={96}
            initialScrollAtEnd={!find.open}
            maintainScrollAtEnd={!find.open}
            maintainScrollAtEndThreshold={1}
            showsHorizontalScrollIndicator={false}
            onScroll={handleScroll}
            className="scrollbar-gutter-both h-full min-h-0 overflow-x-hidden overscroll-y-contain pt-3"
            ListHeaderComponent={!find.open ? history.loadButton : undefined}
            ListFooterComponent={footer}
            renderItem={({ item }) => {
              if (item.type === "progress_fold") {
                return <ProgressFoldRow item={item} selected={find.selected === item.key} />;
              }
              return (
                <FeedRowBubble
                  item={item}
                  selected={find.selected === item.key}
                  seat={
                    item.type === "member_entry" && item.entry.fromSeatId
                      ? seatById.get(item.entry.fromSeatId)
                      : undefined
                  }
                  leadSeat={leadSeat}
                  fallbackEnvironmentId={environmentId}
                  onOpenThread={onOpenThread}
                  onOpenFile={onOpenFile}
                  onPreviewImage={setLightboxPreview}
                />
              );
            }}
          />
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
