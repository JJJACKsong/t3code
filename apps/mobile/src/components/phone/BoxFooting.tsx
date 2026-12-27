import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { COMPOSER_BOTTOM_GUTTER } from "../ComposerSurface";
import { usePhoneColors } from "./phoneTheme";

export const MESSAGE_BOX_RADIUS = 30;

/**
 * Behind a floating message box, up to where its round corners end: without it the page would be
 * read in the gap over the open keyboard.
 */
export function BoxFooting(props: { readonly bottomInset: number }) {
  const { surface } = usePhoneColors();
  const { progress } = useReanimatedKeyboardAnimation();
  const shown = useAnimatedStyle(() => ({ opacity: progress.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: props.bottomInset + COMPOSER_BOTTOM_GUTTER + MESSAGE_BOX_RADIUS,
          backgroundColor: surface,
        },
        shown,
      ]}
    />
  );
}
