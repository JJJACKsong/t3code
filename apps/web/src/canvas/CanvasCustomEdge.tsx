import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { useGT } from "gt-react";
import { memo, useState, type KeyboardEvent } from "react";
import { cn } from "~/lib/utils";
import { ANNOTATION_COLOR_HEX, CANVAS_RF_NO_DRAG, EDGE_PATH_CLASS } from "./CanvasPresentation";
import type { CanvasFlowEdge } from "./canvas.logic";
import styles from "./canvas.module.css";

function InlineEdgeLabelInput({
  initialLabel,
  placeholder,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  readonly initialLabel: string;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly onCommit: (nextLabel: string) => void;
  readonly onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initialLabel);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      onCommit(draft.trim());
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
      onBlur={() => onCommit(draft.trim())}
      onKeyDown={handleKeyDown}
      className={cn(
        CANVAS_RF_NO_DRAG,
        "w-32 rounded-md border border-ring bg-popover px-2 py-0.5 text-center text-xs text-popover-foreground shadow-sm outline-none",
      )}
    />
  );
}

export const CanvasCustomEdge = memo(function CanvasCustomEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<CanvasFlowEdge>) {
  const gt = useGT();
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const edge = data?.edge;
  const kind = edge?.kind ?? "flow";
  const anchor = edge?.anchor ?? null;
  const isPointerHighlighted = data?.isPointerHighlighted ?? false;
  const pointerIndex = data?.pointerIndex ?? null;
  const targetAnnotationIndex = data?.targetAnnotationIndex ?? null;
  const label = edge?.label.trim() ?? "";
  const isEditing = data?.isEditing ?? false;
  const markerId = `t3-canvas-arrow-${id}`;
  const anchorHex = anchor ? ANNOTATION_COLOR_HEX[anchor.color].stroke : null;
  const anchorTextOnFill = anchor ? ANNOTATION_COLOR_HEX[anchor.color].textOnFill : null;

  const markerFillClass =
    selected || isPointerHighlighted
      ? "fill-primary"
      : kind === "conflict"
        ? "fill-destructive"
        : kind === "branch"
          ? "fill-info-foreground"
          : "fill-muted-foreground";

  const anchoredStyle = anchorHex
    ? {
        stroke: anchorHex,
        strokeWidth: isPointerHighlighted || selected ? 2.75 : 1.75,
        strokeOpacity: isPointerHighlighted || selected ? 1 : 0.45,
        strokeDasharray: isPointerHighlighted || selected ? undefined : "4 3",
      }
    : undefined;

  const showLabelPill =
    isEditing || label.length > 0 || selected || isPointerHighlighted || anchor !== null;

  return (
    <>
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path
            d="M 1 1.5 L 9 5 L 1 8.5 z"
            style={anchorHex ? { fill: anchorHex } : undefined}
            className={anchorHex ? undefined : markerFillClass}
          />
        </marker>
      </defs>

      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={`url(#${markerId})`}
        interactionWidth={22}
        style={anchoredStyle}
        className={cn(
          !anchorHex && EDGE_PATH_CLASS[kind],
          !anchorHex && (selected || isPointerHighlighted) && styles.edgeSelected,
        )}
      />

      {showLabelPill ? (
        <EdgeLabelRenderer>
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className={cn(CANVAS_RF_NO_DRAG, "pointer-events-auto absolute z-10")}
          >
            {isEditing && data ? (
              <InlineEdgeLabelInput
                key={id}
                initialLabel={edge?.label ?? ""}
                placeholder={gt("Relationship...")}
                ariaLabel={gt("Edge relationship label")}
                onCommit={(nextLabel) => data.onCommitLabel(id, nextLabel)}
                onCancel={data.onCancelEdit}
              />
            ) : (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  data?.onStartEdit(id);
                }}
                style={
                  anchorHex
                    ? {
                        borderColor:
                          isPointerHighlighted || selected ? anchorHex : `${anchorHex}66`,
                      }
                    : undefined
                }
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-full border bg-popover px-2 py-0.5 text-xs font-medium text-popover-foreground shadow-xs/5 transition-all hover:border-primary",
                  !anchorHex &&
                    (kind === "conflict"
                      ? styles.edgeLabelConflict
                      : kind === "branch"
                        ? styles.edgeLabelBranch
                        : "border-border"),
                  anchor && !isPointerHighlighted && !selected && "opacity-75 hover:opacity-100",
                  isPointerHighlighted && "scale-105 shadow-sm",
                  !label && !anchor && "text-muted-foreground",
                )}
              >
                {anchor && pointerIndex !== null && anchorHex && anchorTextOnFill ? (
                  <span
                    style={{ backgroundColor: anchorHex, color: anchorTextOnFill }}
                    className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full text-3xs font-bold tabular-nums"
                  >
                    {pointerIndex}
                  </span>
                ) : null}
                <span>
                  {label || (anchor ? anchor.quote : gt("+ Label"))}
                  {targetAnnotationIndex !== null && !label.includes(`#${targetAnnotationIndex}`)
                    ? ` → #${targetAnnotationIndex}`
                    : ""}
                </span>
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});
