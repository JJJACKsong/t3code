import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { T, useGT, Var } from "gt-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { computeTaskboardSummary } from "@t3tools/client-runtime/taskboard";
import styles from "./taskboardTypography.module.css";

interface TaskboardOverviewStripProps {
  readonly tasks: ReadonlyArray<TaskboardTask>;
}

/** Progress at a glance. Counts live on the column headers and the Done button. */
export function TaskboardOverviewStrip({ tasks }: TaskboardOverviewStripProps) {
  const gt = useGT();
  const summary = computeTaskboardSummary(tasks);

  const segments = [
    {
      key: "done",
      count: summary.done,
      pct: summary.donePct,
      colorClass: "bg-success",
      label: gt`Done: ${{ count: summary.done }} (${{ pct: Math.round(summary.donePct) }}%)`,
    },
    {
      key: "doing",
      count: summary.doing,
      pct: summary.doingPct,
      colorClass: "bg-primary",
      label: gt`In progress: ${{ count: summary.doing }} (${{ pct: Math.round(summary.doingPct) }}%)`,
    },
    {
      key: "todo",
      count: summary.todo,
      pct: summary.todoPct,
      colorClass: "bg-foreground/30",
      label: gt`To do: ${{ count: summary.todo }} (${{ pct: Math.round(summary.todoPct) }}%)`,
    },
    {
      key: "parked",
      count: summary.parked,
      pct: summary.parkedPct,
      colorClass: "bg-warning",
      label: gt`Parked: ${{ count: summary.parked }} (${{ pct: Math.round(summary.parkedPct) }}%)`,
    },
  ] as const;

  return (
    <section aria-label={gt`Taskboard overview`} className="flex shrink-0 items-center gap-3 px-1">
      <div
        aria-label={gt`Status distribution`}
        className="flex h-1.5 min-w-32 flex-1 overflow-hidden rounded-full bg-muted"
      >
        {segments.map((segment) =>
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
        )}
      </div>
      <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
        <T>
          <Var>{summary.completionRate}</Var>% done
        </T>
      </span>
    </section>
  );
}
