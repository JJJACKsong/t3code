import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, BotIcon } from "lucide-react";
import { memo, useState, type KeyboardEvent } from "react";
import { cn } from "~/lib/utils";
import {
  CANVAS_RF_NO_DRAG,
  CanvasNodeKindIcon,
  NODE_KIND_LABELS,
  NODE_TONE_CLASS,
} from "./CanvasPresentation";
import { splitCanvasCardInlineText, type CanvasFlowNode } from "./canvas.logic";
import styles from "./canvas.module.css";

function InlineNodeTitleInput({
  initialTitle,
  initialBody,
  placeholder,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  readonly initialTitle: string;
  readonly initialBody: string;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly onCommit: (nextTitle: string, nextBody: string) => void;
  readonly onCancel: () => void;
}) {
  const [draft, setDraft] = useState(() =>
    initialBody.trim() ? `${initialTitle}\n${initialBody}` : initialTitle,
  );

  const commit = () => {
    const parsed = splitCanvasCardInlineText(draft);
    if (!parsed) {
      onCancel();
      return;
    }
    onCommit(parsed.title, parsed.body);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <textarea
      autoFocus
      rows={initialBody.trim() ? 3 : 2}
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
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
  );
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
    onCommitTitle,
    onCommitContent,
    onCancelEdit,
    onStartEdit,
    onOpenLinkedTask,
  } = data;
  const kindLabel = resolve(NODE_KIND_LABELS[node.kind]);

  return (
    <div
      data-canvas-node-id={id}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onStartEdit(id);
      }}
      className={cn(
        styles.nodeCard,
        NODE_TONE_CLASS[node.color],
        "relative flex h-full w-full flex-col gap-2 rounded-xl border text-left shadow-xs/5 transition-colors",
        selected ? "border-primary ring-2 ring-ring/45" : "hover:border-foreground/25",
      )}
    >
      <NodeResizer isVisible={Boolean(selected)} minWidth={200} minHeight={108} />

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

      {isEditing ? (
        <InlineNodeTitleInput
          key={node.id}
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
        />
      ) : (
        <>
          <div className={cn(styles.nodeTitle, "line-clamp-2 text-foreground")}>{node.title}</div>
          {node.body.trim() ? (
            <p
              className={cn(
                styles.nodeBody,
                "line-clamp-6 whitespace-pre-wrap text-muted-foreground",
              )}
            >
              {node.body}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
});
