import type { DesktopBridge } from "@t3tools/contracts/ipc";

import { isMacPlatform, isWindowsPlatform } from "./utils";

/**
 * Marks the root for the desktop app's native look. `platform-look.css` is the only reader:
 * components take its variables and never ask which platform they run on. Linux has no look of
 * its own, so it keeps the web's.
 */
export function resolveDesktopLook(
  platform: string,
  bridge: Pick<DesktopBridge, "hasWindowMaterial"> | undefined,
): { readonly platform: "mac" | "windows"; readonly hasMaterial: boolean } | null {
  const look = isMacPlatform(platform) ? "mac" : isWindowsPlatform(platform) ? "windows" : null;
  if (look === null) return null;
  // An older desktop shell has no such member and keeps its window opaque.
  return { platform: look, hasMaterial: bridge?.hasWindowMaterial?.() === true };
}

export function markDocumentDesktopLook(): void {
  const root = document.documentElement;
  root.classList.add("electron");
  const look = resolveDesktopLook(navigator.platform, window.desktopBridge);
  if (look === null) return;
  root.dataset.desktopPlatform = look.platform;
  root.toggleAttribute("data-window-material", look.hasMaterial);
}

/** Ref for the app shell: only while it is mounted may the page show what is behind the window. */
export function markAppShellMounted(): () => void {
  const root = document.documentElement;
  root.toggleAttribute("data-app-shell", true);
  return () => root.removeAttribute("data-app-shell");
}
