import type { TaskboardEvent } from "@t3tools/contracts/taskboard";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  GitCommitHorizontalIcon,
  HelpCircleIcon,
  MessageSquareTextIcon,
  PauseCircleIcon,
  PlayIcon,
  PlusCircleIcon,
  RocketIcon,
  RotateCcwIcon,
} from "lucide-react";

export function eventNodeTone(
  kind: TaskboardEvent["kind"],
  signal?: TaskboardEvent["signal"],
): string {
  if (signal === "issue") {
    return "border-destructive/35 bg-destructive/10 text-destructive";
  }
  if (signal === "decision_needed") {
    return "border-warning/40 bg-warning-surface text-warning-foreground";
  }
  if (signal === "shipped") {
    return "border-success/35 bg-success/10 text-success-foreground";
  }
  switch (kind) {
    case "claim":
    case "handoff":
      return "border-primary/30 bg-primary/10 text-primary";
    case "commit":
      return "border-border bg-secondary text-foreground";
    case "park":
      return "border-warning/30 bg-warning-surface text-warning-foreground";
    case "close":
      return "border-success/30 bg-success/10 text-success-foreground";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

export function EventNodeIcon({
  kind,
  signal,
  className = "size-3",
}: {
  readonly kind: TaskboardEvent["kind"];
  readonly signal?: TaskboardEvent["signal"];
  readonly className?: string;
}) {
  if (signal === "issue") {
    return <AlertTriangleIcon className={className} />;
  }
  if (signal === "decision_needed") {
    return <HelpCircleIcon className={className} />;
  }
  if (signal === "shipped") {
    return <RocketIcon className={className} />;
  }
  switch (kind) {
    case "claim":
    case "handoff":
      return <PlayIcon className={className} />;
    case "commit":
      return <GitCommitHorizontalIcon className={className} />;
    case "park":
      return <PauseCircleIcon className={className} />;
    case "close":
      return <CheckCircle2Icon className={className} />;
    case "reopen":
      return <RotateCcwIcon className={className} />;
    case "created":
      return <PlusCircleIcon className={className} />;
    case "note":
      return <MessageSquareTextIcon className={className} />;
  }
}
