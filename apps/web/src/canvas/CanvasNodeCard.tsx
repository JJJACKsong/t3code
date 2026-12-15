import type { CanvasEdgeAnchorField } from "@t3tools/contracts";
import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, BotIcon, CrosshairIcon, XIcon } from "lucide-react";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { cn } from "~/lib/utils";
import {
  ANNOTATION_COLOR_HEX,
  CANVAS_RF_NO_DRAG,
  CanvasNodeKindIcon,
  NODE_KIND_LABELS,
  NODE_TONE_CLASS,
} from "./CanvasPresentation";
import {
  segmentAnchoredText,
  splitCanvasCardInlineText,
  type CanvasFlowNode,
  type CanvasPointerDraftSelection,
  type CanvasTextPointerItem,
} from "./canvas.logic";
import styles from "./canvas.module.css";

function mapTextareaSelectionToFieldSpan(
  draft: string,
  selStart: number,
  selEnd: number,
): {
  readonly parsed: { readonly title: string; readonly body: string };
  readonly field: CanvasEdgeAnchorField;
  readonly start: number;
  readonly end: number;
  readonly quote: string;
} | null {
  if (selEnd <= selStart) return null;
  const rawQuote = draft.slice(selStart, selEnd);
  const leadingWs = rawQuote.length - rawQuote.trimStart().length;
  const trailingWs = rawQuote.length - rawQuote.trimEnd().length;
  const adjStart = selStart + leadingWs;
  const adjEnd = selEnd - trailingWs;
  const quote = draft.slice(adjStart, adjEnd);
  if (!quote.trim() || quote.includes("\n")) return null;

  const parsed = splitCanvasCardInlineText(draft);
  if (!parsed) return null;

  const normalized = draft.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const firstNonEmptyIdx = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmptyIdx === -1) return null;

  // Compute exact character range of the title line in `normalized`.
  let titleLineOffset = 0;
  for (let i = 0; i < firstNonEmptyIdx; i += 1) {
    titleLineOffset += lines[i]!.length + 1;
  }
  const titleLine = lines[firstNonEmptyIdx]!;
  const titleTrimLead = titleLine.length - titleLine.trimStart().length;
  const titleStartInDraft = titleLineOffset + titleTrimLead;
  const titleEndInDraft = titleStartInDraft + parsed.title.length;

  if (adjStart >= titleStartInDraft && adjEnd <= titleEndInDraft) {
    const relStart = adjStart - titleStartInDraft;
    return {
      parsed,
      field: "title",
      start: relStart,
      end: relStart + quote.length,
      quote,
    };
  }

  // Otherwise locate within `parsed.body`.
  const bodyIdx = parsed.body.indexOf(quote);
  if (bodyIdx !== -1) {
    return {
      parsed,
      field: "body",
      start: bodyIdx,
      end: bodyIdx + quote.length,
      quote,
    };
  }
  return null;
}

function readDomSelectionRangeInContainer(
  container: HTMLElement,
): { readonly start: number; readonly end: number; readonly quote: string } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return null;
  }
  const beforeRange = document.createRange();
  beforeRange.selectNodeContents(container);
  beforeRange.setEnd(range.startContainer, range.startOffset);
  const rawStart = beforeRange.toString().length;
  const selectedText = range.toString();
  const leadingWs = selectedText.length - selectedText.trimStart().length;
  const trailingWs = selectedText.length - selectedText.trimEnd().length;
  const quote = selectedText.trim();
  if (!quote || quote.includes("\n")) return null;
  const start = rawStart + leadingWs;
  const end = rawStart + selectedText.length - trailingWs;
  if (end <= start) return null;
  return { start, end, quote };
}

