import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  ImageIcon,
  ImageOffIcon,
  MessageSquarePlusIcon,
  RotateCwIcon,
} from "lucide-react";
import { memo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useAssetUrlRefresh, useAssetUrlState } from "~/assets/assetUrls";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { CanvasAnnotationOverlay } from "./CanvasAnnotationOverlay";
import { ANNOTATION_COLOR_HEX, CANVAS_RF_NO_DRAG, NODE_TONE_CLASS } from "./CanvasPresentation";
import type { CanvasFlowNode } from "./canvas.logic";
import styles from "./canvas.module.css";

const MAX_CARD_ANNOTATION_PREVIEW = 3;

function InlineImageTitleInput({
  initialTitle,
  placeholder,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  readonly initialTitle: string;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly onCommit: (nextTitle: string) => void;
  readonly onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initialTitle);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      onCancel();
      return;
    }
    onCommit(trimmed);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <input
      type="text"
      autoFocus
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={commit}
      onKeyDown={handleKeyDown}
      className={cn(
        CANVAS_RF_NO_DRAG,
        "min-w-0 flex-1 rounded-md border border-ring bg-background px-1.5 py-0.5 text-xs font-medium text-foreground outline-none",
      )}
    />
  );
}

export const CanvasImageNode = memo(function CanvasImageNode({
  id,
  data,
  selected,
}: NodeProps<CanvasFlowNode>) {
  const gt = useGT();
  const {
    environmentId,
    node,
    isEditing,
    isPointingActive = false,
    isPointingSource = false,
    isHighlightedPointerTarget = false,
    highlightedAnnotationId = null,
    onCommitTitle,
    onCancelEdit,
    onStartEdit,
    onOpenLinkedTask,
    onOpenAnnotator,
    onPickPointerTarget,
  } = data;

  const image = node.image;
  const resource = image
    ? ({ _tag: "attachment", attachmentId: image.attachmentId } as const)
    : null;
  const assetState = useAssetUrlState(environmentId, resource);
  const refreshAssetUrl = useAssetUrlRefresh(environmentId, resource);
  const [hoveredSummaryAnnotationId, setHoveredSummaryAnnotationId] = useState<string | null>(null);
  const [failedAttachmentId, setFailedAttachmentId] = useState<string | null>(null);

  const imageSrc = assetState._tag === "Success" ? assetState.url : null;
  const imageLoadError = image !== null && failedAttachmentId === image.attachmentId;
  const annotations = image?.annotations ?? [];
  const annotationCount = annotations.length;
  const previewAnnotations = annotations.slice(0, MAX_CARD_ANNOTATION_PREVIEW);
  const overflowCount = Math.max(0, annotationCount - previewAnnotations.length);
  const isTargetCandidate = isPointingActive && !isPointingSource;

  const handleAnnotationSelect = (annotationId: string) => {
    if (isTargetCandidate && onPickPointerTarget) {
      onPickPointerTarget(id, annotationId);
      return;
    }
    onOpenAnnotator(id, annotationId);
  };

  return (
    <div
      data-canvas-node-id={id}
      data-canvas-image-node=""
      onClick={
        isTargetCandidate
          ? (event) => {
              event.stopPropagation();
              onPickPointerTarget?.(id, null);
            }
          : undefined
      }
      className={cn(
        NODE_TONE_CLASS[node.color],
        "relative flex h-full w-full flex-col rounded-xl border text-left shadow-xs/5 transition-colors",
        isHighlightedPointerTarget
          ? "border-primary ring-2 ring-primary/70"
          : isTargetCandidate
            ? "cursor-crosshair border-primary/60 hover:border-primary hover:ring-2 hover:ring-primary/55"
            : selected
              ? "border-primary ring-2 ring-ring/45"
              : "hover:border-foreground/25",
      )}
    >
      <NodeResizer
        isVisible={Boolean(selected) && !isPointingActive}
        minWidth={200}
        minHeight={150}
      />

      <Handle id="top" type="source" position={Position.Top} />
      <Handle id="right" type="source" position={Position.Right} />
      <Handle id="bottom" type="source" position={Position.Bottom} />
      <Handle id="left" type="source" position={Position.Left} />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
        {/* Header bar */}
        <div
          onDoubleClick={(event) => {
            if (isPointingActive) return;
            event.stopPropagation();
            onStartEdit(id);
          }}
          className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
            <ImageIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            {isEditing ? (
              <InlineImageTitleInput
                key={node.id}
                initialTitle={node.title}
                placeholder={gt("Image title...")}
                ariaLabel={gt("Image title")}
                onCommit={(nextTitle) => onCommitTitle(id, nextTitle)}
                onCancel={onCancelEdit}
              />
            ) : (
              <span className="truncate font-medium text-foreground">{node.title}</span>
            )}
            <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums opacity-75">
              {node.id}
            </span>
            {node.createdBy === "agent" ? (
              <BotIcon
                aria-label={gt("Created by agent")}
                className="size-3 shrink-0 text-primary"
              />
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {image && !isPointingActive ? (
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenAnnotator(id);
                }}
                aria-label={gt("Annotate image")}
                className={cn(
                  CANVAS_RF_NO_DRAG,
                  "inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-background/80 px-1.5 py-0.5 text-2xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                )}
              >
                <MessageSquarePlusIcon aria-hidden className="size-3 text-primary" />
                <span>{annotationCount > 0 ? String(annotationCount) : gt("Annotate")}</span>
              </button>
            ) : null}

            {node.linkedTaskId !== null ? (
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenLinkedTask(node.linkedTaskId!);
                }}
                className={cn(
                  CANVAS_RF_NO_DRAG,
                  "inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-sm border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-mono text-2xs font-medium text-primary tabular-nums transition-colors hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                )}
              >
                <span>#{node.linkedTaskId}</span>
                <ArrowUpRightIcon aria-hidden className="size-2.5" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Image stage with live vector annotation overlay */}
        <div
          onDoubleClick={(event) => {
            if (isPointingActive) return;
            event.stopPropagation();
            if (image) onOpenAnnotator(id);
          }}
          className={cn(
            styles.imageStage,
            "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/30 p-1.5",
          )}
        >
          {!image ? (
            <div className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
              <ImageOffIcon aria-hidden className="size-5" />
              <span>{gt("Image unavailable")}</span>
            </div>
          ) : assetState._tag === "Failure" || imageLoadError ? (
            <div className="flex flex-col items-center gap-2 p-2 text-center text-xs text-muted-foreground">
              <ImageOffIcon aria-hidden className="size-5" />
              <span>{gt("Failed to load image")}</span>
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  setFailedAttachmentId(null);
                  void refreshAssetUrl();
                }}
                className={cn(
                  CANVAS_RF_NO_DRAG,
                  "inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-2xs font-medium text-foreground hover:bg-accent",
                )}
              >
                <RotateCwIcon aria-hidden className="size-3" />
                <span>{gt("Retry")}</span>
              </button>
            </div>
          ) : imageSrc === null ? (
            <Spinner className="size-4" />
          ) : (
            <div
              style={
                {
                  "--canvas-image-aspect": String(image.width / image.height),
                } as CSSProperties
              }
              className={cn(styles.imageAspectFrame, "relative overflow-hidden rounded-md")}
            >
              <img
                src={imageSrc}
                alt={node.title}
                draggable={false}
                decoding="async"
                onLoad={() => setFailedAttachmentId(null)}
                onError={() => setFailedAttachmentId(image.attachmentId)}
                className="block h-full w-full object-fill select-none"
              />
              {annotationCount > 0 ? (
                <CanvasAnnotationOverlay
                  imageWidth={image.width}
                  imageHeight={image.height}
                  annotations={annotations}
                  selectedId={highlightedAnnotationId}
                  hoveredId={highlightedAnnotationId ?? hoveredSummaryAnnotationId}
                  onHoverAnnotation={setHoveredSummaryAnnotationId}
                  compact
                  idPrefix={`card-${node.id}`}
                  onSelectAnnotation={handleAnnotationSelect}
                />
              ) : null}
            </div>
          )}
        </div>

        {/* Compact annotation summary strip directly visible on the canvas card */}
        {previewAnnotations.length > 0 ? (
          <div className="flex shrink-0 flex-col gap-0.5 border-t border-border/50 bg-background/55 px-2 py-1.5">
            {previewAnnotations.map((annotation, index) => {
              const colors = ANNOTATION_COLOR_HEX[annotation.color];
              const isHighlighted =
                highlightedAnnotationId === annotation.id ||
                hoveredSummaryAnnotationId === annotation.id;
              const summaryText = annotation.text.trim().replaceAll(/\s*\n\s*/g, " ");
              return (
                <button
                  key={annotation.id}
                  onMouseEnter={() => setHoveredSummaryAnnotationId(annotation.id)}
                  onMouseLeave={() => setHoveredSummaryAnnotationId(null)}
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    handleAnnotationSelect(annotation.id);
                  }}
                  className={cn(
                    CANVAS_RF_NO_DRAG,
                    "flex w-full cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-left text-2xs transition-colors",
                    isHighlighted
                      ? "bg-primary/15 text-foreground ring-1 ring-primary/50"
                      : "text-foreground/90 hover:bg-accent/70",
                  )}
                >
                  <span
                    style={{ backgroundColor: colors.stroke, color: colors.textOnFill }}
                    className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs font-bold tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{summaryText || gt("No note")}</span>
                </button>
              );
            })}
            {overflowCount > 0 ? (
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenAnnotator(id);
                }}
                className={cn(
                  CANVAS_RF_NO_DRAG,
                  "cursor-pointer px-1 pt-0.5 text-left text-3xs font-medium text-muted-foreground hover:text-foreground",
                )}
              >
                +{overflowCount} {gt("more")}
              </button>
            ) : null}
          </div>
        ) : null}

        {node.body.trim() ? (
          <div className="shrink-0 border-t border-border/50 px-2.5 py-1.5">
            <p
              className={cn(
                styles.nodeBody,
                "line-clamp-3 whitespace-pre-wrap text-muted-foreground",
              )}
            >
              {node.body}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
});
