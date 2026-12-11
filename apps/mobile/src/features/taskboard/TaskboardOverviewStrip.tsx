import type { TaskboardTask } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { computeTaskboardSummary } from "./taskboard-mobile";

export function TaskboardOverviewStrip(props: {
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly onOpenDone: () => void;
}) {
  const gt = useGT();
  const summary = computeTaskboardSummary(props.tasks);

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
    <View
      testID="taskboard-overview-strip"
      className="gap-2 rounded-xl border border-border-subtle bg-card px-3.5 py-2.5"
    >
      <View className="flex-row items-center justify-between gap-2.5">
        <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
          <View className="h-2 flex-1 flex-row overflow-hidden rounded-full bg-subtle-strong">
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

        <Pressable
          testID="taskboard-done-button"
          accessibilityRole="button"
          accessibilityLabel={gt("Done ({count})", { count: summary.done })}
          onPress={props.onOpenDone}
          hitSlop={6}
          className="flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-1 active:opacity-75"
        >
          <SymbolView
            name="checkmark.circle"
            size={13}
            tintColorClassName="accent-adaptive-emerald-700-300"
          />
          <Text className="text-xs font-t3-medium tabular-nums text-foreground">
            {gt("Done ({count})", { count: summary.done })}
          </Text>
        </Pressable>
      </View>

      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        <View className="flex-row items-center gap-1">
          <View className="h-2 w-2 rounded-full bg-primary" />
          <Text className="text-[11px] tabular-nums text-foreground-secondary">
            {gt("In progress {count}", { count: summary.doing })}
          </Text>
        </View>
        <View className="flex-row items-center gap-1">
          <View className="h-2 w-2 rounded-full bg-foreground-tertiary" />
          <Text className="text-[11px] tabular-nums text-foreground-muted">
            {gt("To do {count}", { count: summary.todo })}
          </Text>
        </View>
        <View className="flex-row items-center gap-1">
          <View className="h-2 w-2 rounded-full bg-warning-foreground" />
          <Text className="text-[11px] tabular-nums text-foreground-muted">
            {gt("Parked {count}", { count: summary.parked })}
          </Text>
        </View>
        <Text className="text-[11px] tabular-nums text-foreground-muted">
          {gt("{relays} relays · {commits} commits", {
            relays: summary.totalRelays,
            commits: summary.totalCommits,
          })}
        </Text>
      </View>
    </View>
  );
}
