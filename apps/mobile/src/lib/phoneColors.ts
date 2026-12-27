import { argbFromHex, Hct, hexFromArgb } from "@material/material-color-utilities";

import {
  flattenThemeColor,
  isDarkThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "./mobileTheme";

export interface PhoneColors {
  readonly surface: string;
  readonly card: string;
  readonly raised: string;
  readonly text: string;
  readonly textMuted: string;
  readonly primary: string;
  readonly onPrimary: string;
  /** The primary color as text on the page and its cards. */
  readonly primaryText: string;
  /** Filled areas that belong to the primary color: what waits, the chosen machine. */
  readonly accent: string;
  readonly onAccent: string;
  readonly tertiary: string;
  readonly onTertiary: string;
  readonly warning: string;
  readonly danger: string;
  /** Lines added, as the diffs color them. */
  readonly added: string;
  readonly scrim: string;
  readonly shadow: string;
}

const HEX = /^#[\da-f]{6}$/iu;
const FALLBACK_CHART_COLOR = "#6750a4";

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
    primaryText: themeColorWithContrast(on(theme["--color-primary-text"]), [surface, card, raised]),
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
    warning: themeColorWithContrast(on(theme["--color-warning-foreground"]), [
      surface,
      card,
      raised,
    ]),
    danger: themeColorWithContrast(on(theme["--color-danger-foreground"]), [surface, card, raised]),
    added: themeColorWithContrast(isDarkThemeColor(surface) ? "#34d399" : "#059669", [
      surface,
      card,
      raised,
    ]),
    scrim: "rgba(0, 0, 0, 0.45)",
    shadow: "0px 6px 18px rgba(0, 0, 0, 0.22)",
  };
}

/**
 * The theme's own variables as the phone design uses them: one page color without a frame around
 * it, cards one step off the page, controls another step, and no outlines. Resolving
 * `PhoneColors` from the result gives the same colors again.
 */
export function phoneThemeVariables(
  theme: MobileThemeVariables,
  systemPalette: boolean,
): MobileThemeVariables {
  const colors = resolvePhoneColors(theme, systemPalette);
  const { accent, card, danger, onAccent, onPrimary, primary, raised, surface, text, textMuted } =
    colors;
  const onAccentMuted = themeColorWithAlpha(onAccent, 0.82);
  return {
    ...theme,
    "--color-sheet": surface,
    "--color-sheet-solid": surface,
    "--color-thread-canvas": surface,
    "--color-status-bar": surface,
    "--color-header": surface,
    "--color-header-foreground": text,
    "--color-header-border": themeColorWithAlpha(text, 0),
    "--color-drawer": surface,
    "--color-drawer-foreground": text,
    "--color-drawer-foreground-muted": textMuted,
    "--color-drawer-border": themeColorWithAlpha(text, 0),
    "--color-card": card,
    "--color-card-alt": card,
    "--color-card-translucent": card,
    "--color-grouped-card": card,
    "--color-composer-panel": surface,
    "--color-composer-surface": card,
    "--color-composer-border": themeColorWithAlpha(text, 0),
    "--color-glass-surface": raised,
    "--color-glass-fallback": raised,
    "--color-sidebar-search": card,
    "--color-border": raised,
    // Lines between rows. A phone tells them apart by the gap.
    "--color-border-subtle": themeColorWithAlpha(raised, 0),
    "--color-separator": raised,
    "--color-subtle": themeColorWithAlpha(text, 0.07),
    "--color-subtle-strong": themeColorWithAlpha(text, 0.12),
    "--color-row-hover": raised,
    "--color-thread-hover": raised,
    "--color-thread-selected": accent,
    "--color-thread-selected-foreground": onAccent,
    "--color-thread-selected-foreground-muted": onAccentMuted,
    "--color-foreground-secondary": textMuted,
    "--color-foreground-muted": textMuted,
    "--color-foreground-tertiary": textMuted,
    "--color-placeholder": textMuted,
    "--color-icon": text,
    "--color-icon-muted": textMuted,
    "--color-icon-subtle": textMuted,
    "--color-chevron": themeColorWithAlpha(textMuted, 0.7),
    "--color-secondary": raised,
    "--color-secondary-foreground": text,
    "--color-secondary-border": raised,
    // The primary color of some themes is made to be a button, too close to the page to be read.
    "--color-link": colors.primaryText,
    "--color-danger-foreground": danger,
    "--color-warning-foreground": themeColorWithContrast(
      flattenThemeColor(theme["--color-warning-foreground"], surface),
      [surface, card, raised],
    ),
    "--color-prominent-action": primary,
    "--color-prominent-action-foreground": onPrimary,
    "--color-update": accent,
    "--color-update-foreground": onAccent,
    "--color-input": raised,
    "--color-input-border": raised,
    "--color-switch-active-track": primary,
    "--color-switch-active-thumb": onPrimary,
    "--color-switch-inactive-track": raised,
    "--color-switch-inactive-thumb": textMuted,
    "--color-user-bubble": accent,
    "--color-user-bubble-foreground": onAccent,
    "--color-user-bubble-foreground-muted": onAccentMuted,
    "--color-user-bubble-skill-foreground": onAccent,
    "--color-md-code-bg": card,
    "--color-md-blockquote-bg": card,
    "--color-md-user-code-text": onAccent,
    "--color-md-user-fence-text": onAccent,
    "--color-backdrop": colors.scrim,
  };
}

/** What Tailwind's corner classes come to on a phone, so pages follow without naming a radius. */
export const PHONE_RADII = {
  "--radius-md": 10,
  "--radius-lg": 14,
  "--radius-xl": 18,
  "--radius-2xl": 22,
  "--radius-3xl": 28,
} as const;

/** Parts of a chart, told apart by hue and lightness, all starting from the theme's own color. */
export function phoneChartColors(primary: string, dark: boolean, count: number): readonly string[] {
  const source = Hct.fromInt(argbFromHex(HEX.test(primary) ? primary : FALLBACK_CHART_COLOR));
  const tones = dark ? [80, 62] : [42, 58];
  return Array.from({ length: count }, (_, index) =>
    hexFromArgb(
      Hct.from(
        (source.hue + (index * 360) / count) % 360,
        Math.max(source.chroma, 36),
        tones[index % 2]!,
      ).toInt(),
    ),
  );
}

/** A gray as the theme's own color, as light or dark as it was. */
export function tintedGray(gray: string, primary: string): string {
  if (!HEX.test(primary)) return gray;
  const source = Hct.fromInt(argbFromHex(primary));
  return hexFromArgb(
    Hct.from(source.hue, Math.min(source.chroma, 36), Hct.fromInt(argbFromHex(gray)).tone).toInt(),
  );
}
