import type { ReactNode } from "react";
import { Pressable, type AccessibilityState, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { FAST_SPRING, tapHaptic } from "./phoneTheme";

/** A filled control that squeezes under the finger and springs back. */
export function PressMorph(props: {
  readonly accessibilityLabel?: string;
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
  readonly testID?: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const { grow, pressedRadius, radius } = props;
  const pressed = useSharedValue(0);
  const restGrow = grow?.[0];
  const pressedGrow = grow?.[1];
  const morph = useAnimatedStyle(() => ({
    borderRadius: Math.max(0, interpolate(pressed.get(), [0, 1], [radius, pressedRadius])),
    ...(restGrow === undefined || pressedGrow === undefined
      ? {}
      : { flexGrow: Math.max(0.1, interpolate(pressed.get(), [0, 1], [restGrow, pressedGrow])) }),
  }));
  return (
    <Animated.View
      style={[
        { backgroundColor: props.backgroundColor, overflow: "hidden" },
        grow ? { flexBasis: 0, minWidth: 0 } : null,
        props.disabled ? { opacity: 0.5 } : null,
        props.style,
        morph,
      ]}
    >
      <Pressable
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityRole={props.accessibilityRole ?? "button"}
        accessibilityState={{ disabled: props.disabled === true, ...props.accessibilityState }}
        disabled={props.disabled}
        onPressIn={() => pressed.set(withSpring(1, FAST_SPRING))}
        onPressOut={() => pressed.set(withSpring(0, FAST_SPRING))}
        onPress={() => {
          tapHaptic();
          props.onPress();
        }}
        style={[
          { flexGrow: 1, flexShrink: 1, alignItems: "center", justifyContent: "center" },
          props.contentStyle,
        ]}
      >
        {props.children}
      </Pressable>
    </Animated.View>
  );
}
