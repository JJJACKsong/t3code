import { View } from "react-native";

import { COMPOSER_BOTTOM_GUTTER } from "../ComposerSurface";
import { usePhoneColors } from "./phoneTheme";

export const MESSAGE_BOX_RADIUS = 30;

/**
 * Behind a floating message box, covering the bottom gap and outside its round corners while the
 * keyboard is either collapsed or open so scrolling content never shows beneath the box.
 */
export function BoxFooting(props: { readonly bottomInset: number }) {
  const { surface } = usePhoneColors();
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: props.bottomInset + COMPOSER_BOTTOM_GUTTER + MESSAGE_BOX_RADIUS,
        backgroundColor: surface,
      }}
    />
  );
}
