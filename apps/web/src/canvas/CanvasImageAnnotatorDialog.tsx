import type {
  CanvasAnnotationColor,
  CanvasAnnotationPoint,
  CanvasImageAnnotation,
  CanvasNode,
  EnvironmentId,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  DownloadIcon,
  GitBranchPlusIcon,
  ImageOffIcon,
  MapPinIcon,
  MousePointer2Icon,
  PencilIcon,
  Redo2Icon,
  RotateCwIcon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useAssetUrlRefresh, useAssetUrlState } from "~/assets/assetUrls";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import {
  CanvasAnnotationOverlay,
  renderAnnotatedImageToBlob,
  type AnnotationHandleKind,
} from "./CanvasAnnotationOverlay";
import { ANNOTATION_COLOR_HEX, ANNOTATION_COLOR_LABELS } from "./CanvasPresentation";
import {
  CANVAS_ANNOTATION_COLOR_OPTIONS,
  areCanvasAnnotationsEqual,
  clampUnit,
  nextAnnotationId,
  normalizeAnnotationRect,
  simplifyFreehandPoints,
  translateCanvasAnnotation,
} from "./canvas.logic";
import styles from "./canvas.module.css";

type AnnotatorTool = "select" | "pin" | "rect" | "arrow" | "freehand" | "text";

type DragInteraction =
  | {
      readonly mode: "draw-rect";
      readonly start: CanvasAnnotationPoint;
    }
  | {
      readonly mode: "draw-arrow";
      readonly start: CanvasAnnotationPoint;
    }
  | {
      readonly mode: "draw-freehand";
      readonly points: CanvasAnnotationPoint[];
    }
  | {
      readonly mode: "move";
      readonly id: string;
      readonly start: CanvasAnnotationPoint;
      readonly original: CanvasImageAnnotation;
      readonly snapshotBefore: CanvasImageAnnotation[];
      moved: boolean;
    }
  | {
      readonly mode: "resize";
      readonly id: string;
      readonly handle: AnnotationHandleKind;
      readonly original: CanvasImageAnnotation;
      readonly snapshotBefore: CanvasImageAnnotation[];
      moved: boolean;
    };

const ANNOTATION_KIND_LABELS: Record<CanvasImageAnnotation["kind"], string> = {
  pin: msg("Pin", { $context: "canvas image annotation" }),
  rect: msg("Box", { $context: "canvas image annotation" }),
  arrow: msg("Arrow", { $context: "canvas image annotation" }),
  freehand: msg("Draw", { $context: "canvas image annotation" }),
  text: msg("Text", { $context: "canvas image annotation" }),
};

function AnnotationKindIcon({
  kind,
  className = "size-3.5 shrink-0",
}: {
  readonly kind: CanvasImageAnnotation["kind"];
  readonly className?: string;
}) {
  switch (kind) {
    case "pin":
      return <MapPinIcon aria-hidden className={className} />;
    case "rect":
      return <SquareIcon aria-hidden className={className} />;
    case "arrow":
      return <ArrowUpRightIcon aria-hidden className={className} />;
    case "freehand":
      return <PencilIcon aria-hidden className={className} />;
    case "text":
      return <TypeIcon aria-hidden className={className} />;
  }
}

function resizeAnnotation(
  original: CanvasImageAnnotation,
  handle: AnnotationHandleKind,
  point: CanvasAnnotationPoint,
): CanvasImageAnnotation {
  if (original.kind === "rect") {
    const left = original.x;
    const top = original.y;
    const right = original.x + original.width;
    const bottom = original.y + original.height;
    const nextRect =
      handle === "nw"
        ? normalizeAnnotationRect(point, { x: right, y: bottom })
        : handle === "ne"
          ? normalizeAnnotationRect({ x: left, y: point.y }, { x: point.x, y: bottom })
          : handle === "sw"
            ? normalizeAnnotationRect({ x: point.x, y: top }, { x: right, y: point.y })
            : normalizeAnnotationRect({ x: left, y: top }, point);
    return { ...original, ...nextRect };
  }
  if (original.kind === "arrow") {
    if (handle === "start") {
      return { ...original, x: clampUnit(point.x), y: clampUnit(point.y) };
    }
    if (handle === "end") {
      return { ...original, x2: clampUnit(point.x), y2: clampUnit(point.y) };
    }
  }
  return original;
}

