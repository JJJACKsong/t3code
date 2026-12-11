import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export function TaskboardEntryButton(props: {
  readonly count: number;
  readonly onPress: () => void;
  readonly gutter?: number;
  readonly pane?: "screen" | "sidebar";
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  const countLabel = props.count > 99 ? "99+" : String(props.count);
  const accessibilityLabel =
    props.count > 0
      ? gt("Taskboard ({count})", { count: props.count })
      : gt("Taskboard", { $context: "mobile navigation entry button" });

  return (
    <View
      style={props.gutter && props.gutter > 0 ? { marginHorizontal: -props.gutter } : undefined}
      className={cn(sidebarPane ? "px-3 pb-2" : "px-4 pb-2")}
    >
      <Pressable
        testID="taskboard-entry-button"
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={props.onPress}
        className={cn(
          "flex-row items-center justify-between gap-2.5 rounded-xl border border-border-subtle px-3 py-2 active:opacity-75",
          sidebarPane ? "bg-grouped-card" : "bg-card",
        )}
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <SymbolView name="square.grid.2x2" size={16} tintColorClassName="accent-primary" />
          <Text textRole="footnote" numberOfLines={1} className="font-t3-medium text-foreground">
            {gt("Taskboard", { $context: "mobile navigation entry button" })}
          </Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          {props.count > 0 ? (
            <View className="min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5">
              <Text className="text-[11px] font-t3-semibold tabular-nums text-primary-foreground">
                {countLabel}
              </Text>
            </View>
          ) : null}
          <SymbolView name="chevron.right" size={13} tintColorClassName="accent-chevron" />
        </View>
      </Pressable>
    </View>
  );
}
