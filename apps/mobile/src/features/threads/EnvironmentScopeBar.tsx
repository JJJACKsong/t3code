import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, type ComponentRef } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import type { HomeListFilterMenuEnvironment } from "../home/home-list-filter-menu";

interface ChipLayout {
  readonly x: number;
  readonly width: number;
}

const ALL_ENVIRONMENTS_LAYOUT_KEY = "__all__";

export type EnvironmentScopeBarItem = Pick<
  HomeListFilterMenuEnvironment,
  "environmentId" | "label"
> &
  Partial<Pick<HomeListFilterMenuEnvironment, "icon">> &
  Partial<Pick<WorkspaceEnvironment, "connectionState">>;

function connectionStatusDotClassName(
  connectionState: WorkspaceEnvironment["connectionState"] | undefined,
): string | null {
  if (connectionState === undefined || connectionState === "connected") return null;
  if (connectionState === "connecting" || connectionState === "reconnecting") {
    return "bg-warning-foreground";
  }
  return "bg-danger-foreground";
}

export function EnvironmentScopeBar(props: {
  readonly environments: ReadonlyArray<EnvironmentScopeBarItem>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  /** List padding the scroller bleeds through so pills align with row content. */
  readonly gutter?: number;
  /** Where the first pill starts, to line up with the rows below. */
  readonly inset?: number;
  readonly pane?: "screen" | "sidebar";
}) {
  const gt = useGT();
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const containerWidthRef = useRef(0);
  const chipLayoutsRef = useRef<Record<string, ChipLayout>>({});

  const scrollKeyIntoView = useEffectEvent((layoutKey: string, animated: boolean) => {
    const layout = chipLayoutsRef.current[layoutKey];
    const containerWidth = containerWidthRef.current;
    if (!layout || containerWidth <= 0) return;
    const targetX = Math.max(0, layout.x + layout.width / 2 - containerWidth / 2);
    scrollViewRef.current?.scrollTo({ x: targetX, animated });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native horizontal ScrollView to center the selected environment pill
  useEffect(() => {
    if (props.environments.length < 2) return;
    const activeKey = props.selectedEnvironmentId ?? ALL_ENVIRONMENTS_LAYOUT_KEY;
    scrollKeyIntoView(activeKey, true);
  }, [props.environments.length, props.selectedEnvironmentId]);

  if (props.environments.length < 2) {
    return null;
  }

  const gutter = props.gutter ?? 0;
  const sidebarPane = props.pane === "sidebar";
  const selectedTextClassName = sidebarPane ? "text-primary-foreground" : "text-primary-text";
  const selectedTintClassName = sidebarPane ? "accent-primary-foreground" : "accent-primary-text";
  const allSelected = props.selectedEnvironmentId === null;

  const renderPill = (input: {
    readonly key: string;
    readonly layoutKey: string;
    readonly label: string;
    readonly accessibilityLabel: string;
    readonly selected: boolean;
    readonly icon?: EnvironmentScopeBarItem["icon"];
    readonly connectionState?: EnvironmentScopeBarItem["connectionState"];
    readonly onPress: () => void;
  }) => {
    const statusDotClass = connectionStatusDotClassName(input.connectionState);
    return (
      <Pressable
        key={input.key}
        accessibilityRole="button"
        accessibilityLabel={input.accessibilityLabel}
        accessibilityState={{ selected: input.selected }}
        hitSlop={{ top: 6, bottom: 4, left: 4, right: 4 }}
        onLayout={(event) => {
          chipLayoutsRef.current[input.layoutKey] = event.nativeEvent.layout;
          if (input.selected) {
            scrollKeyIntoView(input.layoutKey, false);
          }
        }}
        onPress={input.onPress}
        className={cn(
          "flex-row items-center gap-1.5 rounded-full border active:opacity-75",
          sidebarPane ? "px-3.5 py-1.5" : "px-3 py-1",
          input.selected
            ? sidebarPane
              ? "border-primary bg-primary"
              : "border-primary/30 bg-primary/10"
            : sidebarPane
              ? "border-border-subtle bg-grouped-card"
              : "border-border-subtle bg-card",
        )}
      >
        {input.icon ? (
          <SymbolView
            name={input.icon}
            size={13}
            type="monochrome"
            tintColorClassName={
              input.selected ? selectedTintClassName : "accent-foreground-secondary"
            }
          />
        ) : null}
        <AppText
          textRole="footnote"
          numberOfLines={1}
          className={cn(
            "max-w-[180px] font-t3-medium",
            input.selected ? selectedTextClassName : "text-foreground-secondary",
          )}
        >
          {input.label}
        </AppText>
        {statusDotClass ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no"
            className={cn("h-1.5 w-1.5 rounded-full", statusDotClass)}
          />
        ) : null}
      </Pressable>
    );
  };

  return (
    <View
      testID="environment-scope-bar"
      className={sidebarPane ? "mb-1 border-b border-border-subtle pb-2 pt-1" : undefined}
      style={gutter > 0 ? { marginHorizontal: -gutter } : undefined}
    >
      <ScrollView
        ref={scrollViewRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(event) => {
          containerWidthRef.current = event.nativeEvent.layout.width;
          scrollKeyIntoView(props.selectedEnvironmentId ?? ALL_ENVIRONMENTS_LAYOUT_KEY, false);
        }}
        contentContainerStyle={{
          gap: 8,
          paddingHorizontal: props.inset ?? (sidebarPane ? 12 : 16),
          alignItems: "center",
        }}
      >
        {renderPill({
          key: ALL_ENVIRONMENTS_LAYOUT_KEY,
          layoutKey: ALL_ENVIRONMENTS_LAYOUT_KEY,
          label: gt({ context: "all environments scope chip" })`All`,
          accessibilityLabel: gt`All environments`,
          selected: allSelected,
          onPress: () => props.onEnvironmentChange(null),
        })}
        {props.environments.map((environment) => {
          const selected = props.selectedEnvironmentId === environment.environmentId;
          return renderPill({
            key: environment.environmentId,
            layoutKey: environment.environmentId,
            label: environment.label,
            accessibilityLabel: environment.label,
            selected,
            icon: environment.icon,
            connectionState: environment.connectionState,
            onPress: () => props.onEnvironmentChange(environment.environmentId),
          });
        })}
      </ScrollView>
    </View>
  );
}
