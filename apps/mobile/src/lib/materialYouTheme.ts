import type { MobileThemeAppearance, MobileThemeVariables } from "./mobileTheme";
import type { MaterialYouPalette } from "./materialYouPalette.types";

export function materialYouPaletteToMobileThemeVariables(
  _palette: MaterialYouPalette,
  _appearance: MobileThemeAppearance,
  base: MobileThemeVariables,
): MobileThemeVariables {
  return base;
}
