import type {
  CanvasDetail,
  CanvasEdge,
  CanvasEdgeKind,
  CanvasNode,
  CanvasNodeColor,
  CanvasNodeKind,
} from "@t3tools/contracts/canvas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  ImagePlusIcon,
  KanbanSquareIcon,
  ListTreeIcon,
  MessageSquarePlusIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UnlinkIcon,
  XIcon,
} from "lucide-react";
import { useState, type CSSProperties } from "react";
import { useAssetUrlState } from "~/assets/assetUrls";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import {
  CANVAS_EDGE_KIND_OPTIONS,
  CANVAS_NODE_COLOR_OPTIONS,
  CANVAS_NODE_KIND_OPTIONS,
  buildCanvasOutline,
  clearSubmittedCanvasDraftOverrides,
  collectDescendantIds,
  resolveCanvasEdgeDraftFields,
  resolveCanvasMetaDraftFields,
  resolveCanvasNodeDraftFields,
  shouldSubmitCanvasDraftField,
  updateCanvasDraftOverride,
  type CanvasDraftOverrides,
} from "./canvas.logic";
import { CanvasAnnotationOverlay } from "./CanvasAnnotationOverlay";
import {
  ANNOTATION_COLOR_HEX,
  CanvasNodeKindIcon,
  EDGE_KIND_LABELS,
  NODE_COLOR_LABELS,
  NODE_KIND_LABELS,
  SWATCH_TONE_CLASS,
} from "./CanvasPresentation";
import styles from "./canvas.module.css";

export type CanvasSidePanelTab = "inspector" | "outline";

interface CanvasSidePanelProps {
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly tab: CanvasSidePanelTab;
  readonly detail: CanvasDetail;
  readonly selectedNode: CanvasNode | null;
  readonly selectedEdge: CanvasEdge | null;
  readonly busyAction: boolean;
  readonly creatingTaskForNodeId: string | null;
  readonly onTabChange: (tab: CanvasSidePanelTab) => void;
  readonly onClose: () => void;
  readonly onUpdateCanvasMeta: (patch: {
    title?: string;
    description?: string;
  }) => Promise<boolean>;
  readonly onUpdateNode: (
    id: string,
    patch: {
      kind?: CanvasNodeKind;
      title?: string;
      body?: string;
      color?: CanvasNodeColor;
      parentId?: string | null;
      linkedTaskId?: number | null;
    },
  ) => Promise<boolean>;
  readonly onDeleteNode: (id: string) => Promise<boolean>;
  readonly onUpdateEdge: (
    id: string,
    patch: { label?: string; kind?: CanvasEdgeKind },
  ) => Promise<boolean>;
  readonly onDeleteEdge: (id: string) => Promise<boolean>;
  readonly onPromoteNodeToTask: (node: CanvasNode) => Promise<boolean>;
  readonly onOpenLinkedTask: (taskId: number) => void;
  readonly onOpenAnnotator: (nodeId: string, annotationId?: string) => void;
  readonly onReplaceNodeImage: (nodeId: string) => void;
  readonly onFocusNode: (nodeId: string) => void;
  readonly onCopyMarkdown: () => Promise<void>;
}

const NO_PARENT_VALUE = "__root__";
// Presets are named by meaning; the label written onto the connection is the user's language.
const EDGE_LABEL_PRESETS = [
  { key: "prerequisite", label: msg`Prerequisite` },
  { key: "leads-to", label: msg`Leads to` },
  { key: "alternative", label: msg`Alternative` },
  { key: "counterexample", label: msg`Counterexample` },
] as const;

