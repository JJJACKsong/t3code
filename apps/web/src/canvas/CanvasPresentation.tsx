import type { CanvasEdgeKind, CanvasNodeColor, CanvasNodeKind } from "@t3tools/contracts";
import { msg } from "gt-react";
import {
  CheckCircle2Icon,
  FolderIcon,
  HelpCircleIcon,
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
  }
}
