import {
  machineCopy as copy,
  machineView,
  trend,
  trendFields,
  type MachineRow,
} from "@t3tools/client-runtime/machine-monitor";
import { useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export function MachineCard({ row, children }: { row: MachineRow; children?: ReactNode }) {
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [window, setWindow] = useState<30 | 1440>(30);
  const view = machineView(row, m, useFormattingLocale());
  const points = window === 30 ? row.sample?.recent : row.sample?.day;
  return (
    <article className="rounded-xl border border-border bg-card">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="grid w-full cursor-pointer grid-cols-1 items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-muted/50 focus-visible:outline-ring md:grid-cols-[minmax(10rem,1fr)_2fr_auto]"
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span
              className={cn(
                "size-2 shrink-0 rounded-full",
                view.stale ? "bg-muted-foreground" : view.warning ? "bg-warning" : "bg-success",
              )}
            />
            <strong className="truncate text-sm font-medium">{row.label}</strong>
            <ChevronDownIcon className={cn("ml-auto size-4 md:hidden", expanded && "rotate-180")} />
          </span>
          <span className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span>{view.status}</span>
            {view.via ? (
              <span>
                {m(copy.via)} {view.via}
              </span>
            ) : null}
            {view.stale && view.timestamp ? (
              <span>
                {m(copy.sample)} {view.timestamp}
              </span>
            ) : null}
          </span>
        </span>
        <span
          className={cn(
            "grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-[1fr_2fr_1fr_1fr]",
            view.stale && "text-muted-foreground",
          )}
        >
          {view.metrics.map((metric) => (
            <span key={metric.label} className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{metric.label}</span>
              <span className="text-sm font-medium">{metric.value}</span>
            </span>
          ))}
        </span>
        <ChevronDownIcon
          className={cn("hidden size-4 text-muted-foreground md:block", expanded && "rotate-180")}
        />
      </button>
      {expanded ? (
        <div className="space-y-4 border-t border-border px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{view.platform}</span>
            {view.timestamp ? (
              <span>
                {m(copy.sample)} {view.timestamp}
              </span>
            ) : null}
          </div>
          {points?.length ? (
            <div className="space-y-2">
              <div className="flex justify-end gap-1">
                {([30, 1440] as const).map((value) => (
                  <Button
                    key={value}
                    size="sm"
                    variant={window === value ? "secondary" : "ghost"}
                    aria-pressed={window === value}
                    onClick={() => setWindow(value)}
                  >
                    {m(value === 30 ? copy.recent : copy.day)}
                  </Button>
                ))}
              </div>
              {trendFields(points).map((field) => {
                const label = m(copy[field === "busyTurns" ? "turns" : field]);
                return (
                  <div key={field} className="flex items-center gap-3">
                    <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
                    <div
                      role="img"
                      aria-label={label}
                      className="flex h-7 flex-1 items-end gap-px border-b border-border"
                    >
                      {trend(points, window, field, 72).map(({ slot, ratio: n }) => (
                        <span
                          key={slot}
                          className="flex-1 rounded-t-xs bg-primary/70"
                          style={{ height: n === null ? 0 : Math.max(4, n * 100) + "%" }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
          <dl className="grid gap-x-8 gap-y-2 text-xs sm:grid-cols-2">
            {view.details.map(([key, value]) => (
              <div key={key} className="flex flex-wrap justify-between gap-2">
                <dt className="text-muted-foreground">{key}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">{children}</div>
        </div>
      ) : null}
    </article>
  );
}
