import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import { useGT } from "gt-react";
import { FolderIcon } from "lucide-react";
import { memo, useState, type KeyboardEvent } from "react";
import { cn } from "~/lib/utils";
import { CANVAS_RF_NO_DRAG, GROUP_TONE_CLASS } from "./CanvasPresentation";
import type { CanvasFlowNode } from "./canvas.logic";
import styles from "./canvas.module.css";

function InlineGroupTitleInput({
  initialTitle,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  readonly initialTitle: string;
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
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={commit}
      onKeyDown={handleKeyDown}
      className={cn(
        styles.nodeTitle,
        CANVAS_RF_NO_DRAG,
        "min-w-0 flex-1 rounded-md border border-ring bg-background px-1.5 py-0.5 text-foreground outline-none",
      )}
    />
  );
}

export const CanvasGroupNode = memo(function CanvasGroupNode({
  id,
  data,
  selected,
}: NodeProps<CanvasFlowNode>) {
  const gt = useGT();
  const {
    node,
    isEditing,
    isPointingActive = false,
    isPointingSource = false,
    isHighlightedPointerTarget = false,
    onCommitTitle,
    onCancelEdit,
    onStartEdit,
    onPickPointerTarget,
  } = data;
  const isTargetCandidate = isPointingActive && !isPointingSource;

  return (
    <div
      data-canvas-group-id={id}
      onClick={
        isTargetCandidate
          ? (event) => {
              event.stopPropagation();
              onPickPointerTarget?.(id, null);
            }
          : undefined
      }
      className={cn(
        GROUP_TONE_CLASS[node.color],
        "relative flex h-full w-full flex-col rounded-2xl border border-dashed transition-colors",
        isHighlightedPointerTarget
          ? "border-primary ring-2 ring-primary/70"
          : isTargetCandidate
            ? "cursor-crosshair border-primary/60 hover:border-primary hover:ring-2 hover:ring-primary/50"
            : selected
              ? "border-primary ring-2 ring-ring/40"
              : "hover:border-foreground/30",
      )}
    >
      <NodeResizer
        isVisible={Boolean(selected) && !isPointingActive}
        minWidth={280}
        minHeight={180}
      />

      <Handle id="top" type="source" position={Position.Top} />
      <Handle id="right" type="source" position={Position.Right} />
      <Handle id="bottom" type="source" position={Position.Bottom} />
      <Handle id="left" type="source" position={Position.Left} />

      <div
        onDoubleClick={(event) => {
          event.stopPropagation();
          onStartEdit(id);
        }}
        className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-border/50 px-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          {isEditing ? (
            <InlineGroupTitleInput
              key={node.id}
              initialTitle={node.title}
              ariaLabel={gt("Group title")}
              onCommit={(nextTitle) => onCommitTitle(id, nextTitle)}
              onCancel={onCancelEdit}
            />
          ) : (
            <span className={cn(styles.nodeTitle, "truncate text-foreground")}>{node.title}</span>
          )}
        </div>
        <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
          {node.id}
        </span>
      </div>
    </div>
  );
});