function InlineNodeTitleInput({
  nodeId,
  initialTitle,
  initialBody,
  placeholder,
  ariaLabel,
  onCommit,
  onCancel,
  onStartPointerFromSpan,
}: {
  readonly nodeId: string;
  readonly initialTitle: string;
  readonly initialBody: string;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly onCommit: (nextTitle: string, nextBody: string) => void;
  readonly onCancel: () => void;
  readonly onStartPointerFromSpan?: (
    selection: CanvasPointerDraftSelection,
    pendingContent?: { readonly title: string; readonly body: string },
  ) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(() =>
    initialBody.trim() ? `${initialTitle}\n${initialBody}` : initialTitle,
  );
  const [selectionSpan, setSelectionSpan] = useState<{
    readonly start: number;
    readonly end: number;
  } | null>(null);
  const pointerActionTriggeredRef = useRef(false);

  const selectedMapping =
    selectionSpan && onStartPointerFromSpan
      ? mapTextareaSelectionToFieldSpan(draft, selectionSpan.start, selectionSpan.end)
      : null;

  const commit = () => {
    if (pointerActionTriggeredRef.current) return;
    const parsed = splitCanvasCardInlineText(draft);
    if (!parsed) {
      onCancel();
      return;
    }
    onCommit(parsed.title, parsed.body);
  };

  const triggerPointerFromSelection = () => {
    if (!selectedMapping || !onStartPointerFromSpan) return;
    pointerActionTriggeredRef.current = true;
    onStartPointerFromSpan(
      {
        sourceNodeId: nodeId,
        field: selectedMapping.field,
        start: selectedMapping.start,
        end: selectedMapping.end,
        quote: selectedMapping.quote,
      },
      selectedMapping.parsed,
    );
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "l" && selectedMapping) {
      event.preventDefault();
      triggerPointerFromSelection();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="relative flex flex-col gap-1">
      {selectedMapping ? (
        <div className="flex items-center justify-end">
          <button
            type="button"
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              triggerPointerFromSelection();
            }}
            className={cn(
              CANVAS_RF_NO_DRAG,
              "inline-flex cursor-pointer items-center gap-1 rounded-full border border-primary/40 bg-primary px-2 py-0.5 text-2xs font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90",
            )}
          >
            <CrosshairIcon aria-hidden className="size-3" />
            <span className="max-w-36 truncate">
              {gt("Point")} “{selectedMapping.quote}”
            </span>
          </button>
        </div>
      ) : null}
      <textarea
        autoFocus
        rows={initialBody.trim() ? 3 : 2}
        value={draft}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value);
          setSelectionSpan(null);
        }}
        onSelect={(event) => {
          const el = event.currentTarget;
          if (el.selectionEnd > el.selectionStart) {
            setSelectionSpan({ start: el.selectionStart, end: el.selectionEnd });
          } else {
            setSelectionSpan(null);
          }
        }}
        onFocus={(event) => {
          if (!initialBody.trim()) {
            event.currentTarget.select();
          }
        }}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        className={cn(
          styles.nodeTitle,
          CANVAS_RF_NO_DRAG,
          "field-sizing-content -mx-1.5 max-h-40 w-full resize-none rounded-md border border-ring bg-background px-1.5 py-0.5 whitespace-pre-wrap text-foreground outline-none",
        )}
      />
    </div>
  );
}

function renderSegmentedText(input: {
  readonly text: string;
  readonly field: CanvasEdgeAnchorField;
  readonly pointers: ReadonlyArray<CanvasTextPointerItem>;
  readonly onHoverPointerEdge?: (edgeId: string | null) => void;
  readonly onFocusPointerTarget?: (
    targetNodeId: string,
    targetAnnotationId?: string | null,
  ) => void;
  readonly onDeletePointerEdge?: (edgeId: string) => void;
  readonly removeLabel: string;
}): ReactNode {
  const segments = segmentAnchoredText(input.text, input.pointers, input.field);
  if (segments.length === 1 && segments[0]!.type === "text") {
    return input.text;
  }
  return segments.map((segment) => {
    if (segment.type === "text") {
      return <span key={`t-${segment.start}`}>{segment.text}</span>;
    }
    const { pointer } = segment;
    const palette = ANNOTATION_COLOR_HEX[pointer.color];
    const targetSuffix =
      pointer.targetAnnotationIndex !== null ? ` #${pointer.targetAnnotationIndex}` : "";
    return (
      <span
        key={pointer.edgeId}
        aria-label={`${pointer.quote} → ${pointer.targetTitle}${targetSuffix}`}
        onMouseEnter={() => input.onHoverPointerEdge?.(pointer.edgeId)}
        onMouseLeave={() => input.onHoverPointerEdge?.(null)}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          input.onFocusPointerTarget?.(pointer.targetId, pointer.targetAnnotationId);
        }}
        style={{
          backgroundColor: `${palette.stroke}1f`,
          borderColor: `${palette.stroke}75`,
        }}
        className={cn(
          CANVAS_RF_NO_DRAG,
          "group/chip mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-md border px-1 py-0 align-baseline font-medium text-foreground transition-colors hover:brightness-95",
        )}
      >
        <span
          style={{ backgroundColor: palette.stroke, color: palette.textOnFill }}
          className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-bold tabular-nums"
        >
          {pointer.index}
        </span>
        <span>{segment.text}</span>
        {pointer.targetAnnotationIndex !== null ? (
          <span className="font-mono text-3xs opacity-75">#{pointer.targetAnnotationIndex}</span>
        ) : null}
        {input.onDeletePointerEdge ? (
          <button
            type="button"
            aria-label={input.removeLabel}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              input.onDeletePointerEdge?.(pointer.edgeId);
            }}
            className="hidden size-3.5 cursor-pointer items-center justify-center rounded-full opacity-70 hover:bg-foreground/15 hover:opacity-100 group-hover/chip:inline-flex"
          >
            <XIcon className="size-2.5" />
          </button>
        ) : null}
      </span>
    );
  });
}

