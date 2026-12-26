import type * as Electron from "electron";

/** Tells the main window's preload that the OS can draw a system material behind the page. */
export const WINDOW_MATERIAL_ARGUMENT = "--t3code-window-material";

export type WindowMaterial = "vibrancy" | "mica";

// Electron accepts backgroundMaterial on older builds too, but leaves a see-through window there.
const FIRST_WINDOWS_BUILD_WITH_MICA = 22_621;
const TRANSPARENT = "#00000000";

export function getOpaqueWindowBackgroundColor(shouldUseDarkColors: boolean): string {
  return shouldUseDarkColors ? "#000000" : "#ffffff";
}

export function resolveSupportedWindowMaterial(
  platform: NodeJS.Platform,
  kernelRelease: string,
): WindowMaterial | null {
  if (platform === "darwin") return "vibrancy";
  if (platform !== "win32") return null;
  const build = Number(/^10\.0\.(\d+)/.exec(kernelRelease)?.[1] ?? 0);
  return build >= FIRST_WINDOWS_BUILD_WITH_MICA ? "mica" : null;
}

export function getWindowMaterialOptions(
  material: WindowMaterial | null,
  shouldUseDarkColors: boolean,
): Pick<
  Electron.BrowserWindowConstructorOptions,
  "backgroundColor" | "visualEffectState" | "backgroundMaterial"
> & { readonly vibrancy?: "sidebar" } {
  switch (material) {
    case "vibrancy":
      return {
        backgroundColor: TRANSPARENT,
        vibrancy: "sidebar",
        visualEffectState: "followWindow",
      };
    case "mica":
      return { backgroundColor: TRANSPARENT, backgroundMaterial: "mica" };
    default:
      return { backgroundColor: getOpaqueWindowBackgroundColor(shouldUseDarkColors) };
  }
}

/** Switches a live window between its system material and the opaque color. */
export function applyWindowMaterial(
  window: Electron.BrowserWindow,
  supported: WindowMaterial | null,
  active: WindowMaterial | null,
  shouldUseDarkColors: boolean,
): void {
  const options = getWindowMaterialOptions(active, shouldUseDarkColors);
  if (supported === "vibrancy") window.setVibrancy(options.vibrancy ?? null);
  // Clearing the material resets the background to white, so the color goes last.
  if (supported === "mica") window.setBackgroundMaterial(options.backgroundMaterial ?? "none");
  window.setBackgroundColor(options.backgroundColor ?? TRANSPARENT);
}
