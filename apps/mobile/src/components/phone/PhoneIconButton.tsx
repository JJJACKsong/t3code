import type { ReactNode } from "react";
import { Pressable } from "react-native";
import Animated from "react-native-reanimated";

import { SymbolView } from "../ui/AppSymbol";
import type { IconButtonProps } from "../ui/IconButton.types";
import { tapHaptic, usePhoneColors } from "./phoneTheme";
import { usePressMorph } from "./usePressMorph";

const SIZE = 42;
const TOUCH_SIZE = 48;

/** Drawn at 42, touched at 48: the button reaches past its own edges into the gaps around it. */
export function PhoneIconButton(
  props: Omit<IconButtonProps, "icon"> & {
    readonly icon?: IconButtonProps["icon"];
    readonly children?: ReactNode;
  },
) {
  const colors = usePhoneColors();
  const press = usePressMorph(15, 21);
  const variant = props.variant ?? "standard";
  const fill = props.selected
    ? colors.accent
    : variant === "primary"
      ? colors.primary
      : variant === "standard"
        ? "transparent"
        : colors.raised;
  const tint = props.selected
    ? colors.onAccent
    : variant === "primary"
      ? colors.onPrimary
      : variant === "danger"
        ? colors.danger
        : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{
        disabled: Boolean(props.disabled),
        ...(props.selected === undefined ? {} : { selected: props.selected }),
      }}
      disabled={props.disabled}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        tapHaptic();
        props.onPress?.();
      }}
      style={{
        width: TOUCH_SIZE,
        height: TOUCH_SIZE,
        margin: (SIZE - TOUCH_SIZE) / 2,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Animated.View
        style={[
          {
            width: SIZE,
            height: SIZE,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: fill,
          },
          press.style,
        ]}
      >
        {props.children ??
          (props.icon ? (
            <SymbolView
              name={props.icon}
              size={20 * (props.iconScale ?? 1)}
              type="monochrome"
              {...(props.tintColorClassName && variant === "standard" && !props.selected
                ? { tintColorClassName: props.tintColorClassName }
                : { tintColor: tint })}
            />
          ) : null)}
      </Animated.View>
    </Pressable>
  );
}
