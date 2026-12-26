import { argbFromHex, Hct, hexFromArgb } from "@material/material-color-utilities";
import * as Haptics from "expo-haptics";
import { useMemo } from "react";

import {
  flattenThemeColor,
  isDarkThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../../lib/mobileTheme";
import { useUniwindTheme } from "../../../lib/useUniwindTheme";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../settings/appearance/useScaledTextRole";

export interface PhoneColors {
  readonly surface: string;
  readonly card: string;
  readonly raised: string;
  readonly text: string;
  readonly textMuted: string;
  readonly primary: string;
  readonly onPrimary: string;
  /** Filled areas that belong to the primary color: what waits, the chosen machine. */
  readonly accent: string;
  readonly onAccent: string;
  readonly tertiary: string;
  readonly onTertiary: string;
  readonly danger: string;
  readonly scrim: string;
  readonly shadow: string;
}

const HEX = /^#[\da-f]{6}$/iu;

/** Themes other than the wallpaper palette name no container colors, so these come from their primary. */
function containersOf(primary: string, dark: boolean) {
  if (!HEX.test(primary)) return null;
  const source = Hct.fromInt(argbFromHex(primary));
  const pair = (hue: number, maxChroma: number) => {
    const tone = (value: number) =>
      hexFromArgb(Hct.from(hue, Math.min(source.chroma, maxChroma), value).toInt());
    return dark ? { fill: tone(30), text: tone(92) } : { fill: tone(90), text: tone(12) };
  };
  return { accent: pair(source.hue, 40), tertiary: pair(source.hue + 60, 28) };
}

export function resolvePhoneColors(
  theme: MobileThemeVariables,
  systemPalette: boolean,
): PhoneColors {
  const surface = flattenThemeColor(theme["--color-screen"], "#000000");
  const on = (color: string, below = surface) => flattenThemeColor(color, below);
  const card = on(theme["--color-grouped-card"]);
  const text = on(theme["--color-foreground"]);
  // One step past the card in every theme; some name a raised color between the page and its cards.
  const raised = on(themeColorWithAlpha(text, 0.07), card);
  const primary = on(theme["--color-primary"]);
  const containers = systemPalette ? null : containersOf(primary, isDarkThemeColor(surface));
  const accent = containers?.accent.fill ?? on(theme["--color-update"]);
  const tertiary =
    containers?.tertiary.fill ??
    on(themeColorWithAlpha(theme["--color-inline-skill-background"], 1));
  const readable = (color: string, fill: string) => themeColorWithContrast(color, fill, 4.5);
  return {
    surface,
    card,
    raised,
    text,
    textMuted: themeColorWithContrast(on(theme["--color-foreground-secondary"]), [
      surface,
      card,
      raised,
    ]),
    primary,
    onPrimary: on(theme["--color-primary-foreground"], primary),
    accent,
    onAccent: readable(
      containers?.accent.text ?? on(theme["--color-update-foreground"], accent),
      accent,
    ),
    tertiary,
    onTertiary: readable(
      containers?.tertiary.text ?? on(theme["--color-inline-skill-foreground"], tertiary),
      tertiary,
    ),
    danger: on(theme["--color-danger-foreground"]),
    scrim: "rgba(0, 0, 0, 0.45)",
    shadow: "0px 6px 18px rgba(0, 0, 0, 0.22)",
  };
}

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

/** Controls keep one line, so their text stops growing where the control would break. */
export const CONTROL_FONT_SCALE = 1.3;

const spring = (dampingRatio: number, stiffness: number) => ({
  mass: 1,
  stiffness,
  damping: 2 * dampingRatio * Math.sqrt(stiffness),
});

/** Presses, chips and anything small. */
export const FAST_SPRING = spring(0.5, 700);
/** Pages, sheets and arriving rows. */
export const SLOW_SPRING = spring(0.66, 300);
export const COLLAPSE_SPRING = spring(1, 320);
export const DISMISS_SPRING = spring(1, 900);
export const MORPH_SPRING = { mass: 1, stiffness: 190, damping: 10.5 };

export function tapHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}
