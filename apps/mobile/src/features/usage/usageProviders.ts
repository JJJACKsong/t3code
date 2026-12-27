import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { usePhoneColors } from "../../components/phone/phoneTheme";
import { phoneChartColors, tintedGray } from "../../lib/phoneColors";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { providerColors } from "./providerColors";

export const PROVIDER_ORDER: readonly UsageProviderKind[] = [
  "codex",
  "claude",
  "grok",
  "cursor",
  "opencode",
  "antigravity",
  "pi",
  "muse",
];

export function usageProviderKind(driver: string): UsageProviderKind | null {
  if (driver === "claudeAgent") return "claude";
  return PROVIDER_ORDER.find((kind) => kind === driver) ?? null;
}

export const usageProviderDriver = (kind: UsageProviderKind) =>
  kind === "claude" ? "claudeAgent" : kind;

export const PROVIDER_LABEL: Record<UsageProviderKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  grok: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("grok")] ?? "Grok",
  cursor: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")] ?? "Grok Build",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  muse: "Muse Code",
};

export function useProviderColors(): Record<UsageProviderKind, string> {
  const { themeAppearance: scheme } = useAppearancePreferences();
  const phone = useAndroidPhone();
  const { primary } = usePhoneColors();
  const own = providerColors(scheme);
  if (!phone) return own;
  const series = phoneChartColors(primary, scheme === "dark", PROVIDER_ORDER.length);
  return Object.fromEntries(
    PROVIDER_ORDER.map((provider, index) => [provider, series[index]!]),
  ) as Record<UsageProviderKind, string>;
}

export function useUsageMixColors() {
  const { themeAppearance: scheme } = useAppearancePreferences();
  const dark = scheme === "dark";
  const phone = useAndroidPhone();
  const { primary } = usePhoneColors();
  const grays = {
    input: dark ? "#939393" : "#848484",
    cacheRead: dark ? "#646464" : "#c0c0c0",
    cacheWrite: dark ? "#b5b5b5" : "#6d6d6d",
    output: dark ? "#e6e6e6" : "#3c3c43",
    other: dark ? "#7a7a7a" : "#a3a3a3",
    standard: dark ? "#646464" : "#b8b8b8",
    fast: dark ? "#a3a3a3" : "#797979",
    ultrafast: dark ? "#e6e6e6" : "#3c3c43",
  };
  if (!phone) return grays;
  const tint = (gray: string) => tintedGray(gray, primary);
  return {
    input: tint(grays.input),
    cacheRead: tint(grays.cacheRead),
    cacheWrite: tint(grays.cacheWrite),
    output: tint(grays.output),
    other: tint(grays.other),
    standard: tint(grays.standard),
    fast: tint(grays.fast),
    ultrafast: tint(grays.ultrafast),
  };
}
