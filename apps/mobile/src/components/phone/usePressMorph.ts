import { interpolate, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";
import { FAST_SPRING } from "./phoneTheme";

/** Corners that tighten or round under the finger and spring back. */
export function usePressMorph(radius: number, pressedRadius: number) {
  const reduceMotion = useReduceMotionEnabled();
  const pressed = useSharedValue(0);
  const style = useAnimatedStyle(() => ({
    borderRadius: Math.max(0, interpolate(pressed.get(), [0, 1], [radius, pressedRadius])),
  }));
  return {
    pressed,
    style,
    onPressIn: () => pressed.set(reduceMotion ? 1 : withSpring(1, FAST_SPRING)),
    onPressOut: () => pressed.set(reduceMotion ? 0 : withSpring(0, FAST_SPRING)),
  };
}
