import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { useResolveClassNames } from "uniwind";
import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { SelectedCheck } from "../phone/SelectedCheck";
import { SymbolView } from "./AppSymbol";
import { ListRowLayout } from "./ListRowLayout";
import type { ListRowContentProps } from "./ListRowLayout.types";
import { RadioIndicator } from "./RadioIndicator";
import { RowPressable } from "./RowPressable";

export function ListRow(
  props: ListRowContentProps & {
    readonly onPress: () => void;
    readonly tone?: "default" | "danger";
    /** Marks the row as the chosen option while it still navigates. */
    readonly selected?: boolean;
    /** Before the chevron. */
    readonly accessory?: ReactNode;
  },
) {
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const phone = useAndroidPhone();
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={[props.label, props.problem, props.description, props.detail]
        .filter(Boolean)
        .join(", ")}
      accessibilityState={{
        disabled: Boolean(props.disabled),
        ...(props.selected === undefined ? {} : { checked: props.selected }),
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className="bg-grouped-card"
    >
      <ListRowLayout
        {...props}
        selected={phone && props.selected === true}
        accessory={
          <View className="flex-row items-center gap-3">
            {props.accessory}
            {props.selected === undefined || (phone && !props.selected) ? null : phone ? (
              <SelectedCheck />
            ) : (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                className="size-6 items-center justify-center"
              >
                {Platform.OS === "android" ? (
                  <RadioIndicator selected={props.selected} />
                ) : props.selected ? (
                  <SymbolView
                    name="checkmark"
                    size={18}
                    tintColorClassName="accent-primary-text"
                    type="monochrome"
                    weight="semibold"
                  />
                ) : null}
              </View>
            )}
            <SymbolView
              name="chevron.right"
              size={16}
              tintColorClassName={
                phone && props.selected ? "accent-update-foreground" : "accent-chevron"
              }
              type="monochrome"
              weight="semibold"
            />
          </View>
        }
      />
    </RowPressable>
  );
}
