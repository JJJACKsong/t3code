import { beforeEach, describe, expect, it } from "vite-plus/test";

import { acquireBrowserSurface, useBrowserSurfaceStore } from "./browserSurfaceStore";

describe("browserSurfaceStore", () => {
  beforeEach(() => {
    useBrowserSurfaceStore.setState({ activityByTabId: {}, byTabId: {} });
  });

  it("ignores updates and releases from a stale surface lease", () => {
    const tabId = "leased-browser-surface";
    const staleRect = { x: 0, y: 0, width: 500, height: 700 };
    const liveRect = { x: 10, y: 20, width: 900, height: 640 };
    const staleLease = acquireBrowserSurface(tabId);
    staleLease.present(staleRect, true);

    const liveLease = acquireBrowserSurface(tabId);
    liveLease.present(liveRect, true);
    expect(staleLease.present(staleRect, true)).toBe(false);
    staleLease.release();

    expect(useBrowserSurfaceStore.getState().byTabId[tabId]).toMatchObject({
      rect: liveRect,
      visible: true,
    });
  });

  it("removes closed tab entries via deleteTab without disturbing other tabs", () => {
    const leaseA = acquireBrowserSurface("tab-a");
    const leaseB = acquireBrowserSurface("tab-b");
    leaseA.present({ x: 0, y: 0, width: 100, height: 100 }, true);
    leaseB.present({ x: 10, y: 10, width: 200, height: 200 }, true);

    const before = useBrowserSurfaceStore.getState().byTabId;
    useBrowserSurfaceStore.getState().deleteTab("missing-tab");
    expect(useBrowserSurfaceStore.getState().byTabId).toBe(before);

    useBrowserSurfaceStore.getState().deleteTab("tab-a");
    expect(useBrowserSurfaceStore.getState().byTabId["tab-a"]).toBeUndefined();
    expect(useBrowserSurfaceStore.getState().byTabId["tab-b"]).toMatchObject({ visible: true });
  });
});
