import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { useGT } from "gt-react";
import { useState, type KeyboardEvent } from "react";
import { cn } from "~/lib/utils";
import { EDGE_PATH_CLASS } from "./CanvasPresentation";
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
        styles.noDrag,
        styles.noPan,
        "w-32 rounded-md border border-ring bg-popover px-2 py-0.5 text-center text-xs text-popover-foreground shadow-sm outline-none",
      )}
    />
  );
}

export function CanvasCustomEdge({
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
  const label = edge?.label.trim() ?? "";
  const isEditing = data?.isEditing ?? false;
  const markerId = `t3-canvas-arrow-${id}`;

  const markerFillClass = selected
    ? "fill-primary"
    : kind === "conflict"
      ? "fill-destructive"
      : kind === "branch"
        ? "fill-info-foreground"
        : "fill-muted-foreground";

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
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" className={markerFillClass} />
        </marker>
      </defs>

      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={`url(#${markerId})`}
        interactionWidth={22}
        className={cn(EDGE_PATH_CLASS[kind], selected && styles.edgeSelected)}
      />

      {isEditing || label.length > 0 || selected ? (
        <EdgeLabelRenderer>
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className={cn(styles.noDrag, styles.noPan, "pointer-events-auto absolute z-10")}
          >
            {isEditing && data ? (
              <InlineEdgeLabelInput
                key={`${id}:${edge?.updatedAt ?? ""}`}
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
                className={cn(
                  "cursor-pointer rounded-full border bg-popover px-2.5 py-0.5 text-xs font-medium text-popover-foreground shadow-xs/5 transition-colors hover:border-primary",
                  kind === "conflict"
                    ? styles.edgeLabelConflict
                    : kind === "branch"
                      ? styles.edgeLabelBranch
                      : "border-border",
                  !label && "text-muted-foreground",
                )}
              >
                {label || gt("+ Label")}
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
