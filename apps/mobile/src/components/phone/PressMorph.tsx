import type { ReactNode } from "react";
import {
  Pressable,
  type AccessibilityState,
  type Insets,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";

import { tapHaptic } from "./phoneTheme";
import { usePressMorph } from "./usePressMorph";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * A filled control that squeezes under the finger and springs back.
 *
 * One view draws it and takes the touch. A touch view growing inside a drawn one takes all the
 * height a page or a list header has to offer.
 */
export function PressMorph(props: {
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly accessibilityRole?: "button" | "checkbox";
  readonly accessibilityState?: AccessibilityState;
  readonly backgroundColor: string;
  readonly radius: number;
  readonly pressedRadius: number;
  /** Share of the row at rest and while pressed. */
  readonly grow?: readonly [number, number];
  readonly disabled?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly contentStyle?: StyleProp<ViewStyle>;
  /** How far the touch reaches past the drawn edges, for a control drawn smaller than 48. */
  readonly hitSlop?: Insets;
  readonly testID?: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const { grow } = props;
  const press = usePressMorph(props.radius, props.pressedRadius);
  const { pressed } = press;
  const restGrow = grow?.[0];
  const pressedGrow = grow?.[1];
  const share = useAnimatedStyle(() =>
    restGrow === undefined || pressedGrow === undefined
      ? {}
      : { flexGrow: Math.max(0.1, interpolate(pressed.get(), [0, 1], [restGrow, pressedGrow])) },
  );
  return (
    <AnimatedPressable
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityRole={props.accessibilityRole ?? "button"}
      accessibilityState={{ disabled: props.disabled === true, ...props.accessibilityState }}
      disabled={props.disabled}
      hitSlop={props.hitSlop}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        tapHaptic();
        props.onPress();
      }}
      style={[
        {
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: props.backgroundColor,
          // Clipping the content would clip the touch as well.
          overflow: props.hitSlop ? "visible" : "hidden",
        },
        grow ? { flexBasis: 0, minWidth: 0 } : null,
        props.disabled ? { opacity: 0.5 } : null,
        props.contentStyle,
        props.style,
        press.style,
        share,
      ]}
    >
      {props.children}
    </AnimatedPressable>
  );
}
