import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { deletePendingAttachmentUpload } from "@t3tools/client-runtime/state/attachments";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  computeCanvasImageNodeSize,
  type Canvas,
  type CanvasImageAnnotation,
  type CanvasDetail,
  type CanvasNode,
  type CanvasSnapshot,
} from "@t3tools/contracts/canvas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type NodeChangeset,
  type OnConnectEnd,
  type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, T, useGT, Var, useMessages } from "gt-react";
import {
  ArrowDownUpIcon,
  ArrowLeftRightIcon,
  Undo2Icon,
  Redo2Icon,
  BotIcon,
  CopyIcon,
  CrosshairIcon,
  EllipsisIcon,
  FolderPlusIcon,
  ImagePlusIcon,
  NetworkIcon,
  PanelRightIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
} from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { attachmentEnvironment } from "~/state/attachments";
import { taskboardEnvironment } from "~/taskboard/taskboardAtoms";
import { CanvasCustomEdge } from "./CanvasCustomEdge";
import { CanvasGroupNode } from "./CanvasGroupNode";
import { CanvasImageAnnotatorDialog } from "./CanvasImageAnnotatorDialog";
import { CanvasImageNode } from "./CanvasImageNode";
import { CanvasNodeCard } from "./CanvasNodeCard";
import { CanvasSendToAgentDialog } from "./CanvasSendToAgentDialog";
import { CanvasSidePanel, type CanvasSidePanelTab } from "./CanvasSidePanel";
import { extractImageFilesFromDataTransfer, uploadCanvasImageFile } from "./canvasImageUpload";
import {
  DEFAULT_GROUP_HEIGHT,
  DEFAULT_GROUP_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  EMPTY_TRANSIENT_OVERRIDES,
  GROUP_PADDING_BOTTOM,
  GROUP_PADDING_TOP,
  GROUP_PADDING_X,
  applyTransientFlowOverrides,
  clearSettledTransientOverrides,
  collectMoveNodesPayload,
  computeDivergentNodePosition,
  computeImageInsertPositions,
  isSameViewport,
  nextElementId,
  pickNextPointerColor,
  toFlowEdges,
  toFlowNodes,
  type CanvasFlowEdge,
  type CanvasFlowNode,
  type CanvasPointerDraftSelection,
  type TransientFlowOverrides,
} from "./canvas.logic";
import { canvasEnvironment } from "./canvasAtoms";
import {
  planCanvasUndo,
  recordCanvasEdit,
  type CanvasGraph,
  type CanvasHistoryEntry,
  type CanvasPatch,
} from "./canvasHistory.logic";
import { canvasOwnsShortcut } from "./canvasShortcutFocus";
import "./canvas.css";

const EMPTY_CANVAS_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<CanvasSnapshot>()).pipe(
  Atom.withLabel("web-canvas:empty-snapshot"),
);

const MAX_HISTORY = 30;

type CanvasToolbarAction = "insert" | "layout" | "canvas";
const NO_PENDING_ACTIONS: ReadonlySet<CanvasToolbarAction> = new Set();

const NODE_TYPES = {
  canvasCard: CanvasNodeCard,
  canvasGroup: CanvasGroupNode,
  canvasImage: CanvasImageNode,
};

const EDGE_TYPES = {
  canvasEdge: CanvasCustomEdge,
};

export interface CanvasWorkspaceProps {
  readonly environmentId: EnvironmentId | null;
  readonly initialCanvasId?: number | undefined;
  readonly onOpenLinkedTask: (taskId: number) => void;
}

function CanvasEmptyState({
  busy,
  onCreateCanvas,
}: {
  readonly busy: boolean;
  readonly onCreateCanvas: (title: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [title, setTitle] = useState("");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await onCreateCanvas(title.trim() || gt`Untitled Thinking Canvas`);
    if (ok) setTitle("");
  };

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl border border-dashed border-border bg-card p-7 text-center shadow-xs/5"
      >
        <div className="flex size-11 items-center justify-center rounded-xl border border-border bg-muted/60 text-foreground">
          <NetworkIcon aria-hidden className="size-5" />
        </div>
        <div className="flex flex-col gap-1.5">
          <h2 className="text-base font-semibold text-foreground">
            <T>Start a thinking canvas</T>
          </h2>
          <p className="text-sm text-muted-foreground">
            <T>
              Map divergent ideas, questions, decisions, and tradeoffs spatially, then share or
              refine the graph with your agent.
            </T>
          </p>
        </div>

        <div className="flex w-full items-center gap-2 pt-1">
          <Input
            type="text"
            size="sm"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={gt`Canvas name (e.g. Architecture notes)...`}
            aria-label={gt`Canvas name`}
            className="min-w-0 flex-1"
          />
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Spinner className="size-3.5" /> : <PlusIcon />}
            <span>
              <T>Create</T>
            </span>
          </Button>
        </div>
      </form>
    </div>
  );
}

