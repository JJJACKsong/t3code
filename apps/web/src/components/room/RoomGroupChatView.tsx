import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import type {
  ProjectRoomArtifactRef,
  ProjectRoomPendingRequestRef,
  RoomSeatId,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { useAtomValue } from "@effect/atom-react";
import { taskCompositeKey } from "@t3tools/client-runtime/taskboard";
import { EnvironmentId as EnvironmentIdSchema } from "@t3tools/contracts/baseSchemas";
import type { TaskboardSnapshot, TaskboardTask } from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useNavigate } from "@tanstack/react-router";
import { environmentThreadShells } from "~/state/threads";
import { taskboardEnvironment } from "~/taskboard/taskboardAtoms";
import { extractUnconfirmedHandles } from "./roomInbox.logic";
import { roomUnconfirmedHandlesFor } from "./roomDeliveryState";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ListTodoIcon,
  ArrowDownIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  CheckIcon,
  FlagIcon,
  ReplyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ImageIcon,
  PauseIcon,
  PlayIcon,
} from "lucide-react";
import {
  buildArtifactAssetResource,
  canMarkRoomRead,
  ROOM_READ_DELAY_MS,
  roomUnconfirmedMessage,
  roomDayBreaks,
  roomEntryCompositeKey,
  createRoomLinkCardsSelector,
  roomLinkThreadIds,
  type RoomLinkCard,
  projectRoomConversation,
  isLeadRoomSeat,
  orderRoomSeatsWithLeadFirst,
  messageTimestampIso,
  type GroupChatFeedItem,
  roomReplyFor,
  type RoomReply,
} from "@t3tools/client-runtime/room-inbox";
import { useNowMinuteMs } from "~/hooks/useNowMinute";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { formatShortTimestamp } from "~/timestampFormat";
import { toastManager } from "../ui/toast";
import {
  Fragment,
  useLayoutEffect,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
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
import {
  dedupeRoomEntriesBySourceRunId,
  isImageArtifactRef,
  isRoomMilestone,
  selectRoomLiveActivity,
  selectRoomStreamingReply,
  type RoomTimelineBubbleItem,
} from "./roomInbox.logic";
import { RoomLeadBadge } from "./RoomLeadBadge";
import { RoomLiveStatus } from "./RoomLiveStatus";
import { PendingRequestItem } from "./RoomPendingRequest";

const pendingRequestKey = (request: ProjectRoomPendingRequestRef) =>
  `${request.environmentId}:${request.threadId}:${request.requestId}`;

const roomTaskboardSnapshotsAtom = Atom.family((idsKey: string) => {
  const ids = idsKey ? idsKey.split("\0").map((id) => EnvironmentIdSchema.make(id)) : [];
  return Atom.make(
    (get): ReadonlyMap<EnvironmentId, AsyncResult.AsyncResult<TaskboardSnapshot, unknown>> => {
      const results = new Map<EnvironmentId, AsyncResult.AsyncResult<TaskboardSnapshot, unknown>>();
      for (const envId of ids) {
        results.set(envId, get(taskboardEnvironment.snapshot(envId)));
      }
      return results;
    },
  );
});

const SCROLL_BOTTOM_THRESHOLD_PX = 80;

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

// Measure once before skipping layout so prepended rows retain their real scroll height.
function measureBubble(node: HTMLDivElement) {
  const stop = observeResize(node, ([entry]) => {
    if (!entry || entry.contentRect.height <= 0) return;
    node.style.containIntrinsicHeight = `auto ${entry.contentRect.height}px`;
    node.style.contentVisibility = "auto";
    stop();
  });
  return stop;
}

function TimelineBubble(props: {
  readonly leadSeatId: RoomSeatId;
  readonly cards: readonly RoomLinkCard[] | undefined;
  readonly item: RoomTimelineBubbleItem;
  readonly onReply: () => void;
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
  const m = useMessages();
  const gt = useGT();

  const gallery = useRef(new Map<number, ExpandedImageItem>());
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: () => toastManager.add({ type: "error", title: gt`Failed to copy` }),
  });
  const isOwner = item.type === "owner_bubble";
  const displayName = isOwner
    ? gt`You`
    : item.isWorkflow
      ? gt`Workflow`
      : seat?.name || item.fromHandle;

  // A removed member's old thread id is not a reference into the lead's environment.
  const missingSeat = item.fromSeatId !== null && !seat;
  const isLead = seat && isLeadRoomSeat(seat, props.leadSeatId);
  const targetEnvironmentId = seat?.environmentId ?? fallbackEnvironmentId;
  const source =
    item.sourceThreadId === null || missingSeat
      ? null
      : { environmentId: targetEnvironmentId, threadId: item.sourceThreadId };
  const hasText = item.text.trim().length > 0;
  const imageRefs = missingSeat ? [] : item.artifactRefs.filter(isImageArtifactRef);
  const fileRefs = item.artifactRefs.filter((ref) => missingSeat || !isImageArtifactRef(ref));
  const canInspectProcess = source !== null && !isOwner;

  if (
    !hasText &&
    item.artifactRefs.length === 0 &&
    !item.failedHandles?.length &&
    !item.unconfirmedHandles?.length
  ) {
    return null;
  }

  return (
    <div
      ref={measureBubble}
      data-testid={isOwner ? "room-chat-owner-bubble" : "room-chat-member-bubble"}
      data-room-seq={item.seq}
      data-room-lead={isLead ? "true" : undefined}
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
            "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border text-2xs font-semibold",
            item.isWorkflow
              ? "border-dashed border-border bg-transparent text-muted-foreground"
              : isLead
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
            "flex max-w-full flex-wrap items-center gap-1.5 text-2xs text-muted-foreground",
            isOwner ? "flex-row-reverse" : "flex-row",
          )}
        >
          <span className="font-medium text-foreground/80">{displayName}</span>
          {isLead ? <RoomLeadBadge /> : null}
          {item.visibility === "private" ? (
            <span className="shrink-0 rounded bg-muted px-1 text-3xs">{gt`Direct message`}</span>
          ) : null}
          {item.toHandles.length > 0 ? (
            <span className="truncate font-mono text-3xs">
              → {item.toHandles.map((h) => `@${h}`).join(" ")}
            </span>
          ) : null}
          {item.queuedHandles?.length ? (
            <span>
              {gt`Queued`} · {item.queuedHandles.join(", ")}
            </span>
          ) : null}
          {item.unconfirmedHandles?.length ? (
            <span>
              {item.unconfirmedHandles.join(", ")} · {m(roomUnconfirmedMessage)}
            </span>
          ) : null}
          {item.failedHandles?.length ? (
            <span>
              {gt`Failed`} ·{" "}
              {item.failures?.map((f) => f.handle + " · " + f.message).join(" / ") ??
                item.failedHandles.join(", ")}
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums">
            {formatShortTimestamp(item.createdAt, "locale")}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Copy`}
            onClick={() =>
              copyToClipboard(
                hasText
                  ? item.text
                  : item.artifactRefs
                      .map((ref) => ref.label || ref.path.split("/").at(-1))
                      .join("\n"),
                undefined,
              )
            }
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label={gt`Reply`} onClick={props.onReply}>
            <ReplyIcon />
          </Button>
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

        {props.cards?.map((card) => (
          <LinkCard
            key={
              "taskId" in card.target
                ? taskCompositeKey(card.target.environmentId, card.target.taskId)
                : `${card.target.environmentId}:${card.target.repository}:${card.target.number}`
            }
            card={card}
          />
        ))}
        {imageRefs.length > 0 ? (
          <div className={cn("flex flex-wrap gap-1.5", isOwner ? "justify-end" : "justify-start")}>
            {imageRefs.map((ref, index) => (
              <RoomImageArtifactCard
                key={`${item.id}:img:${ref.attachmentId ?? ref.path}`}
                index={index}
                gallery={gallery}
                artifactRef={ref}
                environmentId={
                  isOwner && ref.attachmentId ? fallbackEnvironmentId : targetEnvironmentId
                }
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
                      if (onOpenFile) onOpenFile(ref, isOwner && ref.attachmentId ? null : source);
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
  readonly leadSeatId: RoomSeatId;
  readonly onOpenThread: (target: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const ordered = orderRoomSeatsWithLeadFirst(props.seats, props.leadSeatId);
  if (ordered.length === 0) return null;
  return (
    <div
      data-testid="room-member-status-strip"
      className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/60 px-2 py-1.5"
    >
      {ordered.map((seat) => {
        const isLead = isLeadRoomSeat(seat, props.leadSeatId);
        return (
          <button
            key={seat.seatId}
            type="button"
            data-room-lead={isLead ? "true" : undefined}
            onClick={() =>
              props.onOpenThread({ environmentId: seat.environmentId, threadId: seat.threadId })
            }
            aria-label={`@${seat.handle} · ${seatStatusLabel(seat.state, gt)}`}
            className={cn(
              "inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              isLead
                ? "border-primary/35 bg-primary/10 text-primary hover:bg-primary/15 dark:border-info-foreground/40 dark:text-info-foreground"
                : "border-border/70 bg-muted/35 text-foreground/85 hover:bg-muted",
            )}
          >
            <span
              aria-hidden
              className={cn("size-1.5 shrink-0 rounded-full", seatStatusDotClass(seat.state))}
            />
            <span className={cn("max-w-28 truncate", isLead ? "font-semibold" : "font-medium")}>
              {seat.name || `@${seat.handle}`}
            </span>
            {isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
            <span
              className={cn(
                "text-3xs",
                isLead ? "text-primary/80 dark:text-info-foreground/90" : "text-muted-foreground",
              )}
            >
              {seatStatusLabel(seat.state, gt)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ProgressFoldRow(props: {
  readonly seq: number;
  readonly item: Extract<GroupChatFeedItem, { readonly type: "progress_fold" }>;
  readonly selected: boolean;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const count = props.item.messages.length;
  return (
    <div
      data-testid="room-chat-progress-fold"
      data-room-seq={props.seq}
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
          {formatShortTimestamp(props.item.createdAt, "locale")}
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
                <span className="tabular-nums">
                  {formatShortTimestamp(messageTimestampIso(msg.createdAt), "locale")}
                </span>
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

type RoomGroupChatProps = {
  readonly onReply?: (reply: RoomReply) => boolean;
  readonly findStepRef?: Ref<(delta: 1 | -1) => void> | undefined;
  readonly onFindClose?: (() => void) | undefined;
  readonly unconfirmedHandles?: readonly string[] | undefined;
  readonly background?: boolean | undefined;
  readonly messages?:
    | ReadonlyArray<
        Pick<
          OrchestrationV2ConversationMessage,
          "threadId" | "runId" | "role" | "streaming" | "text"
        > &
          Partial<Pick<OrchestrationV2ConversationMessage, "id">>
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
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });
  const markOwnerRead = useAtomCommand(roomsEnvironment.markOwnerRead, { reportFailure: false });

  const [lightboxPreview, setLightboxPreview] = useState<ExpandedImagePreview | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [hasNewBelow, setHasNewBelow] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const positioned = useRef(-1);
  const divider = useRef<HTMLDivElement>(null);
  const lastSeenSeqRef = useRef(0);
  const seenEntryKeysRef = useRef<Set<string>>(new Set());
  const contentRef = useRef<HTMLDivElement | null>(null);
  const contentHeight = useRef(0);
  const lastMarkedReadSeqRef = useRef(detail.room.ownerLastReadSeq);

  const history = useRoomHistory(environmentId, detail, scrollContainerRef, props.background);
  const { unread, generation, ready } = history;
  const { items, progress } = projectRoomConversation(
    environmentId,
    history.items,
    history.entries,
    detail.room,
    props.messages ?? [],
  );
  const envIds = new Set<EnvironmentId>([environmentId]);
  for (const seat of detail.seats) envIds.add(seat.environmentId);
  const boardSnapshots = useAtomValue(roomTaskboardSnapshotsAtom([...envIds].sort().join("\0")));
  const storedUnconfirmed = useAtomValue(roomUnconfirmedHandlesFor(environmentId, detail.room.id));
  const unconfirmedHandles = extractUnconfirmedHandles({
    unconfirmedHandles: [...(props.unconfirmedHandles ?? []), ...storedUnconfirmed],
  });
  const shells = useAtomValue(
    environmentThreadShells.roomLinkThreadsAtom(roomLinkThreadIds(history.items)),
  );
  const [selectCards] = useState(createRoomLinkCardsSelector);
  const messages = useMessages();
  // oxlint-disable-next-line t3code/no-manual-memo -- keep the full history scan independent of composer and scroll updates
  const cards = useMemo(() => {
    const seatEnvLabels = new Map<EnvironmentId, string>();
    for (const seat of detail.seats) {
      if (seat.environmentLabel && !seatEnvLabels.has(seat.environmentId)) {
        seatEnvLabels.set(seat.environmentId, seat.environmentLabel);
      }
    }
    const boardTasks: Array<
      TaskboardTask & {
        readonly environmentId: EnvironmentId;
        readonly environmentLabel?: string | undefined;
      }
    > = [];
    for (const [envId, result] of boardSnapshots) {
      const snapshot = AsyncResult.getOrElse(result, () => null);
      if (!snapshot) continue;
      const envLabel = seatEnvLabels.get(envId);
      for (const task of snapshot.tasks) {
        boardTasks.push({
          ...task,
          environmentId: envId,
          ...(envLabel ? { environmentLabel: envLabel } : {}),
        });
      }
    }
    return selectCards(environmentId, history.items, detail.seats, shells, boardTasks, messages);
  }, [environmentId, history.items, detail.seats, shells, boardSnapshots, messages, selectCards]);
  const now = useNowMinuteMs();
  // oxlint-disable-next-line t3code/no-manual-memo -- group the original history independently of live reply substitutions
  const days = useMemo(() => roomDayBreaks(history.items, new Date(now)), [history.items, now]);
  const find = useRoomFind({
    environmentId,
    detail,
    items,
    scroller: scrollContainerRef,
    stepRef: props.findStepRef,
    onClose: props.onFindClose,
  });
  const seatById = new Map(detail.seats.map((seat) => [seat.seatId, seat]));
  const leadSeat =
    seatById.get(detail.room.leadSeatId) ?? detail.seats.find((seat) => seat.role === "lead");
  const isPaused = detail.room.pausedAt != null;
  const dedupedEntries = dedupeRoomEntriesBySourceRunId(detail.entries);
  const streamingReply = selectRoomStreamingReply(
    leadSeat,
    environmentId,
    props.messages ?? [],
    dedupedEntries,
  );
  const liveActivity = selectRoomLiveActivity(detail.seats);
  const hasLiveStatus =
    liveActivity.active.length > 0 ||
    liveActivity.waitingForOwner.length > 0 ||
    liveActivity.activeSubagentCount > 0;
  // The composer below already asks for the lead's own approvals.
  const pendingRequests = detail.pendingRequests.filter(
    (request) => request.threadId !== detail.room.leadThreadId,
  );

  const scrollToBottom = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setIsNearBottom(true);
    setHasNewBelow(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- position the scroll container once its initial history is available
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !ready) return;
    const syncSeenEntryKeys = () => {
      const nextSeen = new Set<string>();
      for (const entry of detail.entries) {
        nextSeen.add(roomEntryCompositeKey(entry.roomId, entry.id));
      }
      seenEntryKeysRef.current = nextSeen;
    };
    if (positioned.current !== generation) {
      positioned.current = generation;
      lastSeenSeqRef.current = detail.latestSeq;
      syncSeenEntryKeys();
      const line = divider.current;
      el.scrollTop = line
        ? el.scrollTop + line.getBoundingClientRect().top - el.getBoundingClientRect().top - 12
        : el.scrollHeight;
      const near = el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_BOTTOM_THRESHOLD_PX;
      isNearBottomRef.current = near;
      setIsNearBottom(near);
      return;
    }
    const hasFreshEntry = detail.entries.some((entry) => {
      if (entry.seq <= lastSeenSeqRef.current) return false;
      return !seenEntryKeysRef.current.has(roomEntryCompositeKey(entry.roomId, entry.id));
    });
    if (detail.latestSeq > lastSeenSeqRef.current && hasFreshEntry) {
      lastSeenSeqRef.current = detail.latestSeq;
      syncSeenEntryKeys();
      if (isNearBottomRef.current && !find.open) {
        el.scrollTop = el.scrollHeight;
        setHasNewBelow(false);
      } else {
        setHasNewBelow(true);
      }
    } else if (detail.latestSeq > lastSeenSeqRef.current) {
      lastSeenSeqRef.current = detail.latestSeq;
      syncSeenEntryKeys();
    }
  }, [ready, detail.latestSeq, detail.entries, find.open, generation]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;

    // A queued scroll can see new layout before ResizeObserver reconciles the old bottom.
    if (contentRef.current?.offsetHeight !== contentHeight.current) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance <= SCROLL_BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = near;
    setIsNearBottom(near);
    if (near) setHasNewBelow(false);
  };

  const followContent = useEffectEvent((delta: number) => {
    const el = scrollContainerRef.current;
    if (!el || !ready) return;
    // The scroll offset can change before the corresponding scroll event reaches React.
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (!find.open && isNearBottomRef.current && gap <= Math.max(0, delta) + 2) {
      el.scrollTop = el.scrollHeight;
    } else {
      handleScroll();
      if (delta > 0 && pendingRequests.length > 0) setHasNewBelow(true);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the viewport pinned when cards, media or approvals change height after render
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    contentHeight.current = content.offsetHeight;
    return observeResize(content, () => {
      const previous = contentHeight.current;
      contentHeight.current = content.offsetHeight;
      if (contentHeight.current !== previous) followContent(contentHeight.current - previous);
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
  const readBlocked =
    !ready || !canOperate || props.background || find.open || lightboxPreview !== null;
  const eligible = canMarkRoomRead(detail, !readBlocked, isNearBottom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acknowledge only after the foreground viewport stays at the end
  useEffect(() => {
    const el = scrollContainerRef.current;
    const doc = el?.ownerDocument;
    const view = doc?.defaultView;
    if (!el || !doc || !view || !eligible) return;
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
      }, ROOM_READ_DELAY_MS);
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
  }, [eligible, detail.latestSeq]);

  const takeScrollControl = () => {
    if (positioned.current !== generation) {
      positioned.current = generation;
      lastSeenSeqRef.current = detail.latestSeq;
    }
  };

  return (
    <div
      data-testid="room-group-chat-view"
      className="relative mx-auto flex min-h-0 w-full max-w-(--chat-content-max-width) flex-1 flex-col bg-workspace"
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

      <RoomMemberStatusStrip
        seats={detail.seats}
        leadSeatId={detail.room.leadSeatId}
        onOpenThread={onOpenThread}
      />
      {unconfirmedHandles.length > 0 ? (
        <div
          role="status"
          data-testid="room-chat-unconfirmed-banner"
          className="mx-1 mb-2 flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
        >
          <span className="min-w-0 flex-1">
            <T>
              Delivery unconfirmed for{" "}
              <Var>
                <span className="font-medium">
                  {unconfirmedHandles.map((h) => `@${h}`).join(", ")}
                </span>
              </Var>
              . Paused. Verify receipt before resending.
            </T>
          </span>
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        data-thread-find-key={find.key}
        onWheel={takeScrollControl}
        onTouchMove={takeScrollControl}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) takeScrollControl();
        }}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp", "PageUp", "PageDown", "Home", "End"].includes(event.key))
            takeScrollControl();
        }}
        onScroll={handleScroll}
        data-testid="room-chat-scroll-container"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1 pt-4"
        style={{ paddingBottom: Math.max(16, bottomInset + 16) }}
      >
        <div ref={contentRef} className="flex flex-auto shrink-0 flex-col gap-5">
          {!find.open ? history.loadButton : null}
          {items.length === 0 && !streamingReply ? (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              <T>No room messages yet. Send a message below to @lead or any seat.</T>
            </div>
          ) : (
            items.flatMap((item) => {
              const fold = progress.get(item.seq);
              if (fold)
                return [
                  <ProgressFoldRow
                    key={fold.key}
                    item={fold}
                    selected={find.selected === item.seq}
                    seq={item.seq}
                  />,
                ];
              const day = days.get(item.seq);
              const before = (
                <Fragment key={`before-${item.id}`}>
                  {day ? (
                    <div className="text-center text-xs text-muted-foreground">
                      {day === "today"
                        ? gt`Today`
                        : day === "yesterday"
                          ? gt`Yesterday`
                          : day.toLocaleDateString()}
                    </div>
                  ) : null}
                  {item.seq === unread ? (
                    <div
                      ref={divider}
                      data-testid="room-unread"
                      className="flex items-center gap-3 text-xs text-primary before:h-px before:flex-1 before:bg-primary/30 after:h-px after:flex-1 after:bg-primary/30"
                    >{gt`New messages`}</div>
                  ) : null}
                </Fragment>
              );
              if (item.type === "system_line") {
                if (isRoomMilestone(item)) {
                  return [
                    before,
                    <div
                      key={item.id}
                      data-testid="room-chat-milestone"
                      data-room-seq={item.seq}
                      className={cn(
                        "flex items-center justify-center gap-2 py-0.5 text-3xs text-muted-foreground before:h-px before:flex-1 before:bg-border/60 after:h-px after:flex-1 after:bg-border/60",
                        find.selected === item.seq &&
                          "rounded-md bg-primary/10 ring-2 ring-primary/60",
                      )}
                    >
                      <span className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full border border-border/60 bg-muted/35 px-2.5 py-0.5">
                        <FlagIcon aria-hidden className="size-2.5 shrink-0 text-muted-foreground" />
                        <span
                          className={cn(
                            "min-w-0",
                            find.selected === item.seq ? "break-words" : "truncate",
                          )}
                        >
                          {item.text}
                        </span>
                        <span className="shrink-0 text-muted-foreground/70 tabular-nums">
                          {formatShortTimestamp(item.createdAt, "locale")}
                        </span>
                      </span>
                    </div>,
                  ];
                }
                return [
                  before,
                  <div
                    key={item.id}
                    data-testid="room-chat-system-line"
                    data-room-seq={item.seq}
                    className={cn(
                      "flex justify-center py-0.5",
                      find.selected === item.seq &&
                        "rounded-md bg-primary/10 ring-2 ring-primary/60",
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
                  </div>,
                ];
              }
              return [
                before,
                <TimelineBubble
                  leadSeatId={detail.room.leadSeatId}
                  key={item.id}
                  item={item}
                  cards={cards.get(item.seq)}
                  onReply={() => {
                    const reply = roomReplyFor(item, detail.seats);
                    if (!reply || isPaused)
                      toastManager.add({
                        type: "warning",
                        title: gt`Room recipient unavailable. Select a recipient before sending.`,
                      });
                    else if (!props.onReply?.(reply))
                      toastManager.add({ type: "warning", title: gt`The composer is not ready` });
                  }}
                  selected={find.selected === item.seq}
                  seat={item.fromSeatId ? seatById.get(item.fromSeatId) : undefined}
                  fallbackEnvironmentId={environmentId}
                  onOpenThread={onOpenThread}
                  onOpenFile={onOpenFile}
                  onPreviewImage={setLightboxPreview}
                />,
              ];
            })
          )}
          {streamingReply ? (
            <div
              data-testid="room-chat-streaming-reply"
              className="flex w-full justify-start gap-2.5"
            >
              <span
                aria-hidden
                className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-2xs font-semibold text-primary"
              >
                {(leadSeat?.name || leadSeat?.handle || "L").slice(0, 1).toUpperCase()}
              </span>
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <div className="flex max-w-full flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                  <span className="font-medium text-foreground/80">
                    {leadSeat?.name || leadSeat?.handle || gt`Lead`}
                  </span>
                  <RoomLeadBadge />
                  <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-px text-3xs text-primary">
                    <span aria-hidden className="size-1 rounded-full bg-primary" />
                    <T context="lead assistant reply currently streaming">Generating…</T>
                  </span>
                </div>
                <ChatMarkdown
                  text={streamingReply.text}
                  cwd={leadSeat?.worktreePath ?? undefined}
                  environmentId={environmentId}
                  threadRef={
                    leadSeat
                      ? { environmentId: leadSeat.environmentId, threadId: leadSeat.threadId }
                      : undefined
                  }
                  lineBreaks={shouldPreserveAssistantLineBreaks(streamingReply.text)}
                  headingLevelOffset={MESSAGE_HEADING_LEVEL}
                  parseRawHtml={false}
                  className="text-foreground"
                />
              </div>
            </div>
          ) : null}
          <div className="flex flex-col gap-3 empty:hidden">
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
            {hasLiveStatus ? (
              <RoomLiveStatus
                leadSeatId={detail.room.leadSeatId}
                seats={detail.seats}
                onOpenThread={onOpenThread}
              />
            ) : null}
          </div>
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

function LinkCard({ card }: { card: RoomLinkCard }) {
  const navigate = useNavigate();
  const { target, label, status, title, environmentLabel } = card;
  const Icon = "taskId" in target ? ListTodoIcon : PullRequestGlyph.pullRequest;
  return (
    <button
      type="button"
      className="flex w-full max-w-sm min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => {
        if ("taskId" in target)
          void navigate({
            to: "/board",
            search: { env: target.environmentId, taskId: target.taskId },
          });
        else
          void navigate({
            to: "/pull-requests",
            search: {
              involvement: "all",
              state: "all",
              selectedEnvironmentId: target.environmentId,
              selectedProjectId: target.projectId,
              selectedHost: target.host,
              repository: target.repository,
              number: target.number,
            },
          });
      }}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          <span>{environmentLabel ? `${label} · ${environmentLabel}` : label}</span>
          <span>{status}</span>
        </span>
        <span className="block truncate text-sm font-medium">{title}</span>
      </span>
    </button>
  );
}
