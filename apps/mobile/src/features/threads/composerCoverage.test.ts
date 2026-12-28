import { describe, expect, it } from "vite-plus/test";

import { composerCoverage } from "./composerCoverage";

describe("composerCoverage", () => {
  it("takes the whole box when its first layout comes before the editor row says its height", () => {
    expect(composerCoverage({ laidOut: 140, overlay: 140, row: 48, rowHeight: null })).toBe(140);
  });

  it("takes the height of the layout event while the UI thread cannot measure the box", () => {
    expect(composerCoverage({ laidOut: 140, overlay: null, row: null, rowHeight: null })).toBe(140);
  });

  it("leads the layout by what the editor row still has to grow", () => {
    expect(composerCoverage({ laidOut: null, overlay: 150, row: 58, rowHeight: 104 })).toBe(196);
  });
});