export interface CanvasImageAnnotatorDialogProps {
  readonly environmentId: EnvironmentId;
  readonly node: CanvasNode;
  readonly initialAnnotationId?: string | null;
  readonly saving: boolean;
  readonly onClose: () => void;
  readonly onSave: (annotations: ReadonlyArray<CanvasImageAnnotation>) => Promise<boolean>;
  readonly onBranchAnnotationToNode?: (
    annotation: CanvasImageAnnotation,
    index: number,
  ) => Promise<boolean>;
}

export function CanvasImageAnnotatorDialog({
  environmentId,
  node,
  initialAnnotationId = null,
  saving,
  onClose,
  onSave,
  onBranchAnnotationToNode,
}: CanvasImageAnnotatorDialogProps) {
  const gt = useGT();
  const resolve = useMessages();
  const image = node.image;
  const resource = image
    ? ({ _tag: "attachment", attachmentId: image.attachmentId } as const)
    : null;
  const assetState = useAssetUrlState(environmentId, resource);
  const refreshAssetUrl = useAssetUrlRefresh(environmentId, resource);
  const imageSrc = assetState._tag === "Success" ? assetState.url : null;
  const [failedAttachmentId, setFailedAttachmentId] = useState<string | null>(null);
  const imageLoadError = image !== null && failedAttachmentId === image.attachmentId;

  const [annotations, setAnnotations] = useState<CanvasImageAnnotation[]>(() => [
    ...(image?.annotations ?? []),
  ]);
  const [undoStack, setUndoStack] = useState<CanvasImageAnnotation[][]>([]);
  const [redoStack, setRedoStack] = useState<CanvasImageAnnotation[][]>([]);
  const [tool, setTool] = useState<AnnotatorTool>(() => (initialAnnotationId ? "select" : "pin"));
  const [color, setColor] = useState<CanvasAnnotationColor>("rose");
  const [selectedId, setSelectedId] = useState<string | null>(initialAnnotationId);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CanvasImageAnnotation | null>(null);
  const [zoom, setZoom] = useState(1);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [branchingId, setBranchingId] = useState<string | null>(null);

  const imageFrameRef = useRef<HTMLDivElement | null>(null);
  const interactionRef = useRef<DragInteraction | null>(null);
  const [floatingId, setFloatingId] = useState<string | null>(null);
  const floating = annotations.find((item) => item.id === floatingId);
  const point = floating?.kind === "freehand" ? floating.points.at(-1) : floating;
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(
    null,
  );
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);

  const textUndoOriginRef = useRef<{
    readonly id: string;
    readonly snapshot: CanvasImageAnnotation[];
    pushed: boolean;
  } | null>(null);

  const isDirty = !areCanvasAnnotationsEqual(annotations, image?.annotations ?? []);

  const requestClose = () => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const pushHistory = (prev: CanvasImageAnnotation[]) => {
    setUndoStack((stack) => [...stack.slice(-39), prev]);
    setRedoStack([]);
  };

  const commitChange = (next: CanvasImageAnnotation[], snapshotBefore = annotations) => {
    pushHistory(snapshotBefore);
    setAnnotations(next);
  };

  const beginNote = (id: string) => {
    setSelectedId(id);
    textUndoOriginRef.current = { id, snapshot: annotations, pushed: false };
  };
  const updateNoteText = (id: string, text: string) => {
    const origin = textUndoOriginRef.current;
    if (origin && origin.id === id && !origin.pushed) {
      origin.pushed = true;
      pushHistory(origin.snapshot);
    }
    setAnnotations((current) => current.map((item) => (item.id === id ? { ...item, text } : item)));
  };
  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1]!;
    setUndoStack((stack) => stack.slice(0, -1));
    setRedoStack((stack) => [...stack, annotations]);
    setAnnotations(previous);
    if (selectedId && !previous.some((item) => item.id === selectedId)) {
      setSelectedId(null);
    }
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1]!;
    setRedoStack((stack) => stack.slice(0, -1));
    setUndoStack((stack) => [...stack, annotations]);
    setAnnotations(next);
  };

  const handleDeleteAnnotation = (id: string) => {
    commitChange(annotations.filter((item) => item.id !== id));
    if (selectedId === id) {
      setSelectedId(null);
    }
  };

  const handleSave = async () => {
    const ok = await onSave(annotations);
    if (ok) {
      setConfirmDiscard(false);
      onClose();
    }
  };

  const onWindowKeyDown = useStableCallback((event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) {
        void handleSave();
      }
      return;
    }

    if (isEditableFocused(event.target)) return;
    if (event.code === "Space" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (!event.repeat) setSpace(true);
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
      event.preventDefault();
      event.stopPropagation();
      handleRedo();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const key = event.key.toLowerCase();
    if (key === "v") setTool("select");
    else if (key === "p" || key === "1") setTool("pin");
    else if (key === "r" || key === "2") setTool("rect");
    else if (key === "a" || key === "3") setTool("arrow");
    else if (key === "d" || key === "4") setTool("freehand");
    else if (key === "t" || key === "5") setTool("text");
    else if ((event.key === "Backspace" || event.key === "Delete") && selectedId) {
      event.preventDefault();
      event.stopPropagation();
      handleDeleteAnnotation(selectedId);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds annotator window keydown listener once per dialog mount
  useEffect(() => {
    window.addEventListener("keydown", onWindowKeyDown, true);
    const releaseSpace = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpace(false);
    };
    const reset = () => {
      setSpace(false);
      setPanning(false);
      panRef.current = null;
    };
    const viewport = viewportRef.current;
    // React delegates wheel events passively, so cancel browser zoom on the viewport itself.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
      setZoom((current) => Math.max(0.5, Math.min(3.5, current * Math.exp(-delta * 0.003))));
    };
    viewport?.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keyup", releaseSpace, true);
    window.addEventListener("blur", reset);
    return () => {
      viewport?.removeEventListener("wheel", wheel);
      window.removeEventListener("keyup", releaseSpace, true);
      window.removeEventListener("blur", reset);
      window.removeEventListener("keydown", onWindowKeyDown, true);
    };
  }, [onWindowKeyDown]);

  if (!image) return null;

  const clientToUnit = (clientX: number, clientY: number): CanvasAnnotationPoint | null => {
    const rect = imageFrameRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clampUnit((clientX - rect.left) / rect.width),
      y: clampUnit((clientY - rect.top) / rect.height),
    };
  };

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const pt = clientToUnit(event.clientX, event.clientY);
    if (!pt) return;

    if (tool === "select") {
      setSelectedId(null);
      return;
    }

    if (tool === "pin" || tool === "text") {
      const id = nextAnnotationId(annotations);
      const created: CanvasImageAnnotation =
        tool === "pin"
          ? { id, kind: "pin", x: pt.x, y: pt.y, color, text: "" }
          : { id, kind: "text", x: pt.x, y: pt.y, color, text: "" };
      commitChange([...annotations, created]);
      setSelectedId(id);
      setFloatingId(id);
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "rect") {
      interactionRef.current = { mode: "draw-rect", start: pt };
      setDraft({
        id: "draft",
        kind: "rect",
        ...normalizeAnnotationRect(pt, pt),
        color,
        text: "",
      });
    } else if (tool === "arrow") {
      interactionRef.current = { mode: "draw-arrow", start: pt };
      setDraft({
        id: "draft",
        kind: "arrow",
        x: pt.x,
        y: pt.y,
        x2: pt.x,
        y2: pt.y,
        color,
        text: "",
      });
    } else if (tool === "freehand") {
      interactionRef.current = { mode: "draw-freehand", points: [pt] };
      setDraft({
        id: "draft",
        kind: "freehand",
        points: [pt, pt],
        color,
        text: "",
      });
    }
  };

  const handleAnnotationPointerDown = (
    event: PointerEvent<SVGGElement>,
    annotation: CanvasImageAnnotation,
  ) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelectedId(annotation.id);
    if (tool !== "select") {
      setTool("select");
    }
    const pt = clientToUnit(event.clientX, event.clientY);
    if (!pt) return;
    imageFrameRef.current?.setPointerCapture(event.pointerId);
    interactionRef.current = {
      mode: "move",
      id: annotation.id,
      start: pt,
      original: annotation,
      snapshotBefore: annotations,
      moved: false,
    };
  };

  const handleHandlePointerDown = (
    event: PointerEvent<SVGCircleElement>,
    annotation: CanvasImageAnnotation,
    handle: AnnotationHandleKind,
  ) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelectedId(annotation.id);
    imageFrameRef.current?.setPointerCapture(event.pointerId);
    interactionRef.current = {
      mode: "resize",
      id: annotation.id,
      handle,
      original: annotation,
      snapshotBefore: annotations,
      moved: false,
    };
  };

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = interactionRef.current;
    if (!active) return;
    const pt = clientToUnit(event.clientX, event.clientY);
    if (!pt) return;

    if (active.mode === "draw-rect") {
      setDraft({
        id: "draft",
        kind: "rect",
        ...normalizeAnnotationRect(active.start, pt),
        color,
        text: "",
      });
    } else if (active.mode === "draw-arrow") {
      setDraft({
        id: "draft",
        kind: "arrow",
        x: active.start.x,
        y: active.start.y,
        x2: pt.x,
        y2: pt.y,
        color,
        text: "",
      });
    } else if (active.mode === "draw-freehand") {
      const prev = active.points[active.points.length - 1]!;
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      if (dx * dx + dy * dy >= 0.00002) {
        active.points.push(pt);
        setDraft({
          id: "draft",
          kind: "freehand",
          points: active.points.length >= 2 ? [...active.points] : [active.points[0]!, pt],
          color,
          text: "",
        });
      }
    } else if (active.mode === "move") {
      const dx = pt.x - active.start.x;
      const dy = pt.y - active.start.y;
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
        active.moved = true;
      }
      const moved = translateCanvasAnnotation(active.original, dx, dy);
      setAnnotations((current) => current.map((item) => (item.id === active.id ? moved : item)));
    } else if (active.mode === "resize") {
      active.moved = true;
      const resized = resizeAnnotation(active.original, active.handle, pt);
      setAnnotations((current) => current.map((item) => (item.id === active.id ? resized : item)));
    }
  };

  const handleStagePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const active = interactionRef.current;
    if (!active) return;
    interactionRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const pt = clientToUnit(event.clientX, event.clientY);
    setDraft(null);

    if (active.mode === "draw-rect" && pt) {
      const rect = normalizeAnnotationRect(active.start, pt);
      if (rect.width >= 0.012 || rect.height >= 0.012) {
        const id = nextAnnotationId(annotations);
        const created: CanvasImageAnnotation = {
          id,
          kind: "rect",
          ...rect,
          color,
          text: "",
        };
        commitChange([...annotations, created]);
        setSelectedId(id);
        setFloatingId(id);
      }
    } else if (active.mode === "draw-arrow" && pt) {
      const dist = Math.hypot(pt.x - active.start.x, pt.y - active.start.y);
      if (dist >= 0.015) {
        const id = nextAnnotationId(annotations);
        const created: CanvasImageAnnotation = {
          id,
          kind: "arrow",
          x: active.start.x,
          y: active.start.y,
          x2: pt.x,
          y2: pt.y,
          color,
          text: "",
        };
        commitChange([...annotations, created]);
        setSelectedId(id);
        setFloatingId(id);
      }
    } else if (active.mode === "draw-freehand") {
      const simplified = simplifyFreehandPoints(active.points);
      if (simplified.length >= 2) {
        const id = nextAnnotationId(annotations);
        const created: CanvasImageAnnotation = {
          id,
          kind: "freehand",
          points: simplified,
          color,
          text: "",
        };
        commitChange([...annotations, created]);
        setSelectedId(id);
        setFloatingId(id);
      }
    } else if ((active.mode === "move" || active.mode === "resize") && active.moved) {
      pushHistory(active.snapshotBefore);
    }
  };

  const handleStagePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    const active = interactionRef.current;
    if (!active) return;
    interactionRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDraft(null);
    if (active.mode === "move" || active.mode === "resize") {
      setAnnotations(active.snapshotBefore);
    }
  };

  const handleExportPng = async () => {
    if (!imageSrc || exporting) return;
    setExporting(true);
    const blob = await renderAnnotatedImageToBlob({
      imageUrl: imageSrc,
      imageWidth: image.width,
      imageHeight: image.height,
      annotations,
    }).finally(() => setExporting(false));

    if (!blob) {
      toastManager.add({
        type: "error",
        title: m(msg("Failed to export annotated image")),
      });
      return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const safeName = (node.title.trim() || "canvas-image").replace(/[^\w\u4e00-\u9fa5-]+/g, "-");
    link.download = `${safeName}-annotated.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toastManager.add({
      type: "success",
      title: m(msg("Exported annotated PNG")),
    });
  };

  const handleBranch = async (annotation: CanvasImageAnnotation, index: number) => {
    if (!onBranchAnnotationToNode || branchingId !== null) return;
    setBranchingId(annotation.id);
    await onBranchAnnotationToNode(annotation, index).finally(() => setBranchingId(null));
  };

  const toolButtons: ReadonlyArray<{
    readonly id: AnnotatorTool;
    readonly label: string;
    readonly shortcut: string;
    readonly icon: typeof MousePointer2Icon;
  }> = [
    { id: "select", label: gt("Select / Move"), shortcut: "V", icon: MousePointer2Icon },
    { id: "pin", label: gt("Pin note"), shortcut: "P", icon: MapPinIcon },
    { id: "rect", label: gt("Rectangle"), shortcut: "R", icon: SquareIcon },
    { id: "arrow", label: gt("Arrow"), shortcut: "A", icon: ArrowUpRightIcon },
    { id: "freehand", label: gt("Freehand pen"), shortcut: "D", icon: PencilIcon },
    { id: "text", label: gt("Text label"), shortcut: "T", icon: TypeIcon },
  ];

  const stageCursorClass = panning
    ? "cursor-grabbing"
    : space
      ? "cursor-grab"
      : tool === "select"
        ? "cursor-default"
        : "cursor-crosshair";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogPopup variant="media" showCloseButton={false}>
        <div
          className={cn(
            styles.annotatorSurface,
            "flex flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-2xl",
          )}
        >
          {/* Top bar */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 truncate text-sm">
                <DialogTitle>{node.title}</DialogTitle>
              </div>
              <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                {Math.round(image.width)}×{Math.round(image.height)}
              </span>
              {isDirty ? (
                <Badge variant="warning" size="sm">
                  <T>Unsaved</T>
                </Badge>
              ) : null}
            </div>

            {/* Drawing tool palette */}
            <div className="flex flex-wrap items-center gap-1">
              {toolButtons.map((entry) => {
                const Icon = entry.icon;
                const active = tool === entry.id;
                return (
                  <Tooltip key={entry.id}>
                    <TooltipTrigger
                      render={
                        <Button
                          size="compact"
                          variant={active ? "secondary" : "ghost"}
                          aria-label={entry.label}
                          aria-pressed={active}
                          onClick={() => setTool(entry.id)}
                        />
                      }
                    >
                      <Icon />
                      <span className="hidden md:inline">{entry.label}</span>
                    </TooltipTrigger>
                    <TooltipPopup side="bottom">
                      {entry.label} ({entry.shortcut})
                    </TooltipPopup>
                  </Tooltip>
                );
              })}

              <div className="mx-1 h-4 w-px bg-border" />

              {/* Color swatches */}
              <div className="flex items-center gap-1">
                {CANVAS_ANNOTATION_COLOR_OPTIONS.map((swatch) => {
                  const active = color === swatch;
                  return (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={resolve(ANNOTATION_COLOR_LABELS[swatch])}
                      aria-pressed={active}
                      onClick={() => {
                        setColor(swatch);
                        if (selectedId) {
                          commitChange(
                            annotations.map((item) =>
                              item.id === selectedId ? { ...item, color: swatch } : item,
                            ),
                          );
                        }
                      }}
                      style={{ backgroundColor: ANNOTATION_COLOR_HEX[swatch].stroke }}
                      className={cn(
                        "size-5 cursor-pointer rounded-full border border-background/80 transition-transform hover:scale-110",
                        active && "ring-2 ring-primary ring-offset-1 ring-offset-card",
                      )}
                    />
                  );
                })}
              </div>

              <div className="mx-1 h-4 w-px bg-border" />

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={undoStack.length === 0}
                      aria-label={gt("Undo")}
                      onClick={handleUndo}
                    />
                  }
                >
                  <Undo2Icon />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Undo")}</TooltipPopup>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={redoStack.length === 0}
                      aria-label={gt("Redo")}
                      onClick={handleRedo}
                    />
                  }
                >
                  <Redo2Icon />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Redo")}</TooltipPopup>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={!imageSrc || exporting}
                      aria-label={gt("Export annotated PNG")}
                      onClick={() => void handleExportPng()}
                    />
                  }
                >
                  {exporting ? <Spinner className="size-3.5" /> : <DownloadIcon />}
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Export annotated PNG")}</TooltipPopup>
              </Tooltip>

              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Close", { $context: "button, closes the dialog" })}
                disabled={saving}
                onClick={requestClose}
              >
                <XIcon />
              </Button>
            </div>
          </header>

          {/* Body: Interactive Stage + Annotation List */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
            {/* Left: Interactive image canvas */}
            <div
              className={cn(
                styles.annotatorScrollStage,
                "relative flex min-h-0 flex-1 flex-col overflow-hidden bg-muted/40",
              )}
            >
              <div
                ref={viewportRef}
                onPointerDownCapture={(event) => {
                  if (
                    isEditableFocused(event.target) ||
                    interactionRef.current ||
                    panRef.current ||
                    !(event.button === 1 || (space && event.button === 0))
                  )
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  const el = event.currentTarget;
                  el.setPointerCapture(event.pointerId);
                  panRef.current = {
                    id: event.pointerId,
                    x: event.clientX,
                    y: event.clientY,
                    left: el.scrollLeft,
                    top: el.scrollTop,
                  };
                  setPanning(true);
                }}
                onPointerMove={(event) => {
                  const pan = panRef.current;
                  if (!pan || pan.id !== event.pointerId) return;
                  event.currentTarget.scrollLeft = pan.left + pan.x - event.clientX;
                  event.currentTarget.scrollTop = pan.top + pan.y - event.clientY;
                }}
                onLostPointerCapture={(event) => {
                  if (panRef.current?.id === event.pointerId) {
                    panRef.current = null;
                    setPanning(false);
                  }
                }}
                className={cn(
                  "scrollbar-gutter-both flex min-h-0 flex-1 overflow-auto p-5",
                  panning ? "cursor-grabbing" : space ? "cursor-grab" : null,
                )}
              >
                {assetState._tag === "Failure" || imageLoadError ? (
                  <div className="m-auto flex flex-col items-center gap-2.5 text-center text-xs text-muted-foreground">
                    <ImageOffIcon aria-hidden className="size-6" />
                    <span>{gt("Failed to load image")}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setFailedAttachmentId(null);
                        void refreshAssetUrl();
                      }}
                    >
                      <RotateCwIcon />
                      <span>{gt("Retry")}</span>
                    </Button>
                  </div>
                ) : imageSrc === null ? (
                  <div className="m-auto">
                    <Spinner className="size-6" />
                  </div>
                ) : (
                  <div
                    ref={imageFrameRef}
                    style={
                      {
                        "--canvas-image-aspect": String(image.width / image.height),
                        "--canvas-zoom": String(zoom),
                      } as CSSProperties
                    }
                    onPointerDown={handleStagePointerDown}
                    onPointerMove={handleStagePointerMove}
                    onPointerUp={handleStagePointerUp}
                    onPointerCancel={handleStagePointerCancel}
                    className={cn(
                      styles.annotatorZoomFrame,
                      stageCursorClass,
                      "relative m-auto shrink-0 touch-none overflow-hidden rounded-lg border border-border bg-background shadow-sm select-none",
                    )}
                  >
                    <img
                      src={imageSrc}
                      alt={node.title}
                      draggable={false}
                      onLoad={() => setFailedAttachmentId(null)}
                      onError={() => setFailedAttachmentId(image.attachmentId)}
                      className="block h-full w-full object-fill select-none"
                    />
                    <CanvasAnnotationOverlay
                      imageWidth={image.width}
                      imageHeight={image.height}
                      annotations={annotations}
                      draftAnnotation={draft}
                      selectedId={selectedId}
                      hoveredId={hoveredId}
                      interactive
                      allowSelect={tool === "select"}
                      idPrefix={`annotator-${node.id}`}
                      onAnnotationPointerDown={handleAnnotationPointerDown}
                      onHandlePointerDown={handleHandlePointerDown}
                    />
                    {floating && point ? (
                      <div
                        key={floating.id}
                        className="absolute z-10 w-52 max-w-full rounded-md bg-background shadow-lg select-text"
                        style={{
                          left: `clamp(0px, ${point.x * 100}% + 8px, 100% - 13rem)`,
                          top: `clamp(0px, ${point.y * 100}% + 8px, 100% - 5rem)`,
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <Textarea
                          autoFocus
                          rows={2}
                          size="sm"
                          aria-label={gt("Annotation note")}
                          placeholder={gt("Add a note...")}
                          value={floating.text}
                          onFocus={() => beginNote(floating.id)}
                          onBlur={() => {
                            textUndoOriginRef.current = null;
                            setFloatingId(null);
                          }}
                          onChange={(event) => updateNoteText(floating.id, event.target.value)}
                          onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing) return;
                            if (
                              event.key === "Escape" ||
                              (event.key === "Enter" && !event.shiftKey)
                            ) {
                              event.preventDefault();
                              event.stopPropagation();
                              setFloatingId(null);
                            }
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Bottom floating zoom bar */}
              <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
                <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-card/95 px-2 py-1 shadow-xs/5">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Zoom out")}
                    onClick={() =>
                      setZoom((current) => Math.max(0.5, Math.round((current - 0.25) * 100) / 100))
                    }
                  >
                    <ZoomOutIcon />
                  </Button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="min-w-12 cursor-pointer rounded px-1.5 py-0.5 text-center font-mono text-2xs text-foreground tabular-nums hover:bg-accent"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Zoom in")}
                    onClick={() =>
                      setZoom((current) => Math.min(3.5, Math.round((current + 0.25) * 100) / 100))
                    }
                  >
                    <ZoomInIcon />
                  </Button>
                </div>
              </div>
            </div>

            {/* Right: Annotation notes panel */}
            <aside className="flex h-60 shrink-0 flex-col border-t border-border bg-background md:h-auto md:w-84 md:border-t-0 md:border-l">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
                <span className="text-xs font-medium text-foreground">
                  <T>
                    Annotations (<Var>{annotations.length}</Var>)
                  </T>
                </span>

                {annotations.length > 0 ? (
                  confirmClearAll ? (
                    <div className="flex items-center gap-1">
                      <Button
                        size="micro"
                        variant="destructive"
                        onClick={() => {
                          commitChange([]);
                          setSelectedId(null);
                          setConfirmClearAll(false);
                        }}
                      >
                        <T>Clear</T>
                      </Button>
                      <Button
                        size="micro"
                        variant="outline"
                        onClick={() => setConfirmClearAll(false)}
                      >
                        <T>Cancel</T>
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="micro"
                      variant="ghost-destructive"
                      onClick={() => setConfirmClearAll(true)}
                    >
                      <T>Clear all</T>
                    </Button>
                  )
                ) : null}
              </div>

              <div className="flex-1 overflow-y-auto p-3">
                {annotations.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                    <MapPinIcon aria-hidden className="size-5 opacity-60" />
                    <p>
                      <T>
                        Click anywhere on the image to drop a numbered pin, or switch to Box, Arrow,
                        Pen, or Text to mark regions.
                      </T>
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {annotations.map((annotation, index) => {
                      const selected = selectedId === annotation.id;
                      const colors = ANNOTATION_COLOR_HEX[annotation.color];
                      return (
                        <div
                          key={annotation.id}
                          onClick={() => setSelectedId(annotation.id)}
                          onMouseEnter={() => setHoveredId(annotation.id)}
                          onMouseLeave={() => setHoveredId(null)}
                          className={cn(
                            "flex flex-col gap-2 rounded-lg border p-2.5 transition-colors",
                            selected
                              ? "border-primary bg-primary/5"
                              : "border-border bg-card hover:border-foreground/25",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                style={{
                                  backgroundColor: colors.stroke,
                                  color: colors.textOnFill,
                                }}
                                className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-2xs font-bold tabular-nums"
                              >
                                {index + 1}
                              </span>
                              <AnnotationKindIcon
                                kind={annotation.kind}
                                className="size-3.5 text-muted-foreground"
                              />
                              <span className="text-xs font-medium text-foreground">
                                {resolve(ANNOTATION_KIND_LABELS[annotation.kind])}
                              </span>
                            </div>

                            <div className="flex items-center gap-1">
                              {onBranchAnnotationToNode ? (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost"
                                        disabled={branchingId === annotation.id}
                                        aria-label={gt("Branch annotation as canvas node")}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          void handleBranch(annotation, index);
                                        }}
                                      />
                                    }
                                  >
                                    {branchingId === annotation.id ? (
                                      <Spinner className="size-3" />
                                    ) : (
                                      <GitBranchPlusIcon />
                                    )}
                                  </TooltipTrigger>
                                  <TooltipPopup side="top">
                                    {gt("Branch annotation as canvas node")}
                                  </TooltipPopup>
                                </Tooltip>
                              ) : null}

                              <Button
                                size="icon-xs"
                                variant="ghost-destructive"
                                aria-label={gt("Delete annotation")}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  handleDeleteAnnotation(annotation.id);
                                }}
                              >
                                <Trash2Icon />
                              </Button>
                            </div>
                          </div>

                          <Textarea
                            rows={3}
                            size="sm"
                            value={annotation.text}
                            onFocus={() => beginNote(annotation.id)}
                            onBlur={() => {
                              if (textUndoOriginRef.current?.id === annotation.id) {
                                textUndoOriginRef.current = null;
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.nativeEvent.isComposing) return;
                              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                                event.preventDefault();
                                event.stopPropagation();
                                if (!saving) {
                                  void handleSave();
                                }
                                return;
                              }
                              if (event.key === "Enter") {
                                event.stopPropagation();
                              }
                            }}
                            onChange={(event) => updateNoteText(annotation.id, event.target.value)}
                            placeholder={
                              annotation.kind === "text"
                                ? gt("Type label shown on image...")
                                : gt("Add note or feedback for this mark...")
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>
          </div>

          {/* Footer */}
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-2.5">
            {confirmDiscard && isDirty ? (
              <>
                <span className="text-xs font-medium text-warning-foreground">
                  <T>You have unsaved annotations. Discard changes?</T>
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() => setConfirmDiscard(false)}
                  >
                    <T>Keep editing</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={saving}
                    onClick={() => {
                      setConfirmDiscard(false);
                      onClose();
                    }}
                  >
                    <T>Discard</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="default"
                    disabled={saving}
                    onClick={() => void handleSave()}
                  >
                    {saving ? <Spinner className="size-3.5" /> : null}
                    <span>
                      <T>Save annotations</T>
                    </span>
                  </Button>
                </div>
              </>
            ) : (
              <>
                <span className="hidden text-2xs text-muted-foreground sm:inline">
                  <T>Shortcuts: V Select · P Pin · R Box · A Arrow · D Pen · T Text · Del Remove</T>
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <Button size="sm" variant="outline" disabled={saving} onClick={requestClose}>
                    <T>Cancel</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="default"
                    disabled={saving}
                    onClick={() => void handleSave()}
                  >
                    {saving ? <Spinner className="size-3.5" /> : null}
                    <span>
                      <T>Save annotations</T>
                    </span>
                  </Button>
                </div>
              </>
            )}
          </footer>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
