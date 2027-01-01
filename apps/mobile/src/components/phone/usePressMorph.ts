import { interpolate, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";
import { FAST_SPRING } from "./phoneTheme";

export function usePressProgress(reduceMotion: boolean) {
  const pressed = useSharedValue(0);
  return {
    pressed,
    onPressIn: () => pressed.set(reduceMotion ? 1 : withSpring(1, FAST_SPRING)),
    onPressOut: () => pressed.set(reduceMotion ? 0 : withSpring(0, FAST_SPRING)),
  };
}

export function usePressMorph(radius: number, pressedRadius: number) {
  const press = usePressProgress(useReduceMotionEnabled());
  const { pressed } = press;
  const style = useAnimatedStyle(() => ({
    borderRadius: Math.max(0, interpolate(pressed.get(), [0, 1], [radius, pressedRadius])),
  }));
  return { ...press, style };
}
