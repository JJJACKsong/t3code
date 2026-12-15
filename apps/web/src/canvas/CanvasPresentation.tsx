import type {
  CanvasAnnotationColor,
  CanvasEdgeKind,
  CanvasNodeColor,
  CanvasNodeKind,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import {
  CheckCircle2Icon,
  FolderIcon,
  HelpCircleIcon,
  ImageIcon,
  LightbulbIcon,
  StickyNoteIcon,
} from "lucide-react";
import styles from "./canvas.module.css";

export const CANVAS_RF_NO_DRAG = "nodrag nopan";

export const NODE_KIND_LABELS: Record<CanvasNodeKind, string> = {
  idea: msg("Idea"),
  question: msg("Question"),
  decision: msg("Decision"),
  note: msg("Note", { $context: "canvas node kind" }),
  group: msg("Group"),
  image: msg("Image"),
};

export const ANNOTATION_COLOR_LABELS: Record<CanvasAnnotationColor, string> = {
  rose: msg("Red"),
  amber: msg("Amber"),
  blue: msg("Blue"),
  green: msg("Green"),
  purple: msg("Purple"),
  neutral: msg("Ink"),
};

export const ANNOTATION_COLOR_HEX: Record<
  CanvasAnnotationColor,
  { readonly stroke: string; readonly textOnFill: string }
> = {
  rose: { stroke: "#ef4444", textOnFill: "#ffffff" },
  amber: { stroke: "#f59e0b", textOnFill: "#18181b" },
  blue: { stroke: "#3b82f6", textOnFill: "#ffffff" },
  green: { stroke: "#22c55e", textOnFill: "#ffffff" },
  purple: { stroke: "#a855f7", textOnFill: "#ffffff" },
  neutral: { stroke: "#18181b", textOnFill: "#ffffff" },
};

export const NODE_COLOR_LABELS: Record<CanvasNodeColor, string> = {
  neutral: msg("Neutral"),
  blue: msg("Blue"),
  green: msg("Green"),
  amber: msg("Amber"),
  rose: msg("Rose"),
};

export const EDGE_KIND_LABELS: Record<CanvasEdgeKind, string> = {
  flow: msg("Flow"),
  branch: msg("Branch"),
  conflict: msg("Conflict"),
  ref: msg("Reference"),
};

export const NODE_TONE_CLASS: Record<CanvasNodeColor, string> = {
  neutral: styles.toneNeutral ?? "",
  blue: styles.toneBlue ?? "",
  green: styles.toneGreen ?? "",
  amber: styles.toneAmber ?? "",
  rose: styles.toneRose ?? "",
};

export const GROUP_TONE_CLASS: Record<CanvasNodeColor, string> = {
  neutral: styles.groupNeutral ?? "",
  blue: styles.groupBlue ?? "",
  green: styles.groupGreen ?? "",
  amber: styles.groupAmber ?? "",
  rose: styles.groupRose ?? "",
};

export const SWATCH_TONE_CLASS: Record<CanvasNodeColor, string> = {
  neutral: styles.swatchNeutral ?? "",
  blue: styles.swatchBlue ?? "",
  green: styles.swatchGreen ?? "",
  amber: styles.swatchAmber ?? "",
  rose: styles.swatchRose ?? "",
};

export const EDGE_PATH_CLASS: Record<CanvasEdgeKind, string> = {
  flow: styles.edgeFlow ?? "",
  branch: styles.edgeBranch ?? "",
  conflict: styles.edgeConflict ?? "",
  ref: styles.edgeRef ?? "",
};

export function CanvasNodeKindIcon({
  kind,
  className = "size-3.5 shrink-0",
}: {
  readonly kind: CanvasNodeKind;
  readonly className?: string;
}) {
  switch (kind) {
    case "idea":
      return <LightbulbIcon aria-hidden className={className} />;
    case "question":
      return <HelpCircleIcon aria-hidden className={className} />;
    case "decision":
      return <CheckCircle2Icon aria-hidden className={className} />;
    case "note":
      return <StickyNoteIcon aria-hidden className={className} />;
    case "group":
      return <FolderIcon aria-hidden className={className} />;
    case "image":
      return <ImageIcon aria-hidden className={className} />;
  }
}