export const CanvasNodeCard = memo(function CanvasNodeCard({
  id,
  data,
  selected,
}: NodeProps<CanvasFlowNode>) {
  const gt = useGT();
  const resolve = useMessages();
  const {
    node,
    isEditing,
    textPointers = [],
    isPickingText = false,
    isPointingActive = false,
    isPointingSource = false,
    isHighlightedPointerTarget = false,
    onCommitTitle,
    onCommitContent,
    onCancelEdit,
    onStartEdit,
    onOpenLinkedTask,
    onStartTextPick,
    onCancelTextPick,
    onStartPointerFromSpan,
    onPickPointerTarget,
    onHoverPointerEdge,
    onFocusPointerTarget,
    onDeletePointerEdge,
  } = data;
  const kindLabel = resolve(NODE_KIND_LABELS[node.kind]);
  const titleTextRef = useRef<HTMLDivElement | null>(null);
  const bodyTextRef = useRef<HTMLParagraphElement | null>(null);

  const [altSelectingField, setAltSelectingField] = useState<CanvasEdgeAnchorField | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release temporary selection even when the mouse leaves the card
  useEffect(() => {
    if (!altSelectingField) return;
    const reset = () => setAltSelectingField(null);
    window.addEventListener("mouseup", reset);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("mouseup", reset);
      window.removeEventListener("blur", reset);
    };
  }, [altSelectingField]);
  const isTargetCandidate = isPointingActive && !isPointingSource;

  const handleFieldMouseUp = (field: CanvasEdgeAnchorField) => (event: MouseEvent) => {
    if ((!isPickingText && altSelectingField !== field) || !onStartPointerFromSpan) return;
    setAltSelectingField(null);
    event.stopPropagation();
    const container = field === "title" ? titleTextRef.current : bodyTextRef.current;
    if (!container) return;
    const span = readDomSelectionRangeInContainer(container);
    if (!span) return;
    window.getSelection()?.removeAllRanges();
    onStartPointerFromSpan({
      sourceNodeId: id,
      field,
      start: span.start,
      end: span.end,
      quote: span.quote,
    });
  };

  return (
    <div
      data-canvas-node-id={id}
      onClick={
        isTargetCandidate
          ? (event) => {
              event.stopPropagation();
              onPickPointerTarget?.(id, null);
            }
          : undefined
      }
      onDoubleClick={(event) => {
        if (isPointingActive || isPickingText) return;
        event.stopPropagation();
        onStartEdit(id);
      }}
      className={cn(
        styles.nodeCard,
        NODE_TONE_CLASS[node.color],
        "group/card relative flex h-full w-full flex-col gap-2 rounded-xl border text-left shadow-xs/5 transition-colors",
        isHighlightedPointerTarget
          ? "border-primary ring-2 ring-primary/70"
          : isTargetCandidate
            ? "cursor-crosshair border-primary/60 hover:border-primary hover:ring-2 hover:ring-primary/55"
            : isPickingText || isPointingSource
              ? "border-primary ring-2 ring-primary/50"
              : selected
                ? "border-primary ring-2 ring-ring/45"
                : "hover:border-foreground/25",
      )}
    >
      <NodeResizer
        isVisible={Boolean(selected) && !isPointingActive}
        minWidth={200}
        minHeight={108}
      />

      <Handle id="top" type="source" position={Position.Top} />
      <Handle id="right" type="source" position={Position.Right} />
      <Handle id="bottom" type="source" position={Position.Bottom} />
      <Handle id="left" type="source" position={Position.Left} />

      <div className="flex min-h-5 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <CanvasNodeKindIcon kind={node.kind} />
          <span className="truncate font-medium">{kindLabel}</span>
          <span className="font-mono text-2xs tabular-nums opacity-75">{node.id}</span>
          {node.createdBy === "agent" ? (
            <BotIcon aria-label={gt("Created by agent")} className="size-3 shrink-0 text-primary" />
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isEditing && !isPointingActive && onStartTextPick ? (
            <button
              type="button"
              aria-label={gt("Highlight text to point to an image or node (L)")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                if (isPickingText) onCancelTextPick?.();
                else onStartTextPick(id);
              }}
              className={cn(
                CANVAS_RF_NO_DRAG,
                "inline-flex cursor-pointer items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-2xs font-medium transition-opacity focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                isPickingText
                  ? "border-primary bg-primary text-primary-foreground opacity-100"
                  : cn(
                      "border-border/80 bg-background/85 text-muted-foreground hover:border-primary/50 hover:text-foreground",
                      selected ? "opacity-100" : "opacity-0 group-hover/card:opacity-100",
                    ),
              )}
            >
              <CrosshairIcon aria-hidden className="size-3" />
              <span>{isPickingText ? gt("Select text") : gt("Point")}</span>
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

      {isPickingText ? (
        <div className="rounded-md border border-primary/30 bg-primary/10 px-2 py-1 text-2xs text-primary">
          {gt("Drag to highlight a word below to link it to a target")}
        </div>
      ) : null}

      {isEditing ? (
        <InlineNodeTitleInput
          key={node.id}
          nodeId={id}
          initialTitle={node.title}
          initialBody={node.body}
          placeholder={gt("Node title...")}
          ariaLabel={gt("Node title")}
          onCommit={(nextTitle, nextBody) => {
            if (onCommitContent) {
              onCommitContent(id, nextTitle, nextBody);
            } else {
              onCommitTitle(id, nextTitle);
            }
          }}
          onCancel={onCancelEdit}
          {...(onStartPointerFromSpan ? { onStartPointerFromSpan } : {})}
        />
      ) : (
        <>
          <div
            ref={titleTextRef}
            onPointerDown={(event) => {
              if (isPickingText) event.stopPropagation();
              else if (
                !isEditing &&
                !isPointingActive &&
                onStartPointerFromSpan &&
                event.altKey &&
                event.button === 0
              ) {
                event.stopPropagation();
                setAltSelectingField("title");
              }
            }}
            onMouseDown={(event) => {
              if (
                isPickingText ||
                altSelectingField === "title" ||
                (!isEditing &&
                  !isPointingActive &&
                  onStartPointerFromSpan &&
                  event.altKey &&
                  event.button === 0)
              ) {
                event.stopPropagation();
              }
            }}
            onPointerCancel={() => setAltSelectingField(null)}
            onMouseUp={handleFieldMouseUp("title")}
            className={cn(
              styles.nodeTitle,
              isPickingText || altSelectingField === "title"
                ? cn(CANVAS_RF_NO_DRAG, "cursor-text select-text text-foreground")
                : "line-clamp-3 text-foreground",
            )}
          >
            {isPickingText || altSelectingField === "title"
              ? node.title
              : renderSegmentedText({
                  text: node.title,
                  field: "title",
                  pointers: textPointers,
                  ...(onHoverPointerEdge ? { onHoverPointerEdge } : {}),
                  ...(onFocusPointerTarget ? { onFocusPointerTarget } : {}),
                  ...(onDeletePointerEdge ? { onDeletePointerEdge } : {}),
                  removeLabel: gt("Remove pointer"),
                })}
          </div>
          {node.body.trim() ? (
            <p
              ref={bodyTextRef}
              onPointerDown={(event) => {
                if (isPickingText) event.stopPropagation();
                else if (
                  !isEditing &&
                  !isPointingActive &&
                  onStartPointerFromSpan &&
                  event.altKey &&
                  event.button === 0
                ) {
                  event.stopPropagation();
                  setAltSelectingField("body");
                }
              }}
              onMouseDown={(event) => {
                if (
                  isPickingText ||
                  altSelectingField === "body" ||
                  (!isEditing &&
                    !isPointingActive &&
                    onStartPointerFromSpan &&
                    event.altKey &&
                    event.button === 0)
                ) {
                  event.stopPropagation();
                }
              }}
              onPointerCancel={() => setAltSelectingField(null)}
              onMouseUp={handleFieldMouseUp("body")}
              className={cn(
                styles.nodeBody,
                isPickingText || altSelectingField === "body"
                  ? cn(
                      CANVAS_RF_NO_DRAG,
                      "cursor-text whitespace-pre-wrap select-text text-muted-foreground",
                    )
                  : "line-clamp-6 whitespace-pre-wrap text-muted-foreground",
              )}
            >
              {isPickingText || altSelectingField === "body"
                ? node.body
                : renderSegmentedText({
                    text: node.body,
                    field: "body",
                    pointers: textPointers,
                    ...(onHoverPointerEdge ? { onHoverPointerEdge } : {}),
                    ...(onFocusPointerTarget ? { onFocusPointerTarget } : {}),
                    ...(onDeletePointerEdge ? { onDeletePointerEdge } : {}),
                    removeLabel: gt("Remove pointer"),
                  })}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
});
