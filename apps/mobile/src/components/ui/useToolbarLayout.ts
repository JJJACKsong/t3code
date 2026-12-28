import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { usePhoneTextSize } from "../phone/phoneTheme";
import { useAndroidControlSizing } from "./useAndroidControlSizing";

/** Shared Android header geometry; class-based spacing uses the app's 14dp rem. */
export function useToolbarLayout(embedded = false) {
  const insets = useSafeAreaInsets();
  const title = useScaledTextRole("title");
  const subtitle = useScaledTextRole("label");
  const { scale } = useAndroidControlSizing();
  const { fontScale } = useWindowDimensions();
  const phoneText = usePhoneTextSize();
  if (useAndroidPhone()) {
    const text = phoneText(18).lineHeight + phoneText(13).lineHeight;
    return {
      height: Math.ceil(Math.max(48, text * fontScale)),
      paddingTop: embedded ? 16 : insets.top + 8,
      paddingBottom: 8,
    };
  }
  return {
    height: Math.ceil(
      Math.max(48, 56 * scale, (title.lineHeight + subtitle.lineHeight) * fontScale + 1),
    ),
    paddingTop: embedded ? 8 * scale : Math.max(insets.top, 12 * scale),
    paddingBottom: 7 * scale,
  };
}
