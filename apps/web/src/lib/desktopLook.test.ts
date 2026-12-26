import { describe, expect, it } from "vite-plus/test";

import { resolveDesktopLook } from "./desktopLook";

describe("resolveDesktopLook", () => {
  const withMaterial = { hasWindowMaterial: () => true };

  it.each([
    ["macOS", "MacIntel", withMaterial, { platform: "mac", hasMaterial: true }],
    ["Windows 11", "Win32", withMaterial, { platform: "windows", hasMaterial: true }],
    [
      "Windows 10",
      "Win32",
      { hasWindowMaterial: () => false },
      { platform: "windows", hasMaterial: false },
    ],
    [
      "a shell older than the bridge member",
      "MacIntel",
      {},
      { platform: "mac", hasMaterial: false },
    ],
    ["Linux", "Linux x86_64", withMaterial, null],
  ])("resolves %s", (_name, platform, bridge, expected) => {
    expect(resolveDesktopLook(platform, bridge)).toEqual(expected);
  });
});
