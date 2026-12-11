import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import type { TaskboardSummaryMetrics } from "./taskboard-mobile";

export function TaskboardOverviewStrip({ summary }: { readonly summary: TaskboardSummaryMetrics }) {
  const gt = useGT();
  const segments = [
    {
      key: "done",
      count: summary.done,
      pct: summary.donePct,
      colorClass: "bg-adaptive-emerald-600-400",
    },
    { key: "doing", count: summary.doing, pct: summary.doingPct, colorClass: "bg-primary" },
    {
      key: "todo",
      count: summary.todo,
      pct: summary.todoPct,
      colorClass: "bg-foreground-tertiary",
    },
    {
      key: "parked",
      count: summary.parked,
      pct: summary.parkedPct,
      colorClass: "bg-warning-foreground",
    },
  ] as const;

  return (
    <View testID="taskboard-overview-strip" className="flex-row flex-wrap items-center gap-3">
      <View className="min-w-32 flex-1 flex-row items-center gap-2.5">
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={[
            gt("In progress {count}", { count: summary.doing }),
            gt("To do {count}", { count: summary.todo }),
            gt("Parked {count}", { count: summary.parked }),
          ].join(", ")}
          className="h-2 flex-1 flex-row overflow-hidden rounded-full bg-subtle-strong"
        >
          {summary.total > 0
            ? segments.map((segment) =>
                segment.count > 0 ? (
                  <View
                    key={segment.key}
                    className={`h-full ${segment.colorClass}`}
                    style={{ width: `${segment.pct}%` }}
                  />
                ) : null,
              )
            : null}
        </View>
        <Text className="shrink-0 text-xs font-t3-medium tabular-nums text-foreground">
          {gt("{rate}% done", { rate: summary.completionRate })}
        </Text>
      </View>

      <Text className="text-[11px] tabular-nums text-foreground-muted">
        {gt("{relays} relays · {commits} commits", {
          relays: summary.totalRelays,
          commits: summary.totalCommits,
        })}
      </Text>
    </View>
  );
}