function ImageInspectorSection({
  environmentId,
  node,
  busyAction,
  onOpenAnnotator,
  onReplaceNodeImage,
}: {
  readonly environmentId: EnvironmentId;
  readonly node: CanvasNode;
  readonly busyAction: boolean;
  readonly onOpenAnnotator: (nodeId: string, annotationId?: string) => void;
  readonly onReplaceNodeImage: (nodeId: string) => void;
}) {
  const gt = useGT();
  const image = node.image;
  const resource = image
    ? ({ _tag: "attachment", attachmentId: image.attachmentId } as const)
    : null;
  const assetState = useAssetUrlState(environmentId, resource);
  const imageSrc = assetState._tag === "Success" ? assetState.url : null;

  if (!image) return null;

  return (
    <section className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          <T>Image & annotations</T>
        </span>
        <span className="font-mono text-2xs text-muted-foreground tabular-nums">
          {Math.round(image.width)}×{Math.round(image.height)}
        </span>
      </div>

      <div
        onClick={() => onOpenAnnotator(node.id)}
        className={cn(
          styles.imageStage,
          "relative flex h-40 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border/70 bg-muted/40 p-1.5 transition-colors hover:border-primary/50",
        )}
      >
        {imageSrc ? (
          <div
            style={
              {
                "--canvas-image-aspect": String(image.width / image.height),
              } as CSSProperties
            }
            className={cn(styles.imageAspectFrame, "relative overflow-hidden rounded-sm")}
          >
            <img
              src={imageSrc}
              alt={node.title}
              draggable={false}
              decoding="async"
              className="block h-full w-full object-fill"
            />
            {image.annotations.length > 0 ? (
              <CanvasAnnotationOverlay
                imageWidth={image.width}
                imageHeight={image.height}
                annotations={image.annotations}
                compact
                idPrefix={`inspector-${node.id}`}
              />
            ) : null}
          </div>
        ) : (
          <Spinner className="size-4" />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="default"
          disabled={busyAction}
          onClick={() => onOpenAnnotator(node.id)}
          className="flex-1"
        >
          <MessageSquarePlusIcon />
          <span>
            <T>
              Annotate (<Var>{image.annotations.length}</Var>)
            </T>
          </span>
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busyAction}
          onClick={() => onReplaceNodeImage(node.id)}
        >
          <ImagePlusIcon />
          <span>
            <T>Replace</T>
          </span>
        </Button>
      </div>

      {image.annotations.length > 0 ? (
        <div className="flex flex-col gap-1 pt-0.5">
          {image.annotations.map((annotation, index) => {
            const colors = ANNOTATION_COLOR_HEX[annotation.color];
            return (
              <button
                key={annotation.id}
                type="button"
                onClick={() => onOpenAnnotator(node.id, annotation.id)}
                className="flex w-full cursor-pointer items-start gap-2 rounded-md border border-transparent px-2 py-1.5 text-left text-xs transition-colors hover:border-border hover:bg-accent/50"
              >
                <span
                  style={{ backgroundColor: colors.stroke, color: colors.textOnFill }}
                  className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-2xs font-bold tabular-nums"
                >
                  {index + 1}
                </span>
                <span className="line-clamp-4 min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere text-foreground">
                  {annotation.text.trim() || gt`No note`}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function NodeInspectorForm({
  environmentId,
  node,
  allNodes,
  busyAction,
  creatingTask,
  onUpdateNode,
  onDeleteNode,
  onPromoteNodeToTask,
  onOpenLinkedTask,
  onOpenAnnotator,
  onReplaceNodeImage,
}: {
  readonly environmentId: EnvironmentId;
  readonly node: CanvasNode;
  readonly allNodes: ReadonlyArray<CanvasNode>;
  readonly busyAction: boolean;
  readonly creatingTask: boolean;
  readonly onUpdateNode: CanvasSidePanelProps["onUpdateNode"];
  readonly onDeleteNode: CanvasSidePanelProps["onDeleteNode"];
  readonly onPromoteNodeToTask: CanvasSidePanelProps["onPromoteNodeToTask"];
  readonly onOpenLinkedTask: CanvasSidePanelProps["onOpenLinkedTask"];
  readonly onOpenAnnotator: CanvasSidePanelProps["onOpenAnnotator"];
  readonly onReplaceNodeImage: CanvasSidePanelProps["onReplaceNodeImage"];
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [overrides, setOverrides] = useState<CanvasDraftOverrides>({});
  const [inFlightMutations, setInFlightMutations] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const drafts = resolveCanvasNodeDraftFields(node, overrides);
  const isBusy = busyAction || inFlightMutations > 0;

  const setDraftField = (field: "title" | "body", nextValue: string, serverValue: string) => {
    setOverrides((current) =>
      updateCanvasDraftOverride(current, field, nextValue, serverValue, isBusy),
    );
  };

  const commitField = async (field: "title" | "body", rawValue: string, serverValue: string) => {
    const nextValue = field === "title" ? rawValue.trim() : rawValue;
    if (
      shouldSubmitCanvasDraftField({
        nextValue,
        serverValue,
        isBusy,
        allowEmpty: field !== "title",
      }) === "skip_and_clear"
    ) {
      setOverrides((current) => clearSubmittedCanvasDraftOverrides(current, { [field]: rawValue }));
      return;
    }
    setInFlightMutations((count) => count + 1);
    const ok = await onUpdateNode(
      node.id,
      field === "title" ? { title: nextValue } : { body: nextValue },
    ).finally(() => {
      setInFlightMutations((count) => Math.max(0, count - 1));
    });
    if (ok) {
      setOverrides((current) => clearSubmittedCanvasDraftOverrides(current, { [field]: rawValue }));
    }
  };

  const descendants = collectDescendantIds(node.id, allNodes);
  const availableGroups = allNodes.filter(
    (candidate) =>
      candidate.kind === "group" && candidate.id !== node.id && !descendants.has(candidate.id),
  );
  const currentParentTitle =
    allNodes.find((candidate) => candidate.id === node.parentId)?.title ?? gt`Top level (no group)`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant="secondary" size="sm">
            <CanvasNodeKindIcon kind={node.kind} />
            <span>{resolve(NODE_KIND_LABELS[node.kind])}</span>
          </Badge>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">{node.id}</span>
        </div>

        {confirmDelete ? (
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="destructive"
              disabled={isBusy}
              onClick={() => void onDeleteNode(node.id)}
            >
              <T>Confirm</T>
            </Button>
            <Button size="xs" variant="outline" onClick={() => setConfirmDelete(false)}>
              <T>Cancel</T>
            </Button>
          </div>
        ) : (
          <Button
            size="icon-xs"
            variant="ghost-destructive"
            aria-label={gt`Delete node`}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2Icon />
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`canvas-node-title-${node.id}`}
          className="text-xs font-medium text-muted-foreground"
        >
          <T>Title</T>
        </label>
        <Input
          id={`canvas-node-title-${node.id}`}
          type="text"
          size="sm"
          value={drafts.title}
          onChange={(event) => setDraftField("title", event.target.value, node.title)}
          onBlur={() => void commitField("title", drafts.title, node.title)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </div>

      {node.kind === "image" ? (
        <ImageInspectorSection
          environmentId={environmentId}
          node={node}
          busyAction={isBusy}
          onOpenAnnotator={onOpenAnnotator}
          onReplaceNodeImage={onReplaceNodeImage}
        />
      ) : null}

      <div className={node.kind === "image" ? "flex flex-col gap-1.5" : "grid grid-cols-2 gap-3"}>
        {node.kind !== "image" ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`canvas-node-kind-${node.id}`}
              className="text-xs font-medium text-muted-foreground"
            >
              <T>Node type</T>
            </label>
            <Select
              value={node.kind}
              onValueChange={(value) => {
                if (!value || value === node.kind) return;
                void onUpdateNode(node.id, { kind: value as CanvasNodeKind });
              }}
            >
              <SelectTrigger id={`canvas-node-kind-${node.id}`} size="sm">
                <SelectValue>{resolve(NODE_KIND_LABELS[node.kind])}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {CANVAS_NODE_KIND_OPTIONS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    <span className="inline-flex items-center gap-1.5">
                      <CanvasNodeKindIcon kind={kind} />
                      <span>{resolve(NODE_KIND_LABELS[kind])}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            <T>Color tone</T>
          </span>
          <div className="flex h-7 items-center gap-1.5">
            {CANVAS_NODE_COLOR_OPTIONS.map((color) => {
              const active = node.color === color;
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={resolve(NODE_COLOR_LABELS[color])}
                  aria-pressed={active}
                  onClick={() => {
                    if (color !== node.color) {
                      void onUpdateNode(node.id, { color });
                    }
                  }}
                  className={cn(
                    SWATCH_TONE_CLASS[color],
                    "size-6 cursor-pointer rounded-full border transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    active && "ring-2 ring-primary ring-inset",
                  )}
                />
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`canvas-node-parent-${node.id}`}
          className="text-xs font-medium text-muted-foreground"
        >
          <T>Group</T>
        </label>
        <Select
          value={node.parentId ?? NO_PARENT_VALUE}
          onValueChange={(value) => {
            const nextParentId = !value || value === NO_PARENT_VALUE ? null : value;
            if (nextParentId !== node.parentId) {
              void onUpdateNode(node.id, { parentId: nextParentId });
            }
          }}
        >
          <SelectTrigger id={`canvas-node-parent-${node.id}`} size="sm">
            <SelectValue>{currentParentTitle}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={NO_PARENT_VALUE}>{gt`Top level (no group)`}</SelectItem>
            {availableGroups.map((group) => (
              <SelectItem key={group.id} value={group.id}>
                {group.title} ({group.id})
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`canvas-node-body-${node.id}`}
            className="text-xs font-medium text-muted-foreground"
          >
            <T>Notes (Markdown)</T>
          </label>
          {overrides.body !== undefined && overrides.body !== node.body ? (
            <Button
              size="xs"
              variant="outline"
              disabled={isBusy}
              onClick={() => void commitField("body", drafts.body, node.body)}
            >
              <T>Save</T>
            </Button>
          ) : null}
        </div>
        <Textarea
          id={`canvas-node-body-${node.id}`}
          rows={5}
          size="sm"
          value={drafts.body}
          onChange={(event) => setDraftField("body", event.target.value, node.body)}
          onBlur={() => void commitField("body", drafts.body, node.body)}
          placeholder={gt`Capture context, assumptions, or acceptance criteria...`}
        />
      </div>

      <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <KanbanSquareIcon aria-hidden className="size-3.5" />
            <T>Taskboard link</T>
          </span>
          {node.linkedTaskId !== null ? (
            <Badge variant="info" size="sm">
              #{node.linkedTaskId}
            </Badge>
          ) : null}
        </div>

        {node.linkedTaskId !== null ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpenLinkedTask(node.linkedTaskId!)}
              className="flex-1"
            >
              <span>
                <T>
                  Open task #<Var>{node.linkedTaskId}</Var>
                </T>
              </span>
              <ArrowUpRightIcon />
            </Button>
            <Button
              size="sm"
              variant="ghost-muted"
              disabled={isBusy}
              onClick={() => void onUpdateNode(node.id, { linkedTaskId: null })}
            >
              <UnlinkIcon />
              <span>
                <T>Unlink</T>
              </span>
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={isBusy || creatingTask}
            onClick={() => void onPromoteNodeToTask(node)}
          >
            {creatingTask ? <Spinner className="size-3.5" /> : <KanbanSquareIcon />}
            <span>
              <T>Move to Taskboard (To do)</T>
            </span>
          </Button>
        )}
      </section>
    </div>
  );
}

function EdgeInspectorForm({
  edge,
  busyAction,
  onUpdateEdge,
  onDeleteEdge,
}: {
  readonly edge: CanvasEdge;
  readonly busyAction: boolean;
  readonly onUpdateEdge: CanvasSidePanelProps["onUpdateEdge"];
  readonly onDeleteEdge: CanvasSidePanelProps["onDeleteEdge"];
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [overrides, setOverrides] = useState<CanvasDraftOverrides>({});
  const [inFlightMutations, setInFlightMutations] = useState(0);

  const drafts = resolveCanvasEdgeDraftFields(edge, overrides);
  const isBusy = busyAction || inFlightMutations > 0;

  const commitLabel = async (rawLabel: string) => {
    const trimmed = rawLabel.trim();
    if (
      shouldSubmitCanvasDraftField({
        nextValue: trimmed,
        serverValue: edge.label,
        isBusy,
        allowEmpty: true,
      }) === "skip_and_clear"
    ) {
      setOverrides((current) =>
        clearSubmittedCanvasDraftOverrides(current, { edgeLabel: rawLabel }),
      );
      return;
    }
    setInFlightMutations((count) => count + 1);
    const ok = await onUpdateEdge(edge.id, { label: trimmed }).finally(() => {
      setInFlightMutations((count) => Math.max(0, count - 1));
    });
    if (ok) {
      setOverrides((current) =>
        clearSubmittedCanvasDraftOverrides(current, { edgeLabel: rawLabel }),
      );
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-mono text-xs text-foreground">
          <span>{edge.sourceId}</span>
          <ArrowRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <span>{edge.targetId}</span>
          <span className="text-muted-foreground">({edge.id})</span>
        </div>

        <Button
          size="icon-xs"
          variant="ghost-destructive"
          aria-label={gt`Delete connection`}
          disabled={isBusy}
          onClick={() => void onDeleteEdge(edge.id)}
        >
          <Trash2Icon />
        </Button>
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`canvas-edge-label-${edge.id}`}
          className="text-xs font-medium text-muted-foreground"
        >
          <T>Relationship label</T>
        </label>
        <Input
          id={`canvas-edge-label-${edge.id}`}
          type="text"
          size="sm"
          value={drafts.label}
          onChange={(event) =>
            setOverrides((current) =>
              updateCanvasDraftOverride(
                current,
                "edgeLabel",
                event.target.value,
                edge.label,
                isBusy,
              ),
            )
          }
          onBlur={() => void commitLabel(drafts.label)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          placeholder={gt`e.g. leads to, blocks, alternative...`}
        />
        <div className="flex flex-wrap gap-1 pt-0.5">
          {EDGE_LABEL_PRESETS.map((preset) => {
            const label = resolve(preset.label);
            return (
              <Button
                key={preset.key}
                size="micro"
                variant={edge.label === label ? "secondary" : "outline"}
                disabled={isBusy}
                onClick={() => {
                  setOverrides((current) =>
                    clearSubmittedCanvasDraftOverrides(current, { edgeLabel: drafts.label }),
                  );
                  void onUpdateEdge(edge.id, { label });
                }}
              >
                {label}
              </Button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`canvas-edge-kind-${edge.id}`}
          className="text-xs font-medium text-muted-foreground"
        >
          <T>Connection style</T>
        </label>
        <Select
          value={edge.kind}
          onValueChange={(value) => {
            if (!value || value === edge.kind) return;
            void onUpdateEdge(edge.id, { kind: value as CanvasEdgeKind });
          }}
        >
          <SelectTrigger id={`canvas-edge-kind-${edge.id}`} size="sm">
            <SelectValue>{resolve(EDGE_KIND_LABELS[edge.kind])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {CANVAS_EDGE_KIND_OPTIONS.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {resolve(EDGE_KIND_LABELS[kind])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    </div>
  );
}

function CanvasMetaInspectorForm({
  detail,
  busyAction,
  onUpdateCanvasMeta,
}: {
  readonly detail: CanvasDetail;
  readonly busyAction: boolean;
  readonly onUpdateCanvasMeta: CanvasSidePanelProps["onUpdateCanvasMeta"];
}) {
  const gt = useGT();
  const [overrides, setOverrides] = useState<CanvasDraftOverrides>({});
  const [inFlightMutations, setInFlightMutations] = useState(0);
  const drafts = resolveCanvasMetaDraftFields(detail.canvas, overrides);
  const isBusy = busyAction || inFlightMutations > 0;

  const commitMetaField = async (
    field: "canvasTitle" | "canvasDescription",
    rawValue: string,
    serverValue: string,
  ) => {
    const nextValue = field === "canvasTitle" ? rawValue.trim() : rawValue;
    if (
      shouldSubmitCanvasDraftField({
        nextValue,
        serverValue,
        isBusy,
        allowEmpty: field !== "canvasTitle",
      }) === "skip_and_clear"
    ) {
      setOverrides((current) => clearSubmittedCanvasDraftOverrides(current, { [field]: rawValue }));
      return;
    }
    setInFlightMutations((count) => count + 1);
    const ok = await onUpdateCanvasMeta(
      field === "canvasTitle" ? { title: nextValue } : { description: nextValue },
    ).finally(() => {
      setInFlightMutations((count) => Math.max(0, count - 1));
    });
    if (ok) {
      setOverrides((current) => clearSubmittedCanvasDraftOverrides(current, { [field]: rawValue }));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="canvas-meta-title" className="text-xs font-medium text-muted-foreground">
          <T>Canvas title</T>
        </label>
        <Input
          id="canvas-meta-title"
          type="text"
          size="sm"
          value={drafts.title}
          onChange={(event) =>
            setOverrides((current) =>
              updateCanvasDraftOverride(
                current,
                "canvasTitle",
                event.target.value,
                detail.canvas.title,
                isBusy,
              ),
            )
          }
          onBlur={() => void commitMetaField("canvasTitle", drafts.title, detail.canvas.title)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="canvas-meta-desc" className="text-xs font-medium text-muted-foreground">
          <T>Description</T>
        </label>
        <Textarea
          id="canvas-meta-desc"
          rows={3}
          size="sm"
          value={drafts.description}
          onChange={(event) =>
            setOverrides((current) =>
              updateCanvasDraftOverride(
                current,
                "canvasDescription",
                event.target.value,
                detail.canvas.description,
                isBusy,
              ),
            )
          }
          onBlur={() =>
            void commitMetaField("canvasDescription", drafts.description, detail.canvas.description)
          }
          placeholder={gt`What question or system is this canvas exploring?`}
        />
      </div>

      <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">
          <T>Quick shortcuts</T>
        </p>
        <ul className="flex flex-col gap-1">
          <li>
            <T>Double-click blank canvas: new idea node</T>
          </li>
          <li>
            <T>Tab on selected node: branch right</T>
          </li>
          <li>
            <T>Shift+Tab on selected node: precede left</T>
          </li>
          <li>
            <T>Drag handle to blank canvas: branch & connect</T>
          </li>
          <li>
            <T>Drag & drop or paste (Cmd/Ctrl+V): insert images</T>
          </li>
          <li>
            <T>Double-click image node: annotate image</T>
          </li>
          <li>
            <T>Press L on selected card: highlight text to point to a target</T>
          </li>
          <li>
            <T>Delete / Backspace: remove selected</T>
          </li>
        </ul>
      </section>
    </div>
  );
}

function CanvasOutlineView({
  detail,
  selectedNodeId,
  onFocusNode,
  onCopyMarkdown,
}: {
  readonly detail: CanvasDetail;
  readonly selectedNodeId: string | null;
  readonly onFocusNode: (nodeId: string) => void;
  readonly onCopyMarkdown: () => Promise<void>;
}) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const outlineItems = buildCanvasOutline(detail.nodes, detail.edges);

  const handleCopy = async () => {
    await onCopyMarkdown();
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="font-medium">
            <T>
              Graph nodes (<Var>{detail.nodes.length}</Var>)
            </T>
          </span>
          <span className="tabular-nums">
            <T>
              <Var>{detail.edges.length}</Var> edges
            </T>
          </span>
        </div>

        {outlineItems.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
            <T>Double-click the canvas to add your first idea.</T>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {outlineItems.map((item) => {
              const active = selectedNodeId === item.node.id;
              return (
                <button
                  key={item.node.id}
                  type="button"
                  onClick={() => onFocusNode(item.node.id)}
                  style={{ paddingLeft: `${10 + item.depth * 14}px` }}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                    active
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-transparent hover:border-border hover:bg-accent/50 text-foreground",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <CanvasNodeKindIcon
                      kind={item.node.kind}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                      {item.node.id}
                    </span>
                    <span className="truncate font-medium">{item.node.title}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {item.node.linkedTaskId !== null ? (
                      <Badge variant="info" size="sm">
                        #{item.node.linkedTaskId}
                      </Badge>
                    ) : null}
                    {item.incomingCount + item.outgoingCount > 0 ? (
                      <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                        {item.incomingCount}/{item.outgoingCount}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            <T>Semantic Markdown</T>
          </span>
          <Button size="xs" variant="outline" onClick={() => void handleCopy()}>
            {copied ? <CheckIcon className="text-success-foreground" /> : <CopyIcon />}
            <span>{gt`Copy`}</span>
          </Button>
        </div>
        <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
          {detail.markdown}
        </pre>
      </section>
    </div>
  );
}

function CanvasSidePanelContent(props: CanvasSidePanelProps) {
  const gt = useGT();
  const {
    environmentId,
    tab,
    detail,
    selectedNode,
    selectedEdge,
    busyAction,
    creatingTaskForNodeId,
    onTabChange,
    onClose,
    onUpdateCanvasMeta,
    onUpdateNode,
    onDeleteNode,
    onUpdateEdge,
    onDeleteEdge,
    onPromoteNodeToTask,
    onOpenLinkedTask,
    onOpenAnnotator,
    onReplaceNodeImage,
    onFocusNode,
    onCopyMarkdown,
  } = props;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <ToggleGroup
          aria-label={gt`Canvas side panel tabs`}
          variant="segmented"
          value={[tab]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "inspector" || value === "outline") {
              onTabChange(value);
            }
          }}
        >
          <Toggle value="inspector">
            <SlidersHorizontalIcon className="size-3.5" />
            <span>
              <T>Inspector</T>
            </span>
          </Toggle>
          <Toggle value="outline">
            <ListTreeIcon className="size-3.5" />
            <span>
              <T>Outline</T>
            </span>
          </Toggle>
        </ToggleGroup>

        <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Close panel`} onClick={onClose}>
          <XIcon />
        </Button>
      </header>

      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
        {tab === "outline" ? (
          <CanvasOutlineView
            detail={detail}
            selectedNodeId={selectedNode?.id ?? null}
            onFocusNode={onFocusNode}
            onCopyMarkdown={onCopyMarkdown}
          />
        ) : selectedNode ? (
          <NodeInspectorForm
            key={`${detail.canvas.id}:${selectedNode.id}`}
            environmentId={environmentId}
            node={selectedNode}
            allNodes={detail.nodes}
            busyAction={busyAction}
            creatingTask={creatingTaskForNodeId === selectedNode.id}
            onUpdateNode={onUpdateNode}
            onDeleteNode={onDeleteNode}
            onPromoteNodeToTask={onPromoteNodeToTask}
            onOpenLinkedTask={onOpenLinkedTask}
            onOpenAnnotator={onOpenAnnotator}
            onReplaceNodeImage={onReplaceNodeImage}
          />
        ) : selectedEdge ? (
          <EdgeInspectorForm
            key={`${detail.canvas.id}:${selectedEdge.id}`}
            edge={selectedEdge}
            busyAction={busyAction}
            onUpdateEdge={onUpdateEdge}
            onDeleteEdge={onDeleteEdge}
          />
        ) : (
          <CanvasMetaInspectorForm
            key={`meta:${detail.canvas.id}`}
            detail={detail}
            busyAction={busyAction}
            onUpdateCanvasMeta={onUpdateCanvasMeta}
          />
        )}
      </div>
    </div>
  );
}

export function CanvasSidePanel(props: CanvasSidePanelProps) {
  const gt = useGT();
  const isMobile = useMediaQuery("max-md");
  if (!props.open) return null;

  if (isMobile) {
    return (
      <Sheet open={props.open} onOpenChange={(nextOpen) => !nextOpen && props.onClose()}>
        <SheetPopup side="right" showCloseButton={false} aria-label={gt`Canvas side panel`}>
          <CanvasSidePanelContent {...props} />
        </SheetPopup>
      </Sheet>
    );
  }

  return (
    <aside
      aria-label={gt`Canvas side panel`}
      className={cn(
        styles.desktopSidePanel,
        "flex h-full shrink-0 flex-col border-l border-border",
      )}
    >
      <CanvasSidePanelContent {...props} />
    </aside>
  );
}
