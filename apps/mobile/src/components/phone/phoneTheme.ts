import * as Haptics from "expo-haptics";
import { useMemo } from "react";
import { useWindowDimensions, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { resolvePhoneColors, type PhoneColors } from "../../lib/phoneColors";
import { useUniwindTheme } from "../../lib/useUniwindTheme";

export function usePhoneColors(): PhoneColors {
  const theme = useUniwindTheme();
  const { systemColorsActive } = useAppearancePreferences();
  return useMemo(() => resolvePhoneColors(theme, systemColorsActive), [theme, systemColorsActive]);
}

/** Text sizes of the design, following the text size set in the app. */
export function usePhoneTextSize() {
  const scale = useScaledTextRole("body").fontSize / 16;
  return (size: number, lineHeight = 1.35) => ({
    fontSize: size * scale,
    lineHeight: Math.round(size * scale * lineHeight),
  });
}

/** About how many times its own size a line of text is wide: CJK characters are square. */
export const textEms = (text: string) =>
  [...text].reduce((sum, char) => sum + (char >= "\u2e80" ? 1 : 0.62), 0);

/** Room a control's label needs on one line, on the safe side. */
export function useLabelWidth(label: string, size: number) {
  const { fontScale } = useWindowDimensions();
  return textEms(label) * usePhoneTextSize()(size).fontSize * fontScale;
}

/** Controls keep one line, so their text stops growing where the control would break. */
export const CONTROL_FONT_SCALE = 1.3;

export const ROW_GAP = 3;
const INNER_RADIUS = 6;
const OUTER_RADIUS = 22;

export function rowCorners(first: boolean, last: boolean): ViewStyle {
  const top = first ? OUTER_RADIUS : INNER_RADIUS;
  const bottom = last ? OUTER_RADIUS : INNER_RADIUS;
  return {
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
  };
}

const spring = (dampingRatio: number, stiffness: number) => ({
  mass: 1,
  stiffness,
  damping: 2 * dampingRatio * Math.sqrt(stiffness),
});

/** Presses, chips and anything small. */
export const FAST_SPRING = spring(0.78, 800);
/** Pages, sheets and arriving rows. */
export const SLOW_SPRING = spring(0.84, 380);
export const COLLAPSE_SPRING = spring(1, 380);
export const DISMISS_SPRING = spring(1, 900);
export const MORPH_SPRING = { mass: 1, stiffness: 190, damping: 10.5 };

/** The system's own feedback, which is silent once the user turned touch feedback off. */
export const tapHaptic = () =>
  void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Context_Click);
export const doneHaptic = () =>
  void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm);
export const errorHaptic = () =>
  void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject);