function CanvasBoardEditor({
  environmentId,
  canvases,
  canvasId,
  onSelectCanvas,
  onCreateCanvas,
  onDeleteCanvas,
  onOpenLinkedTask,
}: {
  readonly environmentId: EnvironmentId;
  readonly canvases: ReadonlyArray<Canvas>;
  readonly canvasId: number;
  readonly onSelectCanvas: (id: number) => void;
  readonly onCreateCanvas: (title: string) => Promise<boolean>;
  readonly onDeleteCanvas: (id: number) => Promise<boolean>;
  readonly onOpenLinkedTask: (taskId: number) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const reactFlow = useReactFlow<CanvasFlowNode, CanvasFlowEdge>();

  const detailResult = useAtomValue(
    canvasEnvironment.get({ environmentId, input: { id: canvasId } }),
  );
  const detail = AsyncResult.getOrElse(detailResult, () => null);
  const isLoading = AsyncResult.isInitial(detailResult) && detail === null;

  const [selectedNodeIds, setSelectedNodeIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<ReadonlySet<string>>(() => new Set());
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null);
  const [transient, setTransient] = useState<TransientFlowOverrides>(EMPTY_TRANSIENT_OVERRIDES);
  const [measuredSizes, setMeasuredSizes] = useState<
    ReadonlyMap<string, { readonly width: number; readonly height: number }>
  >(() => new Map());

  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [sidePanelTab, setSidePanelTab] = useState<CanvasSidePanelTab>("inspector");
  const [createFormOpen, setCreateFormOpen] = useState(false);
  const [newCanvasTitle, setNewCanvasTitle] = useState("");
  const [confirmDeleteCanvas, setConfirmDeleteCanvas] = useState(false);
  // Each toolbar action locks only itself. A background save (a drag, a title edit) is counted
  // apart, so it never greys out the controls the user is about to reach for.
  const [pendingActions, setPendingActions] =
    useState<ReadonlySet<CanvasToolbarAction>>(NO_PENDING_ACTIONS);
  const [commandsInFlight, setCommandsInFlight] = useState(0);
  const saving = commandsInFlight > 0;
  const [creatingTaskForNodeId, setCreatingTaskForNodeId] = useState<string | null>(null);
  const [uploadingImagesCount, setUploadingImagesCount] = useState(0);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [annotatingTarget, setAnnotatingTarget] = useState<{
    readonly nodeId: string;
    readonly annotationId: string | null;
  } | null>(null);
  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [pickingTextNodeId, setPickingTextNodeId] = useState<string | null>(null);
  const [activePointerDraft, setActivePointerDraft] = useState<CanvasPointerDraftSelection | null>(
    null,
  );
  const [hoveredPointerEdgeId, setHoveredPointerEdgeId] = useState<string | null>(null);

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const flowContainerRef = useRef<HTMLDivElement | null>(null);
  const pointingBeamSvgRef = useRef<SVGSVGElement | null>(null);
  const pointingBeamPathRef = useRef<SVGPathElement | null>(null);
  const pointingSourceElRef = useRef<HTMLElement | null>(null);

  const resizingIdsRef = useRef<Set<string>>(new Set());
  const nextTransientTokenRef = useRef(1);
  const positionTokensRef = useRef<Map<string, number>>(new Map());
  const sizeTokensRef = useRef<Map<string, number>>(new Map());
  const viewportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragDepthRef = useRef(0);
  const lastPointerClientRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const insertImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageTargetIdRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears debounced viewport timer on unmount
  useEffect(() => {
    return () => {
      if (viewportTimerRef.current !== null) {
        clearTimeout(viewportTimerRef.current);
      }
    };
  }, []);

  const reportCommandError = (result: { readonly _tag: string }, fallback: string) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result as never)) return;
    toastManager.add({
      type: "error",
      title: thrownErrorMessage(squashAtomCommandFailure(result as never), m) ?? fallback,
    });
  };

  const [undoStack, setUndoStack] = useState<ReadonlyArray<CanvasHistoryEntry>>([]);
  const [redoStack, setRedoStack] = useState<ReadonlyArray<CanvasHistoryEntry>>([]);
  // A command's answer arrives before the graph query refreshes, so an undo right after it
  // would otherwise plan against the graph without that edit.
  const lastAnswerRef = useRef<CanvasDetail | null>(null);
  const currentDetail = () => {
    const answer = lastAnswerRef.current;
    return answer && detail && answer.revision > detail.revision ? answer : detail;
  };

  const runCanvasCommand = async <
    W extends { readonly environmentId: EnvironmentId; readonly input: unknown },
  >(
    command: Parameters<typeof runAtomCommand<W, CanvasDetail, unknown>>[1],
    input: W["input"],
    fallbackError: string,
  ): Promise<CanvasDetail | null> => {
    setCommandsInFlight((count) => count + 1);
    const result = await runAtomCommand(registry, command, { environmentId, input } as W, {
      label: command.label,
      reportFailure: false,
      reportDefect: true,
    }).finally(() => setCommandsInFlight((count) => count - 1));

    if (result._tag === "Failure") {
      reportCommandError(result, fallbackError);
      return null;
    }
    lastAnswerRef.current = result.value;
    return result.value;
  };

  const runToolbarAction = async <A,>(action: CanvasToolbarAction, run: () => Promise<A>) => {
    setPendingActions((current) => new Set(current).add(action));
    return run().finally(() =>
      setPendingActions((current) => {
        const next = new Set(current);
        next.delete(action);
        return next;
      }),
    );
  };

  const recordEdit = (before: CanvasGraph | null, after: CanvasGraph, patch: CanvasPatch) => {
    const entry = before && recordCanvasEdit(before, after, patch);
    if (!entry) return;
    setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), entry]);
    setRedoStack([]);
  };

  /** Every graph edit of the user goes through here, so that undo knows exactly what it was. */
  const editCanvas = async (patch: CanvasPatch, fallbackError: string): Promise<boolean> => {
    const before = currentDetail();
    if (!before) return false;
    const after = await runCanvasCommand(
      canvasEnvironment.batchMutate,
      { id: before.canvas.id, ...patch, actor: "user" },
      fallbackError,
    );
    if (!after) return false;
    recordEdit(before, after, patch);
    return true;
  };

  const restoreHistory = async (redo: boolean) => {
    const entry = (redo ? redoStack : undoStack).at(-1);
    const before = currentDetail();
    if (!entry || !before || saving) return;
    const { patch, conflicts, lostImages } = planCanvasUndo(before, entry);
    const after = patch
      ? await runCanvasCommand(
          canvasEnvironment.batchMutate,
          { id: before.canvas.id, ...patch, actor: "user" },
          redo ? m(msg`Failed to redo`) : m(msg`Failed to undo`),
        )
      : null;
    if (patch && !after) return;
    const reverse = patch && after ? recordCanvasEdit(before, after, patch) : null;
    (redo ? setRedoStack : setUndoStack)((stack) => stack.filter((item) => item !== entry));
    if (reverse) {
      (redo ? setUndoStack : setRedoStack)((stack) => [
        ...stack.slice(-(MAX_HISTORY - 1)),
        reverse,
      ]);
    }
    setActivePointerDraft(null);
    pointingSourceElRef.current = null;
    setPickingTextNodeId(null);
    if (conflicts > 0) {
      toastManager.add({
        type: "info",
        title: redo ? m(msg`Some changes were not redone`) : m(msg`Some changes were not undone`),
        description: m(
          msg`An agent or someone else edited the same items since. Their version was kept.`,
        ),
      });
    }
    if (lostImages > 0) {
      toastManager.add({
        type: "warning",
        title: m(msg`This image can’t be restored`),
        description: m(msg`Its file was deleted with it. Insert the image again to bring it back.`),
      });
    }
  };

  const handleCommitNodeTitle = async (id: string, title: string) => {
    setEditingNodeId(null);
    if (!detail) return;
    const existing = detail.nodes.find((node) => node.id === id);
    if (!existing || existing.title === title) return;
    await editCanvas({ nodes: [{ id, title }] }, m(msg`Failed to update node title`));
  };

  const handleCommitNodeContent = async (id: string, title: string, body: string) => {
    setEditingNodeId(null);
    if (!detail) return;
    const existing = detail.nodes.find((node) => node.id === id);
    if (!existing || (existing.title === title && existing.body === body)) return;
    await editCanvas({ nodes: [{ id, title, body }] }, m(msg`Failed to update node`));
  };

  const handleCommitEdgeLabel = async (id: string, label: string) => {
    setEditingEdgeId(null);
    if (!detail) return;
    const existing = detail.edges.find((edge) => edge.id === id);
    if (!existing || existing.label === label) return;
    await editCanvas({ edges: [{ id, label }] }, m(msg`Failed to update edge label`));
  };

  const handleStartPointerFromSpan = async (
    selection: CanvasPointerDraftSelection,
    pendingContent?: { readonly title: string; readonly body: string },
  ) => {
    setEditingNodeId(null);
    setPickingTextNodeId(null);
    if (pendingContent) {
      await handleCommitNodeContent(
        selection.sourceNodeId,
        pendingContent.title,
        pendingContent.body,
      );
    }
    setActivePointerDraft(selection);
    pointingSourceElRef.current = null;
  };

  const handlePickPointerTarget = async (
    targetNodeId: string,
    targetAnnotationId: string | null = null,
  ) => {
    const draft = activePointerDraft;
    if (!detail || !draft || targetNodeId === draft.sourceNodeId) return;
    setActivePointerDraft(null);
    pointingSourceElRef.current = null;
    const edgeId = nextElementId(
      "e",
      detail.edges.map((edge) => edge.id),
    );
    const color = pickNextPointerColor(detail.edges, draft.sourceNodeId);
    const targetNode = detail.nodes.find((node) => node.id === targetNodeId);
    let annotationNum: number | null = null;
    if (targetAnnotationId && targetNode?.image) {
      const idx = targetNode.image.annotations.findIndex((ann) => ann.id === targetAnnotationId);
      if (idx !== -1) annotationNum = idx + 1;
    }
    const label = annotationNum !== null ? `${draft.quote} → #${annotationNum}` : draft.quote;

    const ok = await editCanvas(
      {
        edges: [
          {
            id: edgeId,
            sourceId: draft.sourceNodeId,
            targetId: targetNodeId,
            kind: "ref",
            label,
            anchor: {
              field: draft.field,
              start: draft.start,
              end: draft.end,
              quote: draft.quote,
              targetAnnotationId,
              color,
            },
          },
        ],
      },
      m(msg`Failed to link text pointer`),
    );
    if (ok) {
      toastManager.add({
        type: "success",
        title: m(
          msg`Linked “${{ quote: draft.quote }}” to ${{ target: targetNode?.title ?? targetNodeId }}`,
        ),
      });
    }
  };

  const handleFocusPointerTarget = (
    targetNodeId: string,
    targetAnnotationId: string | null = null,
  ) => {
    setSelectedNodeIds(new Set([targetNodeId]));
    setSelectedEdgeIds(new Set());
    void reactFlow.fitView({
      nodes: [{ id: targetNodeId }],
      padding: 0.45,
      duration: 320,
      maxZoom: 1.2,
    });
    if (targetAnnotationId && detail) {
      const targetNode = detail.nodes.find((node) => node.id === targetNodeId);
      if (targetNode?.image) {
        setAnnotatingTarget({ nodeId: targetNodeId, annotationId: targetAnnotationId });
      }
    }
  };

  const handleDeletePointerEdge = async (edgeId: string) => {
    if (!detail) return;
    setHoveredPointerEdgeId((current) => (current === edgeId ? null : current));
    await editCanvas({ deleteEdgeIds: [edgeId] }, m(msg`Failed to delete connection`));
  };

  const onStableCommitNodeTitle = useStableCallback((id: string, title: string) => {
    void handleCommitNodeTitle(id, title);
  });
  const onStableCommitNodeContent = useStableCallback((id: string, title: string, body: string) => {
    void handleCommitNodeContent(id, title, body);
  });
  const onStableCancelNodeEdit = useStableCallback(() => setEditingNodeId(null));
  const onStableStartNodeEdit = useStableCallback((id: string) => {
    setPickingTextNodeId(null);
    setEditingNodeId(id);
  });
  const onStableOpenLinkedTask = useStableCallback((taskId: number) => onOpenLinkedTask(taskId));
  const onStableOpenAnnotator = useStableCallback((nodeId: string, annotationId?: string) => {
    setAnnotatingTarget({ nodeId, annotationId: annotationId ?? null });
  });
  const onStableStartTextPick = useStableCallback((nodeId: string) => {
    setEditingNodeId(null);
    setActivePointerDraft(null);
    setPickingTextNodeId(nodeId);
  });
  const onStableCancelTextPick = useStableCallback(() => setPickingTextNodeId(null));
  const onStableStartPointerFromSpan = useStableCallback(
    (
      selection: CanvasPointerDraftSelection,
      pendingContent?: { readonly title: string; readonly body: string },
    ) => {
      void handleStartPointerFromSpan(selection, pendingContent);
    },
  );
  const onStablePickPointerTarget = useStableCallback(
    (targetNodeId: string, targetAnnotationId?: string | null) => {
      void handlePickPointerTarget(targetNodeId, targetAnnotationId ?? null);
    },
  );
  const onStableHoverPointerEdge = useStableCallback((edgeId: string | null) => {
    setHoveredPointerEdgeId(edgeId);
  });
  const onStableFocusPointerTarget = useStableCallback(
    (targetNodeId: string, targetAnnotationId?: string | null) => {
      handleFocusPointerTarget(targetNodeId, targetAnnotationId ?? null);
    },
  );
  const onStableDeletePointerEdge = useStableCallback((edgeId: string) => {
    void handleDeletePointerEdge(edgeId);
  });
  const onStableCommitEdgeLabel = useStableCallback((id: string, label: string) => {
    void handleCommitEdgeLabel(id, label);
  });
  const onStableCancelEdgeEdit = useStableCallback(() => setEditingEdgeId(null));
  const onStableStartEdgeEdit = useStableCallback((id: string) => setEditingEdgeId(id));

  const nodeHandlers = {
    environmentId,
    onCommitTitle: onStableCommitNodeTitle,
    onCommitContent: onStableCommitNodeContent,
    onCancelEdit: onStableCancelNodeEdit,
    onStartEdit: onStableStartNodeEdit,
    onOpenLinkedTask: onStableOpenLinkedTask,
    onOpenAnnotator: onStableOpenAnnotator,
    onStartTextPick: onStableStartTextPick,
    onCancelTextPick: onStableCancelTextPick,
    onStartPointerFromSpan: onStableStartPointerFromSpan,
    onPickPointerTarget: onStablePickPointerTarget,
    onHoverPointerEdge: onStableHoverPointerEdge,
    onFocusPointerTarget: onStableFocusPointerTarget,
    onDeletePointerEdge: onStableDeletePointerEdge,
  };

  const edgeHandlers = {
    onCommitLabel: onStableCommitEdgeLabel,
    onCancelEdit: onStableCancelEdgeEdit,
    onStartEdit: onStableStartEdgeEdit,
  };

  const detailNodes = detail?.nodes ?? null;
  const detailEdges = detail?.edges ?? null;

  const rawFlowNodes = detailNodes
    ? toFlowNodes(detailNodes, nodeHandlers, editingNodeId, selectedNodeIds, measuredSizes, {
        edges: detailEdges ?? [],
        pickingTextNodeId,
        pointingSourceNodeId: activePointerDraft?.sourceNodeId ?? null,
        hoveredPointerEdgeId,
      })
    : [];

  const flowNodes: CanvasFlowNode[] = applyTransientFlowOverrides(rawFlowNodes, transient);

  const flowEdges =
    detailEdges && detailNodes
      ? toFlowEdges(
          detailEdges,
          detailNodes,
          edgeHandlers,
          editingEdgeId,
          selectedEdgeIds,
          hoveredPointerEdgeId,
        )
      : [];

  const selectedNodes = detail ? detail.nodes.filter((node) => selectedNodeIds.has(node.id)) : [];
  const selectedEdges = detail ? detail.edges.filter((edge) => selectedEdgeIds.has(edge.id)) : [];
  const primarySelectedNode = selectedNodes.length === 1 ? selectedNodes[0]! : null;
  const primarySelectedEdge =
    selectedNodes.length === 0 && selectedEdges.length === 1 ? selectedEdges[0]! : null;
  const annotatingNode =
    annotatingTarget && detail
      ? (detail.nodes.find((node) => node.id === annotatingTarget.nodeId && node.image !== null) ??
        null)
      : null;

  const resolveViewportCenterFlowPos = () => {
    const rect = flowContainerRef.current?.getBoundingClientRect();
    return rect
      ? reactFlow.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        })
      : { x: 160, y: 160 };
  };

  const insertImageFiles = async (
    files: ReadonlyArray<File>,
    options?: {
      readonly clientPoint?: { readonly x: number; readonly y: number } | null;
      readonly parentId?: string | null;
      readonly linkFromPointer?: CanvasPointerDraftSelection | null;
    },
  ) => {
    if (!detail || files.length === 0) return;
    setUploadingImagesCount((count) => count + files.length);
    const fallbackTitle = m(msg`Image`);
    const results = await Promise.all(
      files.map((file) =>
        uploadCanvasImageFile({
          registry,
          environmentId,
          file,
          fallbackTitle,
        }),
      ),
    ).finally(() => {
      setUploadingImagesCount((count) => Math.max(0, count - files.length));
    });

    const uploaded = results.filter((entry) => entry.ok);
    const failed = results.filter((entry) => !entry.ok);
    for (const err of failed) {
      toastManager.add({ type: "error", title: err.error });
    }
    if (uploaded.length === 0) return;

    const origin = options?.clientPoint
      ? reactFlow.screenToFlowPosition(options.clientPoint)
      : resolveViewportCenterFlowPos();
    const sizes = uploaded.map((item) => computeCanvasImageNodeSize(item.width, item.height));
    const positions = computeImageInsertPositions({ origin, sizes });
    const existingIds = new Set(detail.nodes.map((node) => node.id));
    const createdIds: string[] = [];
    const nodePatches = uploaded.map((item, index) => {
      const id = nextElementId("n", existingIds);
      existingIds.add(id);
      createdIds.push(id);
      const size = sizes[index]!;
      const pos = positions[index]!;
      return {
        id,
        kind: "image" as const,
        title: item.title,
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        parentId: options?.parentId ?? null,
        image: {
          attachmentId: item.attachmentId,
          width: item.width,
          height: item.height,
          annotations: [],
        },
      };
    });

    const linkPointer = options?.linkFromPointer ?? null;
    const pointerEdges =
      linkPointer && createdIds[0]
        ? [
            {
              id: nextElementId(
                "e",
                detail.edges.map((edge) => edge.id),
              ),
              sourceId: linkPointer.sourceNodeId,
              targetId: createdIds[0],
              kind: "ref" as const,
              label: linkPointer.quote,
              anchor: {
                field: linkPointer.field,
                start: linkPointer.start,
                end: linkPointer.end,
                quote: linkPointer.quote,
                targetAnnotationId: null,
                color: pickNextPointerColor(detail.edges, linkPointer.sourceNodeId),
              },
            },
          ]
        : undefined;

    const ok = await editCanvas(
      {
        nodes: nodePatches,
        ...(pointerEdges ? { edges: pointerEdges } : {}),
      },
      m(msg`Failed to insert image`),
    );
    if (ok) {
      setSelectedNodeIds(new Set(createdIds));
      setSelectedEdgeIds(new Set());
      if (linkPointer) {
        setActivePointerDraft(null);
        pointingSourceElRef.current = null;
      }
      toastManager.add({
        type: "success",
        title: linkPointer
          ? m(msg`Pasted image and linked “${{ quote: linkPointer.quote }}”`)
          : uploaded.length === 1
            ? m(msg`Inserted image onto canvas`)
            : m(msg`Inserted ${{ count: uploaded.length }} images onto canvas`),
      });
    } else {
      for (const item of uploaded) {
        deletePendingAttachmentUpload({
          registry,
          remove: attachmentEnvironment.remove,
          environmentId,
          attachmentId: item.attachmentId,
        });
      }
    }
  };

  const replaceNodeImageFile = async (nodeId: string, file: File) => {
    if (!detail) return;
    setUploadingImagesCount((count) => count + 1);
    const result = await uploadCanvasImageFile({
      registry,
      environmentId,
      file,
      fallbackTitle: m(msg`Image`),
    }).finally(() => {
      setUploadingImagesCount((count) => Math.max(0, count - 1));
    });

    if (!result.ok) {
      toastManager.add({ type: "error", title: result.error });
      return;
    }

    const size = computeCanvasImageNodeSize(result.width, result.height);
    const ok = await editCanvas(
      {
        nodes: [
          {
            id: nodeId,
            width: size.width,
            height: size.height,
            image: {
              attachmentId: result.attachmentId,
              width: result.width,
              height: result.height,
              annotations: [],
            },
          },
        ],
      },
      m(msg`Failed to replace image`),
    );
    if (ok) {
      toastManager.add({ type: "success", title: m(msg`Replaced image`) });
    } else {
      deletePendingAttachmentUpload({
        registry,
        remove: attachmentEnvironment.remove,
        environmentId,
        attachmentId: result.attachmentId,
      });
    }
  };

  const handleSaveAnnotations = async (
    node: CanvasNode,
    annotations: ReadonlyArray<CanvasImageAnnotation>,
  ): Promise<boolean> => {
    if (!detail || !node.image) return false;
    const ok = await editCanvas(
      {
        nodes: [
          {
            id: node.id,
            image: {
              ...node.image,
              annotations,
            },
          },
        ],
      },
      m(msg`Failed to save image annotations`),
    );
    if (ok) {
      toastManager.add({ type: "success", title: m(msg`Saved image annotations`) });
    }
    return ok;
  };

  const handleBranchAnnotationToNode = async (
    sourceNode: CanvasNode,
    annotation: CanvasImageAnnotation,
    index: number,
  ): Promise<boolean> => {
    if (!detail) return false;
    const nodeId = nextElementId(
      "n",
      detail.nodes.map((node) => node.id),
    );
    const edgeId = nextElementId(
      "e",
      detail.edges.map((edge) => edge.id),
    );
    const { x, y, parentId } = computeDivergentNodePosition({
      anchor: sourceNode,
      direction: "right",
      existingNodes: detail.nodes,
    });
    const noteText = annotation.text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
    const noteLines = noteText ? noteText.split("\n") : [];
    const firstLine = noteLines[0]?.trim() ?? "";
    const title = firstLine
      ? firstLine.length > 64
        ? `${firstLine.slice(0, 61)}...`
        : firstLine
      : m(msg`Annotation #${{ number: index + 1 }}`);
    const restBody = noteLines.slice(1).join("\n").replace(/^\n+/, "").trimEnd();
    const body = firstLine.length > 64 ? noteText : restBody;

    const ok = await editCanvas(
      {
        nodes: [{ id: nodeId, kind: "idea", title, body, x, y, parentId }],
        edges: [
          {
            id: edgeId,
            sourceId: sourceNode.id,
            targetId: nodeId,
            label: `#${index + 1}`,
            kind: "ref",
          },
        ],
      },
      m(msg`Failed to create node from annotation`),
    );
    if (ok) {
      toastManager.add({
        type: "success",
        title: m(msg`Created connected node from annotation #${{ number: index + 1 }}`),
      });
    }
    return ok;
  };

  const spawnConnectedIdea = async (anchor: CanvasNode, direction: "left" | "right") => {
    if (!detail) return;
    const nodeId = nextElementId(
      "n",
      detail.nodes.map((node) => node.id),
    );
    const edgeId = nextElementId(
      "e",
      detail.edges.map((edge) => edge.id),
    );
    const { x, y, parentId } = computeDivergentNodePosition({
      anchor,
      direction,
      existingNodes: detail.nodes,
    });
    const edge =
      direction === "right"
        ? { id: edgeId, sourceId: anchor.id, targetId: nodeId, kind: "flow" as const }
        : { id: edgeId, sourceId: nodeId, targetId: anchor.id, kind: "flow" as const };

    const ok = await editCanvas(
      {
        nodes: [{ id: nodeId, kind: "idea", title: m(msg`New idea`), x, y, parentId }],
        edges: [edge],
      },
      m(msg`Failed to create connected idea`),
    );
    if (ok) {
      setSelectedNodeIds(new Set([nodeId]));
      setSelectedEdgeIds(new Set());
      setEditingNodeId(nodeId);
    }
  };

  const deleteSelection = async () => {
    if (selectedNodes.length === 0 && selectedEdges.length === 0) return;
    const ok = await editCanvas(
      {
        deleteNodeIds: selectedNodes.map((node) => node.id),
        deleteEdgeIds: selectedEdges.map((edge) => edge.id),
      },
      m(msg`Failed to delete selection`),
    );
    if (ok) {
      setSelectedNodeIds(new Set());
      setSelectedEdgeIds(new Set());
    }
  };

  // Deleting or committing the focused element drops focus to the document body. The canvas
  // keeps its shortcuts then, until the user goes somewhere else.
  const lastFocusRef = useRef<"flow" | "toolbar" | null>(null);
  const onWindowKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (annotatingTarget !== null || sendDialogOpen) return;
    const lastFocus = lastFocusRef.current;
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (
        (key === "z" || key === "y") &&
        canvasOwnsShortcut(event.target, workspaceRef.current, lastFocus !== null, "undo")
      ) {
        event.preventDefault();
        void restoreHistory(key === "y" || event.shiftKey);
        return;
      }
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (!canvasOwnsShortcut(event.target, flowContainerRef.current, lastFocus === "flow", "edit"))
      return;
    if (!detail) return;

    if (event.key === "Escape") {
      setActivePointerDraft(null);
      pointingSourceElRef.current = null;
      setPickingTextNodeId(null);
      setEditingNodeId(null);
      setEditingEdgeId(null);
      setCreateFormOpen(false);
      setConfirmDeleteCanvas(false);
      return;
    }

    if (activePointerDraft !== null) return;

    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      void deleteSelection();
    } else if (event.key === "Tab" && selectedNodes.length === 1) {
      event.preventDefault();
      void spawnConnectedIdea(selectedNodes[0]!, event.shiftKey ? "left" : "right");
    } else if (
      event.key.toLowerCase() === "l" &&
      selectedNodes.length === 1 &&
      selectedNodes[0]!.kind !== "image" &&
      selectedNodes[0]!.kind !== "group"
    ) {
      event.preventDefault();
      setEditingNodeId(null);
      setPickingTextNodeId((current) =>
        current === selectedNodes[0]!.id ? null : selectedNodes[0]!.id,
      );
    } else if (event.key === "Enter" && selectedNodes.length === 1) {
      event.preventDefault();
      setPickingTextNodeId(null);
      setEditingNodeId(selectedNodes[0]!.id);
    } else if (
      event.key === " " &&
      selectedNodes.length === 1 &&
      selectedNodes[0]!.kind === "image" &&
      selectedNodes[0]!.image !== null
    ) {
      event.preventDefault();
      setAnnotatingTarget({ nodeId: selectedNodes[0]!.id, annotationId: null });
    }
  });

  const onWindowPaste = useStableCallback((event: ClipboardEvent) => {
    if (annotatingTarget !== null || sendDialogOpen) return;
    if (!detail) return;
    if (isEditableFocused(event.target)) return;
    const files = extractImageFilesFromDataTransfer(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void insertImageFiles(files, {
      clientPoint: lastPointerClientRef.current,
      linkFromPointer: activePointerDraft,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds window keyboard, paste, and drag-overlay reset listeners once per mounted canvas
  useEffect(() => {
    const resetDragOverlay = () => {
      if (dragDepthRef.current !== 0) {
        dragDepthRef.current = 0;
        setIsDraggingFiles(false);
      }
    };

    const trackFocus = (event: Event) => {
      const target = event.target instanceof Node ? event.target : null;
      lastFocusRef.current = flowContainerRef.current?.contains(target)
        ? "flow"
        : workspaceRef.current?.contains(target)
          ? "toolbar"
          : null;
    };

    window.addEventListener("focusin", trackFocus);
    window.addEventListener("pointerdown", trackFocus, true);
    window.addEventListener("keydown", onWindowKeyDown);
    window.addEventListener("paste", onWindowPaste);
    window.addEventListener("dragend", resetDragOverlay);
    window.addEventListener("drop", resetDragOverlay);
    window.addEventListener("blur", resetDragOverlay);
    return () => {
      window.removeEventListener("focusin", trackFocus);
      window.removeEventListener("pointerdown", trackFocus, true);
      window.removeEventListener("keydown", onWindowKeyDown);
      window.removeEventListener("paste", onWindowPaste);
      window.removeEventListener("dragend", resetDragOverlay);
      window.removeEventListener("drop", resetDragOverlay);
      window.removeEventListener("blur", resetDragOverlay);
    };
  }, [onWindowKeyDown, onWindowPaste]);

  const scheduleViewportSave = (viewport: Viewport) => {
    if (!detail || isSameViewport(viewport, detail.canvas.viewport)) return;
    if (viewportTimerRef.current !== null) {
      clearTimeout(viewportTimerRef.current);
    }
    const targetCanvasId = detail.canvas.id;
    viewportTimerRef.current = setTimeout(() => {
      viewportTimerRef.current = null;
      void runAtomCommand(
        registry,
        canvasEnvironment.update,
        {
          environmentId,
          input: {
            id: targetCanvasId,
            viewport: {
              x: Math.round(viewport.x * 10) / 10,
              y: Math.round(viewport.y * 10) / 10,
              zoom: Math.round(viewport.zoom * 1000) / 1000,
            },
          },
        },
        { label: "canvas:save-viewport", reportFailure: false, reportDefect: true },
      );
    }, 500);
  };

  const persistResize = async (
    nodeId: string,
    dimensions: { readonly width: number; readonly height: number },
  ) => {
    if (!detail) return;
    const allNodes = reactFlow.getNodes();
    const target = allNodes.find((node) => node.id === nodeId);
    if (!target) return;

    const updatedTarget = {
      ...target,
      width: dimensions.width,
      height: dimensions.height,
      measured: dimensions,
    };
    const moves = collectMoveNodesPayload({
      movedFlowNodes: [updatedTarget],
      allFlowNodes: allNodes.map((node) => (node.id === nodeId ? updatedTarget : node)),
      serverNodes: detail.nodes,
      includeSize: true,
    });
    if (moves.length === 0) return;
    const settledPosTokens = new Map<string, number>();
    const posToken = positionTokensRef.current.get(nodeId);
    if (posToken !== undefined) settledPosTokens.set(nodeId, posToken);
    const settledSizeTokens = new Map<string, number>();
    const sizeToken = sizeTokensRef.current.get(nodeId);
    if (sizeToken !== undefined) settledSizeTokens.set(nodeId, sizeToken);

    await editCanvas({ nodes: moves }, m(msg`Failed to resize node`)).finally(() => {
      setTransient((current) =>
        clearSettledTransientOverrides(current, settledPosTokens, settledSizeTokens),
      );
    });
  };

  const handleNodesChange = (changes: NodeChangeset<CanvasFlowNode>) => {
    if (!detail) return;

    let nextSelected: Set<string> | null = null;
    const positionUpdates = new Map<
      string,
      { readonly x: number; readonly y: number; readonly token: number }
    >();
    const sizeUpdates = new Map<
      string,
      { readonly width: number; readonly height: number; readonly token: number }
    >();
    const finishedResizes: Array<{
      readonly id: string;
      readonly dimensions: { readonly width: number; readonly height: number };
    }> = [];
    const measuredUpdates = new Map<string, { readonly width: number; readonly height: number }>();

    for (const change of changes) {
      if (change.type === "select") {
        if (!nextSelected) nextSelected = new Set(selectedNodeIds);
        if (change.selected) nextSelected.add(change.id);
        else nextSelected.delete(change.id);
      } else if (change.type === "position" && change.position) {
        const token = nextTransientTokenRef.current++;
        positionTokensRef.current.set(change.id, token);
        positionUpdates.set(change.id, { x: change.position.x, y: change.position.y, token });
      } else if (change.type === "dimensions" && change.dimensions) {
        const { width, height } = change.dimensions;
        if (width > 0 && height > 0) {
          const prev = measuredSizes.get(change.id);
          if (!prev || prev.width !== width || prev.height !== height) {
            measuredUpdates.set(change.id, { width, height });
          }
        }
        if (change.resizing === true) {
          resizingIdsRef.current.add(change.id);
          const token = nextTransientTokenRef.current++;
          sizeTokensRef.current.set(change.id, token);
          sizeUpdates.set(change.id, {
            width,
            height,
            token,
          });
        } else if (change.resizing === false && resizingIdsRef.current.has(change.id)) {
          resizingIdsRef.current.delete(change.id);
          const token = nextTransientTokenRef.current++;
          sizeTokensRef.current.set(change.id, token);
          sizeUpdates.set(change.id, {
            width,
            height,
            token,
          });
          finishedResizes.push({ id: change.id, dimensions: change.dimensions });
        }
      }
    }

    if (nextSelected) {
      setSelectedNodeIds(nextSelected);
    }
    if (measuredUpdates.size > 0) {
      setMeasuredSizes((current) => {
        const next = new Map(current);
        for (const [id, dims] of measuredUpdates) {
          next.set(id, dims);
        }
        return next;
      });
    }
    if (positionUpdates.size > 0 || sizeUpdates.size > 0) {
      setTransient((current) => {
        const nextPositions =
          positionUpdates.size > 0 ? new Map(current.positions) : current.positions;
        if (positionUpdates.size > 0) {
          for (const [id, entry] of positionUpdates) {
            (nextPositions as Map<string, typeof entry>).set(id, entry);
          }
        }
        const nextSizes = sizeUpdates.size > 0 ? new Map(current.sizes) : current.sizes;
        if (sizeUpdates.size > 0) {
          for (const [id, entry] of sizeUpdates) {
            (nextSizes as Map<string, typeof entry>).set(id, entry);
          }
        }
        return {
          nextToken: nextTransientTokenRef.current,
          positions: nextPositions,
          sizes: nextSizes,
        };
      });
    }
    for (const resize of finishedResizes) {
      void persistResize(resize.id, resize.dimensions);
    }
  };

  const handleEdgesChange = (changes: EdgeChangeset<CanvasFlowEdge>) => {
    let nextSelected: Set<string> | null = null;
    for (const change of changes) {
      if (change.type === "select") {
        if (!nextSelected) nextSelected = new Set(selectedEdgeIds);
        if (change.selected) nextSelected.add(change.id);
        else nextSelected.delete(change.id);
      }
    }
    if (nextSelected) {
      setSelectedEdgeIds(nextSelected);
    }
  };

  const handleNodeDragStop = async (
    _event: globalThis.MouseEvent | TouchEvent,
    _node: CanvasFlowNode,
    draggedNodes: CanvasFlowNode[],
  ) => {
    if (!detail || draggedNodes.length === 0) return;
    const moves = collectMoveNodesPayload({
      movedFlowNodes: draggedNodes,
      allFlowNodes: reactFlow.getNodes(),
      serverNodes: detail.nodes,
    });
    const settledPosTokens = new Map<string, number>();
    for (const moved of draggedNodes) {
      const token = positionTokensRef.current.get(moved.id);
      if (token !== undefined) settledPosTokens.set(moved.id, token);
    }
    if (moves.length === 0) {
      setTransient((current) =>
        clearSettledTransientOverrides(current, settledPosTokens, new Map()),
      );
      return;
    }
    await editCanvas({ nodes: moves }, m(msg`Failed to save node position`)).finally(() => {
      setTransient((current) =>
        clearSettledTransientOverrides(current, settledPosTokens, new Map()),
      );
    });
  };

  const handleConnect = async (connection: Connection) => {
    if (!detail || !connection.source || !connection.target) return;
    if (connection.source === connection.target) return;
    const edgeId = nextElementId(
      "e",
      detail.edges.map((edge) => edge.id),
    );
    const ok = await editCanvas(
      {
        edges: [
          {
            id: edgeId,
            sourceId: connection.source,
            targetId: connection.target,
            kind: "flow",
            label: "",
          },
        ],
      },
      m(msg`Failed to connect nodes`),
    );
    if (ok) {
      setSelectedNodeIds(new Set());
      setSelectedEdgeIds(new Set([edgeId]));
    }
  };

  const handleConnectEnd: OnConnectEnd = (event, connectionState) => {
    if (!detail) return;
    if (connectionState.isValid || !connectionState.fromNode || connectionState.toNode) return;
    const targetEl = event.target instanceof HTMLElement ? event.target : null;
    if (targetEl?.closest(".react-flow__controls, .react-flow__minimap, .react-flow__panel")) {
      return;
    }

    const fromNode = detail.nodes.find((node) => node.id === connectionState.fromNode!.id);
    if (!fromNode) return;

    const point =
      "changedTouches" in event && event.changedTouches[0]
        ? event.changedTouches[0]
        : (event as globalThis.MouseEvent);
    const flowPos = reactFlow.screenToFlowPosition({ x: point.clientX, y: point.clientY });
    const x =
      flowPos.x < fromNode.x ? Math.round(flowPos.x - DEFAULT_NODE_WIDTH) : Math.round(flowPos.x);
    const y = Math.round(flowPos.y - DEFAULT_NODE_HEIGHT / 2);

    const newNodeId = nextElementId(
      "n",
      detail.nodes.map((node) => node.id),
    );
    const newEdgeId = nextElementId(
      "e",
      detail.edges.map((edge) => edge.id),
    );

    void editCanvas(
      {
        nodes: [
          {
            id: newNodeId,
            kind: "idea",
            title: m(msg`New idea`),
            x,
            y,
            parentId: fromNode.parentId,
          },
        ],
        edges: [
          {
            id: newEdgeId,
            sourceId: fromNode.id,
            targetId: newNodeId,
            kind: "flow",
          },
        ],
      },
      m(msg`Failed to branch node`),
    ).then((ok) => {
      if (ok) {
        setSelectedNodeIds(new Set([newNodeId]));
        setSelectedEdgeIds(new Set());
        setEditingNodeId(newNodeId);
      }
    });
  };

  const handleFlowDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!detail) return;
    const targetEl = event.target instanceof HTMLElement ? event.target : null;
    if (
      targetEl?.closest(
        ".react-flow__node-canvasCard, .react-flow__node-canvasImage, .react-flow__edge, .react-flow__edgelabel-renderer, .react-flow__panel, .react-flow__controls, .react-flow__minimap, input, textarea, button",
      )
    ) {
      return;
    }

    const groupEl = targetEl?.closest<HTMLElement>("[data-canvas-group-id]");
    const parentId = groupEl?.dataset.canvasGroupId ?? null;
    const flowPos = reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const x = Math.round(flowPos.x - DEFAULT_NODE_WIDTH / 2);
    const y = Math.round(flowPos.y - DEFAULT_NODE_HEIGHT / 2);
    const nodeId = nextElementId(
      "n",
      detail.nodes.map((node) => node.id),
    );

    void editCanvas(
      {
        nodes: [{ id: nodeId, kind: "idea", title: m(msg`New idea`), x, y, parentId }],
      },
      m(msg`Failed to create idea node`),
    ).then((ok) => {
      if (ok) {
        setSelectedNodeIds(new Set([nodeId]));
        setSelectedEdgeIds(new Set());
        setEditingNodeId(nodeId);
      }
    });
  };

  const handleFlowDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleFlowDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleFlowDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleFlowDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);

    const files = extractImageFilesFromDataTransfer(event.dataTransfer);
    if (files.length === 0) {
      toastManager.add({
        type: "info",
        title: m(msg`Only image files can be dropped onto the canvas.`),
      });
      return;
    }

    const targetEl = event.target instanceof HTMLElement ? event.target : null;
    const groupEl = targetEl?.closest<HTMLElement>("[data-canvas-group-id]");
    const parentId = groupEl?.dataset.canvasGroupId ?? null;
    void insertImageFiles(files, {
      clientPoint: { x: event.clientX, y: event.clientY },
      linkFromPointer: activePointerDraft,
      parentId,
    });
  };

  const handleInsertImageFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (files.length > 0) {
      void insertImageFiles(files);
    }
  };

  const handleReplaceImageFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    const targetNodeId = replaceImageTargetIdRef.current;
    event.target.value = "";
    replaceImageTargetIdRef.current = null;
    if (file && targetNodeId) {
      void replaceNodeImageFile(targetNodeId, file);
    }
  };

  const handleAddCenterNode = async () => {
    if (!detail) return;
    const rect = flowContainerRef.current?.getBoundingClientRect();
    const center = rect
      ? reactFlow.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        })
      : { x: 120, y: 120 };
    const nodeId = nextElementId(
      "n",
      detail.nodes.map((node) => node.id),
    );

    const ok = await editCanvas(
      {
        nodes: [
          {
            id: nodeId,
            kind: "idea",
            title: m(msg`New idea`),
            x: Math.round(center.x - DEFAULT_NODE_WIDTH / 2),
            y: Math.round(center.y - DEFAULT_NODE_HEIGHT / 2),
          },
        ],
      },
      m(msg`Failed to create node`),
    );
    if (ok) {
      setSelectedNodeIds(new Set([nodeId]));
      setSelectedEdgeIds(new Set());
      setEditingNodeId(nodeId);
    }
  };

  const handleAddGroup = async () => {
    if (!detail) return;
    const groupId = nextElementId(
      "g",
      detail.nodes.map((node) => node.id),
    );
    const selectedNonGroups = selectedNodes.filter((node) => node.kind !== "group");

    if (selectedNonGroups.length > 0) {
      const minX = Math.min(...selectedNonGroups.map((node) => node.x));
      const minY = Math.min(...selectedNonGroups.map((node) => node.y));
      const maxRight = Math.max(...selectedNonGroups.map((node) => node.x + node.width));
      const maxBottom = Math.max(...selectedNonGroups.map((node) => node.y + node.height));
      const x = Math.round(minX - GROUP_PADDING_X);
      const y = Math.round(minY - GROUP_PADDING_TOP);
      const width = Math.max(280, Math.round(maxRight - minX + GROUP_PADDING_X * 2));
      const height = Math.max(
        180,
        Math.round(maxBottom - minY + GROUP_PADDING_TOP + GROUP_PADDING_BOTTOM),
      );

      const ok = await editCanvas(
        {
          nodes: [
            {
              id: groupId,
              kind: "group",
              title: m(msg`New group`),
              x,
              y,
              width,
              height,
            },
            ...selectedNonGroups.map((node) => ({ id: node.id, parentId: groupId })),
          ],
        },
        m(msg`Failed to create group`),
      );
      if (ok) {
        setSelectedNodeIds(new Set([groupId]));
        setEditingNodeId(groupId);
      }
      return;
    }

    const rect = flowContainerRef.current?.getBoundingClientRect();
    const center = rect
      ? reactFlow.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        })
      : { x: 200, y: 180 };

    const ok = await editCanvas(
      {
        nodes: [
          {
            id: groupId,
            kind: "group",
            title: m(msg`New group`),
            x: Math.round(center.x - DEFAULT_GROUP_WIDTH / 2),
            y: Math.round(center.y - DEFAULT_GROUP_HEIGHT / 2),
            width: DEFAULT_GROUP_WIDTH,
            height: DEFAULT_GROUP_HEIGHT,
          },
        ],
      },
      m(msg`Failed to create group`),
    );
    if (ok) {
      setSelectedNodeIds(new Set([groupId]));
      setEditingNodeId(groupId);
    }
  };

  const handleLayout = async (direction: "LR" | "TB") => {
    if (!detail) return;
    const before = currentDetail();
    const after = await runCanvasCommand(
      canvasEnvironment.layout,
      { id: detail.canvas.id, direction },
      m(msg`Failed to auto-layout canvas`),
    );
    if (after) {
      recordEdit(before, after, {
        nodes: after.nodes.map(({ id, x, y, width, height }) => ({ id, x, y, width, height })),
      });
      requestAnimationFrame(() => {
        void reactFlow.fitView({ padding: 0.16, duration: 280, maxZoom: 1.15 });
      });
    }
  };

  const handleCopyMarkdown = async () => {
    if (!detail) return;
    const ok = await writeTextToClipboard(detail.markdown, namedClipboardTarget("canvas markdown"));
    if (ok) toastManager.add({ type: "success", title: m(msg`Copied canvas as Markdown`) });
  };

  const handlePromoteNodeToTask = async (node: CanvasNode): Promise<boolean> => {
    if (!detail) return false;
    setCreatingTaskForNodeId(node.id);
    const createResult = await runAtomCommand(
      registry,
      taskboardEnvironment.create,
      {
        environmentId,
        input: {
          title: node.title,
          canvasId: detail.canvas.id,
          description: node.body,
          status: "todo",
          actor: "user",
          envId: environmentId,
        },
      },
      { label: "canvas:promote-to-task", reportFailure: false, reportDefect: true },
    ).finally(() => setCreatingTaskForNodeId(null));

    if (createResult._tag === "Failure") {
      reportCommandError(createResult, m(msg`Failed to create task`));
      return false;
    }

    const createdTaskId = createResult.value.task.id;
    const linkOk = await editCanvas(
      { nodes: [{ id: node.id, linkedTaskId: createdTaskId }] },
      m(msg`Task created, but failed to link canvas node`),
    );
    if (linkOk) {
      toastManager.add({
        type: "success",
        title: m(msg`Added task #{id} to To do`, { id: createdTaskId }),
      });
    }
    return linkOk;
  };

  const handleFocusNode = (nodeId: string) => {
    setSelectedNodeIds(new Set([nodeId]));
    setSelectedEdgeIds(new Set());
    void reactFlow.fitView({
      nodes: [{ id: nodeId }],
      padding: 0.45,
      duration: 320,
      maxZoom: 1.2,
    });
  };

  const handleCreateFromToolbar = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await runToolbarAction("canvas", () =>
      onCreateCanvas(newCanvasTitle.trim() || gt`Untitled Thinking Canvas`),
    );
    if (ok) {
      setNewCanvasTitle("");
      setCreateFormOpen(false);
    }
  };

  const canTidy = detail !== null && detail !== undefined && detail.nodes.length > 0;
  const activeCanvasTitle =
    canvases.find((candidate) => candidate.id === canvasId)?.title ??
    detail?.canvas.title ??
    gt`Canvas`;

  return (
    <div ref={workspaceRef} className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div
        data-testid="canvas-toolbar"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-background px-4 py-2"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Select
            value={String(canvasId)}
            onValueChange={(value) => {
              const parsed = Number(value);
              if (Number.isInteger(parsed) && parsed > 0) {
                onSelectCanvas(parsed);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={gt`Active canvas`}
              className="w-auto min-w-36 max-w-56"
            >
              <SelectValue>{activeCanvasTitle}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="start" alignItemWithTrigger={false}>
              {canvases.map((candidate) => (
                <SelectItem key={candidate.id} value={String(candidate.id)}>
                  {candidate.title}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>

          {createFormOpen ? (
            <form
              onSubmit={(event) => void handleCreateFromToolbar(event)}
              className="flex items-center gap-1.5"
            >
              <Input
                type="text"
                size="compact"
                autoFocus
                value={newCanvasTitle}
                onChange={(event) => setNewCanvasTitle(event.target.value)}
                placeholder={gt`New canvas title...`}
                aria-label={gt`New canvas title`}
                className="w-40"
              />
              <Button type="submit" size="compact" disabled={pendingActions.has("canvas")}>
                <T>Create</T>
              </Button>
              <Button
                type="button"
                size="compact"
                variant="outline"
                onClick={() => {
                  setCreateFormOpen(false);
                  setNewCanvasTitle("");
                }}
              >
                <T>Cancel</T>
              </Button>
            </form>
          ) : null}

          {confirmDeleteCanvas ? (
            <div className="flex items-center gap-1">
              <Button
                size="compact"
                variant="destructive"
                disabled={pendingActions.has("canvas")}
                onClick={() => {
                  void runToolbarAction("canvas", () => onDeleteCanvas(canvasId)).then((ok) => {
                    if (ok) setConfirmDeleteCanvas(false);
                  });
                }}
              >
                <T>Delete canvas</T>
              </Button>
              <Button
                size="compact"
                variant="outline"
                onClick={() => setConfirmDeleteCanvas(false)}
              >
                <T>Cancel</T>
              </Button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="compact"
            variant="outline"
            disabled={!detail || pendingActions.has("insert")}
            onClick={() => void runToolbarAction("insert", handleAddCenterNode)}
          >
            <PlusIcon />
            <span>
              <T>Idea</T>
            </span>
          </Button>

          <Button
            size="compact"
            variant="outline"
            disabled={!detail || pendingActions.has("insert")}
            onClick={() => void runToolbarAction("insert", handleAddGroup)}
          >
            <FolderPlusIcon />
            <span>
              <T>Group</T>
            </span>
          </Button>

          <Button
            size="compact"
            variant="outline"
            disabled={!detail || uploadingImagesCount > 0}
            onClick={() => insertImageInputRef.current?.click()}
          >
            {uploadingImagesCount > 0 ? <Spinner className="size-3.5" /> : <ImagePlusIcon />}
            <span>
              <T>Image</T>
            </span>
          </Button>

          <input
            ref={insertImageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleInsertImageFileInput}
          />
          <input
            ref={replaceImageInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleReplaceImageFileInput}
          />

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="compact"
                  variant="outline"
                  aria-label={gt`Undo`}
                  disabled={!detail || saving || undoStack.length === 0}
                  onClick={() => void restoreHistory(false)}
                />
              }
            >
              <Undo2Icon />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{gt`Undo`}</TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="compact"
                  variant="outline"
                  aria-label={gt`Redo`}
                  disabled={!detail || saving || redoStack.length === 0}
                  onClick={() => void restoreHistory(true)}
                />
              }
            >
              <Redo2Icon />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{gt`Redo`}</TooltipPopup>
          </Tooltip>

          <Button
            size="compact"
            variant="default"
            disabled={!detail}
            onClick={() => setSendDialogOpen(true)}
          >
            <BotIcon />
            <span>
              <T>Send to Agent</T>
            </span>
          </Button>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="compact"
                  variant={sidePanelOpen ? "secondary" : "outline"}
                  aria-label={gt`Details and outline`}
                  aria-pressed={sidePanelOpen}
                  onClick={() => setSidePanelOpen((open) => !open)}
                />
              }
            >
              <PanelRightIcon />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{gt`Details and outline`}</TooltipPopup>
          </Tooltip>

          <Menu>
            <MenuTrigger
              render={
                <Button size="compact" variant="outline" aria-label={gt`More canvas actions`} />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                disabled={!canTidy || pendingActions.has("layout")}
                onClick={() => void runToolbarAction("layout", () => handleLayout("LR"))}
              >
                <ArrowLeftRightIcon aria-hidden />
                <span>
                  <T>Tidy up left to right</T>
                </span>
              </MenuItem>
              <MenuItem
                disabled={!canTidy || pendingActions.has("layout")}
                onClick={() => void runToolbarAction("layout", () => handleLayout("TB"))}
              >
                <ArrowDownUpIcon aria-hidden />
                <span>
                  <T>Tidy up top to bottom</T>
                </span>
              </MenuItem>
              <MenuItem disabled={!detail} onClick={() => void handleCopyMarkdown()}>
                <CopyIcon aria-hidden />
                <span>
                  <T>Copy as Markdown</T>
                </span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => setCreateFormOpen(true)}>
                <PlusIcon aria-hidden />
                <span>
                  <T>New canvas</T>
                </span>
              </MenuItem>
              <MenuItem variant="destructive" onClick={() => setConfirmDeleteCanvas(true)}>
                <Trash2Icon aria-hidden />
                <span>
                  <T>Delete canvas…</T>
                </span>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {/* Main Canvas + Side Panel */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {isLoading || !detail ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Spinner className="size-5" />
          </div>
        ) : (
          <>
            <div
              ref={flowContainerRef}
              data-t3-canvas-flow=""
              onDragEnter={handleFlowDragEnter}
              onDragOver={handleFlowDragOver}
              onDragLeave={handleFlowDragLeave}
              onDrop={handleFlowDrop}
              onPointerMove={(event) => {
                lastPointerClientRef.current = { x: event.clientX, y: event.clientY };
                if (
                  activePointerDraft &&
                  flowContainerRef.current &&
                  pointingBeamSvgRef.current &&
                  pointingBeamPathRef.current
                ) {
                  let sourceEl = pointingSourceElRef.current;
                  if (
                    !sourceEl ||
                    !sourceEl.isConnected ||
                    sourceEl.dataset.canvasNodeId !== activePointerDraft.sourceNodeId
                  ) {
                    sourceEl = flowContainerRef.current.querySelector<HTMLElement>(
                      `[data-canvas-node-id="${activePointerDraft.sourceNodeId}"]`,
                    );
                    pointingSourceElRef.current = sourceEl;
                  }
                  if (sourceEl) {
                    const containerRect = flowContainerRef.current.getBoundingClientRect();
                    const sourceRect = sourceEl.getBoundingClientRect();
                    const x1 = sourceRect.left + sourceRect.width / 2 - containerRect.left;
                    const y1 = sourceRect.top + sourceRect.height / 2 - containerRect.top;
                    const x2 = event.clientX - containerRect.left;
                    const y2 = event.clientY - containerRect.top;
                    pointingBeamPathRef.current.setAttribute(
                      "d",
                      `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${Math.min(y1, y2) - 36} ${x2} ${y2}`,
                    );
                    pointingBeamSvgRef.current.style.opacity = "1";
                  }
                }
              }}
              onPointerLeave={() => {
                lastPointerClientRef.current = null;
                if (pointingBeamSvgRef.current) {
                  pointingBeamSvgRef.current.style.opacity = "0";
                }
              }}
              onClick={() => {
                if (activePointerDraft) {
                  setActivePointerDraft(null);
                  pointingSourceElRef.current = null;
                }
              }}
              className="relative min-w-0 flex-1"
            >
              <ReactFlow
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                connectionMode={ConnectionMode.Loose}
                connectionRadius={32}
                defaultViewport={detail.canvas.viewport}
                fitView={
                  detail.nodes.length > 0 &&
                  detail.canvas.viewport.x === 0 &&
                  detail.canvas.viewport.y === 0 &&
                  detail.canvas.viewport.zoom === 1
                }
                fitViewOptions={{ padding: 0.22, maxZoom: 1.05 }}
                minZoom={0.2}
                maxZoom={2}
                zoomOnDoubleClick={false}
                deleteKeyCode={null}
                proOptions={{ hideAttribution: true }}
                onNodesChange={handleNodesChange}
                onEdgesChange={handleEdgesChange}
                onNodeDragStop={(event, node, nodes) => void handleNodeDragStop(event, node, nodes)}
                onConnect={(connection) => void handleConnect(connection)}
                onConnectEnd={handleConnectEnd}
                onDoubleClick={handleFlowDoubleClick}
                onMoveEnd={(_event, viewport) => scheduleViewportSave(viewport)}
              >
                <Background variant={BackgroundVariant.Dots} gap={20} size={1.25} />
                <Controls showInteractive={false} />
                <MiniMap pannable zoomable className="max-sm:hidden" />
              </ReactFlow>

              {activePointerDraft ? (
                <>
                  <svg
                    ref={pointingBeamSvgRef}
                    style={{ opacity: 0 }}
                    className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
                  >
                    <defs>
                      <marker
                        id="canvas-live-pointer-arrow"
                        viewBox="0 0 10 10"
                        refX="8.5"
                        refY="5"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto"
                      >
                        <path d="M 1 1.5 L 9 5 L 1 8.5 z" className="fill-primary" />
                      </marker>
                    </defs>
                    <path
                      ref={pointingBeamPathRef}
                      d=""
                      fill="none"
                      strokeWidth={2.5}
                      strokeDasharray="6 4"
                      markerEnd="url(#canvas-live-pointer-arrow)"
                      className="stroke-primary"
                    />
                  </svg>
                  <div
                    onClick={(event) => event.stopPropagation()}
                    className="absolute inset-x-0 top-3 z-30 flex justify-center px-4"
                  >
                    <div className="flex items-center gap-2 rounded-full border border-primary/40 bg-card/95 px-3.5 py-1.5 text-xs text-foreground shadow-sm backdrop-blur-xs">
                      <CrosshairIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                      <span>
                        <T>
                          Pointing “<Var>{activePointerDraft.quote}</Var>”: click an image, mark, or
                          card, or press Cmd/Ctrl+V to paste & link
                        </T>
                      </span>
                      <Button
                        size="micro"
                        variant="outline"
                        onClick={() => {
                          setActivePointerDraft(null);
                          pointingSourceElRef.current = null;
                        }}
                      >
                        <T>Cancel</T>
                      </Button>
                    </div>
                  </div>
                </>
              ) : null}

              {isDraggingFiles ? (
                <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-primary/10 backdrop-blur-xs">
                  <div className="flex items-center gap-2 rounded-full border border-primary/40 bg-card/95 px-4 py-2 text-sm font-medium text-foreground shadow-sm">
                    <ImagePlusIcon aria-hidden className="size-4 text-primary" />
                    <span>
                      <T>Drop images to insert onto canvas</T>
                    </span>
                  </div>
                </div>
              ) : null}

              {detail.nodes.length === 0 ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-16 flex justify-center px-4">
                  <div className="rounded-full border border-border bg-card/90 px-3.5 py-1.5 text-xs text-muted-foreground shadow-xs/5">
                    <T>
                      Double-click to add an idea, drag or paste images (Cmd/Ctrl+V), or press Tab
                      to branch.
                    </T>
                  </div>
                </div>
              ) : null}
            </div>

            <CanvasSidePanel
              environmentId={environmentId}
              open={sidePanelOpen}
              tab={sidePanelTab}
              detail={detail}
              selectedNode={primarySelectedNode}
              selectedEdge={primarySelectedEdge}
              busyAction={saving}
              creatingTaskForNodeId={creatingTaskForNodeId}
              onTabChange={setSidePanelTab}
              onClose={() => setSidePanelOpen(false)}
              onUpdateCanvasMeta={(patch) =>
                runCanvasCommand(
                  canvasEnvironment.update,
                  { id: detail.canvas.id, ...patch },
                  m(msg`Failed to update canvas`),
                ).then((updated) => updated !== null)
              }
              onUpdateNode={(id, patch) =>
                editCanvas({ nodes: [{ id, ...patch }] }, m(msg`Failed to update node`))
              }
              onDeleteNode={(id) =>
                editCanvas({ deleteNodeIds: [id] }, m(msg`Failed to delete node`)).then((ok) => {
                  if (ok) setSelectedNodeIds(new Set());
                  return ok;
                })
              }
              onUpdateEdge={(id, patch) =>
                editCanvas({ edges: [{ id, ...patch }] }, m(msg`Failed to update connection`))
              }
              onDeleteEdge={(id) =>
                editCanvas({ deleteEdgeIds: [id] }, m(msg`Failed to delete connection`)).then(
                  (ok) => {
                    if (ok) setSelectedEdgeIds(new Set());
                    return ok;
                  },
                )
              }
              onPromoteNodeToTask={handlePromoteNodeToTask}
              onOpenLinkedTask={onOpenLinkedTask}
              onOpenAnnotator={(nodeId, annotationId) =>
                setAnnotatingTarget({ nodeId, annotationId: annotationId ?? null })
              }
              onReplaceNodeImage={(nodeId) => {
                replaceImageTargetIdRef.current = nodeId;
                replaceImageInputRef.current?.click();
              }}
              onFocusNode={handleFocusNode}
              onCopyMarkdown={handleCopyMarkdown}
            />
          </>
        )}
      </div>

      {annotatingNode ? (
        <CanvasImageAnnotatorDialog
          key={`${detail!.canvas.id}:${annotatingNode.id}`}
          environmentId={environmentId}
          node={annotatingNode}
          initialAnnotationId={annotatingTarget?.annotationId ?? null}
          saving={saving}
          onClose={() => setAnnotatingTarget(null)}
          onSave={(annotations) => handleSaveAnnotations(annotatingNode, annotations)}
          onBranchAnnotationToNode={(annotation, index) =>
            handleBranchAnnotationToNode(annotatingNode, annotation, index)
          }
        />
      ) : null}

      {sendDialogOpen && detail ? (
        <CanvasSendToAgentDialog
          environmentId={environmentId}
          detail={detail}
          selectedNodeIds={selectedNodeIds}
          onClose={() => setSendDialogOpen(false)}
        />
      ) : null}

      {/* Status bar summary */}
      {detail ? (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-background px-4 py-1 text-2xs text-muted-foreground tabular-nums">
          <span className="truncate">
            <T>
              <Var>{detail.nodes.length}</Var> nodes · <Var>{detail.edges.length}</Var> connections
            </T>
          </span>
          <span className="hidden sm:inline">
            <T>
              Double-click: new idea · Drop/Paste (Cmd/Ctrl+V): insert image · Double-click image:
              annotate
            </T>
          </span>
        </footer>
      ) : null}
    </div>
  );
}

export function CanvasWorkspace({
  environmentId,
  initialCanvasId,
  onOpenLinkedTask,
}: CanvasWorkspaceProps) {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const snapshotResult = useAtomValue(
    environmentId === null ? EMPTY_CANVAS_SNAPSHOT_ATOM : canvasEnvironment.snapshot(environmentId),
  );
  const snapshot = AsyncResult.getOrElse(snapshotResult, () => null);
  const isLoading = environmentId !== null && AsyncResult.isInitial(snapshotResult);

  const [selectedCanvasId, setSelectedCanvasId] = useState<number | null>(initialCanvasId ?? null);
  const [creatingCanvas, setCreatingCanvas] = useState(false);

  const canvases = snapshot?.canvases ?? [];
  const activeCanvasId =
    selectedCanvasId !== null && canvases.some((canvas) => canvas.id === selectedCanvasId)
      ? selectedCanvasId
      : (canvases[0]?.id ?? null);

  if (environmentId === null) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div className="rounded-lg border border-dashed border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          <T>Connect to an environment to view its canvases.</T>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground">
        <Spinner className="size-5" />
      </div>
    );
  }

  const handleCreateCanvas = async (title: string): Promise<boolean> => {
    setCreatingCanvas(true);
    const result = await runAtomCommand(
      registry,
      canvasEnvironment.create,
      { environmentId, input: { title } },
      { label: "canvas:create", reportFailure: false, reportDefect: true },
    ).finally(() => setCreatingCanvas(false));

    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            m(msg`Failed to create canvas`),
        });
      }
      return false;
    }

    setSelectedCanvasId(result.value.canvas.id);
    return true;
  };

  const handleDeleteCanvas = async (id: number): Promise<boolean> => {
    const result = await runAtomCommand(
      registry,
      canvasEnvironment.delete,
      { environmentId, input: { id } },
      { label: "canvas:delete", reportFailure: false, reportDefect: true },
    );

    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            m(msg`Failed to delete canvas`),
        });
      }
      return false;
    }

    if (selectedCanvasId === id) {
      setSelectedCanvasId(null);
    }
    return true;
  };

  if (activeCanvasId === null) {
    return <CanvasEmptyState busy={creatingCanvas} onCreateCanvas={handleCreateCanvas} />;
  }

  return (
    <ReactFlowProvider>
      <CanvasBoardEditor
        key={`${environmentId}:${activeCanvasId}`}
        environmentId={environmentId}
        canvases={canvases}
        canvasId={activeCanvasId}
        onSelectCanvas={setSelectedCanvasId}
        onCreateCanvas={handleCreateCanvas}
        onDeleteCanvas={handleDeleteCanvas}
        onOpenLinkedTask={onOpenLinkedTask}
      />
    </ReactFlowProvider>
  );
}
