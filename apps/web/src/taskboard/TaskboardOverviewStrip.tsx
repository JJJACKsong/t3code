import type { TaskboardTask } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { GitCommitHorizontalIcon, Repeat2Icon } from "lucide-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { computeTaskboardSummary } from "./taskboard.logic";
import styles from "./taskboardTypography.module.css";

interface TaskboardOverviewStripProps {
  readonly onOpenDone: () => void;
  readonly tasks: ReadonlyArray<TaskboardTask>;
}

export function TaskboardOverviewStrip({ tasks, onOpenDone }: TaskboardOverviewStripProps) {
  const gt = useGT();
  const summary = computeTaskboardSummary(tasks);

  const segments = [
    {
      key: "done",
      count: summary.done,
      pct: summary.donePct,
      colorClass: "bg-success",
      label: gt("Done: {count} ({pct}%)", {
        count: summary.done,
        pct: Math.round(summary.donePct),
      }),
    },
    {
      key: "doing",
      count: summary.doing,
      pct: summary.doingPct,
      colorClass: "bg-primary",
      label: gt("In progress: {count} ({pct}%)", {
        count: summary.doing,
        pct: Math.round(summary.doingPct),
      }),
    },
    {
      key: "todo",
      count: summary.todo,
      pct: summary.todoPct,
      colorClass: "bg-foreground/30",
      label: gt("To do: {count} ({pct}%)", {
        count: summary.todo,
        pct: Math.round(summary.todoPct),
      }),
    },
    {
      key: "parked",
      count: summary.parked,
      pct: summary.parkedPct,
      colorClass: "bg-warning",
      label: gt("Parked: {count} ({pct}%)", {
        count: summary.parked,
        pct: Math.round(summary.parkedPct),
      }),
    },
  ] as const;

  return (
    <section
      aria-label={gt("Taskboard overview")}
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-border bg-card px-3.5 py-2.5 shadow-xs/5"
    >
      {/* Stacked distribution bar */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div
          aria-label={gt("Status distribution")}
          className="flex h-2 w-full max-w-72 min-w-32 overflow-hidden rounded-full bg-muted"
        >
          {summary.total === 0 ? (
            <div className="h-full w-full bg-muted" />
          ) : (
            segments.map((segment) =>
              segment.count > 0 ? (
                <Tooltip key={segment.key}>
                  <TooltipTrigger
                    render={
                      <div
                        aria-label={segment.label}
                        className={cn(styles.stackedBarSegment, "h-full", segment.colorClass)}
                        style={{ width: `${segment.pct}%` }}
                      />
                    }
                  />
                  <TooltipPopup side="top">{segment.label}</TooltipPopup>
                </Tooltip>
              ) : null,
            )
          )}
        </div>

        <span className="shrink-0 text-xs font-medium text-foreground tabular-nums">
          <T>
            <Var>{summary.completionRate}</Var>% done
          </T>
        </span>
      </div>

      {/* Compact legend & totals */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-muted-foreground tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full bg-primary" />
          <span className="text-foreground/85">
            <T>
              In progress <Var>{summary.doing}</Var>
            </T>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full bg-foreground/35" />
          <span>
            <T>
              To do <Var>{summary.todo}</Var>
            </T>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full bg-warning" />
          <span>
            <T>
              Parked <Var>{summary.parked}</Var>
            </T>
          </span>
        </span>
        <button
          type="button"
          onClick={onOpenDone}
          className="cursor-pointer hover:underline inline-flex items-center gap-1.5"
        >
          <span aria-hidden className="size-2 rounded-full bg-success" />
          <span>
            <T>
              Done <Var>{summary.done}</Var>
            </T>
          </span>
        </button>
        <span aria-hidden className="hidden h-3 w-px bg-border sm:inline-block" />
        <span className="inline-flex items-center gap-1">
          <Repeat2Icon aria-hidden className="size-3.5" />
          <T>
            <Var>{summary.totalRelays}</Var> relays
          </T>
        </span>
        <span className="inline-flex items-center gap-1">
          <GitCommitHorizontalIcon aria-hidden className="size-3.5" />
          <T>
            <Var>{summary.totalCommits}</Var> commits
          </T>
        </span>
      </div>
    </section>
  );
}
