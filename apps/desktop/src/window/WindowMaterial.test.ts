import { assert, describe, it } from "@effect/vitest";

import { getWindowMaterialOptions, resolveSupportedWindowMaterial } from "./WindowMaterial.ts";

describe("WindowMaterial", () => {
  it.each([
    ["macOS", "darwin", "25.6.0", "vibrancy"],
    ["Windows 11 23H2", "win32", "10.0.22631", "mica"],
    ["the first Windows 11 build with Mica", "win32", "10.0.22621", "mica"],
    ["the first Windows 11 release", "win32", "10.0.22000", null],
    ["Windows 10", "win32", "10.0.19045", null],
    ["Linux", "linux", "6.8.0", null],
  ] as const)("resolves the material for %s", (_name, platform, release, expected) => {
    assert.equal(resolveSupportedWindowMaterial(platform, release), expected);
  });

  it("only sees through the window when there is a material behind it", () => {
    assert.deepEqual(getWindowMaterialOptions("vibrancy", true), {
      backgroundColor: "#00000000",
      vibrancy: "sidebar",
      visualEffectState: "followWindow",
    });
    assert.deepEqual(getWindowMaterialOptions("mica", false), {
      backgroundColor: "#00000000",
      backgroundMaterial: "mica",
    });
    assert.deepEqual(getWindowMaterialOptions(null, true), { backgroundColor: "#000000" });
    assert.deepEqual(getWindowMaterialOptions(null, false), { backgroundColor: "#ffffff" });
  });
});
