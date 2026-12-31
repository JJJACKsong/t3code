import { describe, expect, it } from "vite-plus/test";

import {
  BACKGROUND_PREVIEW_IDLE_TTL_MS,
  type HostedBrowserWebviewEvictionCandidate,
  INITIAL_WEBVIEW_EVICTION_STATE,
  isPreviewWebviewExempt,
  MAX_BACKGROUND_PREVIEW_WEBVIEWS,
  reconcileHostedBrowserWebviewEviction,
  resolveHostedBrowserWebviewWrapperStyle,
} from "./hostedBrowserWebviewStyle";

const hiddenSize = { width: 1280, height: 800 };

const candidate = (
  runtimeTabId: string,
  overrides: Partial<HostedBrowserWebviewEvictionCandidate> = {},
): HostedBrowserWebviewEvictionCandidate => ({
  runtimeTabId,
  updatedAt: "2026-01-01T00:00:00.000Z",
  active: false,
  pictureInPicture: false,
  recordingActive: false,
  audible: false,
  backgroundActivity: false,
  controller: "none",
  ...overrides,
});

describe("resolveHostedBrowserWebviewWrapperStyle", () => {
  it("keeps a capture-active guest drawn but unseen behind translucent themes", () => {
    const style = resolveHostedBrowserWebviewWrapperStyle({
      active: false,
      renderingActive: true,
      rect: null,
      hiddenSize,
    });
    expect(style).toMatchObject({ left: 0, top: 0, zIndex: -1, visibility: "visible" });
    expect(style.opacity).toBeGreaterThan(0);
    expect(style.opacity).toBeLessThan(0.05);
  });
});

describe("reconcileHostedBrowserWebviewEviction", () => {
  it("caps idle human background webviews at 2 and evicts the oldest", () => {
    expect(MAX_BACKGROUND_PREVIEW_WEBVIEWS).toBe(2);
    const tabs = [
      candidate("tab-1", { updatedAt: "2026-01-01T00:00:01.000Z" }),
      candidate("tab-2", { updatedAt: "2026-01-01T00:00:02.000Z" }),
      candidate("tab-3", { updatedAt: "2026-01-01T00:00:03.000Z" }),
    ];

    const result = reconcileHostedBrowserWebviewEviction(
      INITIAL_WEBVIEW_EVICTION_STATE,
      tabs,
      1_000,
    );
    expect([...result.state.evictedTabIds]).toEqual(["tab-1"]);
    expect(result.nextIdleDelayMs).toBe(BACKGROUND_PREVIEW_IDLE_TTL_MS);

    // Reviving tab-1 via active evicts the next oldest idle tab (tab-2).
    const revived = reconcileHostedBrowserWebviewEviction(
      result.state,
      [
        candidate("tab-1", { updatedAt: "2026-01-01T00:00:01.000Z", active: true }),
        candidate("tab-2", { updatedAt: "2026-01-01T00:00:02.000Z" }),
        candidate("tab-3", { updatedAt: "2026-01-01T00:00:03.000Z" }),
      ],
      2_000,
    );
    expect(revived.state.evictedTabIds.has("tab-1")).toBe(false);
    expect(revived.state.evictedTabIds.has("tab-2")).toBe(false);
    expect(revived.state.evictedTabIds.has("tab-3")).toBe(false);

    // Moving tab-1 back to background starts its idle timer at t=2_000 and keeps it as MRU.
    const backgrounded = reconcileHostedBrowserWebviewEviction(revived.state, tabs, 2_000);
    expect([...backgrounded.state.evictedTabIds]).toEqual(["tab-2"]);
    expect(backgrounded.nextIdleDelayMs).toBe(BACKGROUND_PREVIEW_IDLE_TTL_MS - 1_000);
  });

  it("never evicts exempt tabs regardless of background cap or idle TTL", () => {
    const exemptFlags: Array<Partial<HostedBrowserWebviewEvictionCandidate>> = [
      { active: true },
      { pictureInPicture: true },
      { recordingActive: true },
      { audible: true },
      { backgroundActivity: true },
      { controller: "agent" },
    ];
    for (const flags of exemptFlags) {
      expect(isPreviewWebviewExempt(candidate("x", flags))).toBe(true);
    }

    const tabs = [
      candidate("pip", { pictureInPicture: true, updatedAt: "2026-01-01T00:00:01.000Z" }),
      candidate("rec", { recordingActive: true, updatedAt: "2026-01-01T00:00:02.000Z" }),
      candidate("aud", { audible: true, updatedAt: "2026-01-01T00:00:03.000Z" }),
      candidate("act", { backgroundActivity: true, updatedAt: "2026-01-01T00:00:04.000Z" }),
      candidate("agt", { controller: "agent", updatedAt: "2026-01-01T00:00:05.000Z" }),
      candidate("cur", { active: true, updatedAt: "2026-01-01T00:00:06.000Z" }),
      candidate("bg1", { updatedAt: "2026-01-01T00:00:07.000Z" }),
      candidate("bg2", { updatedAt: "2026-01-01T00:00:08.000Z" }),
    ];

    const initial = reconcileHostedBrowserWebviewEviction(INITIAL_WEBVIEW_EVICTION_STATE, tabs, 0);
    expect(initial.state.evictedTabIds.size).toBe(0);

    const afterTtl = reconcileHostedBrowserWebviewEviction(
      initial.state,
      tabs,
      BACKGROUND_PREVIEW_IDLE_TTL_MS,
    );
    expect([...afterTtl.state.evictedTabIds].toSorted()).toEqual(["bg1", "bg2"]);
  });

  it("evicts idle background tabs after 5 minutes even when under the LRU cap", () => {
    const tabs = [candidate("solo", { updatedAt: "2026-01-01T00:00:01.000Z" })];
    const start = reconcileHostedBrowserWebviewEviction(
      INITIAL_WEBVIEW_EVICTION_STATE,
      tabs,
      1_000,
    );
    expect(start.state.evictedTabIds.size).toBe(0);

    const almost = reconcileHostedBrowserWebviewEviction(
      start.state,
      tabs,
      1_000 + BACKGROUND_PREVIEW_IDLE_TTL_MS - 1,
    );
    expect(almost.state).toBe(start.state);
    expect(almost.nextIdleDelayMs).toBe(1);

    const expired = reconcileHostedBrowserWebviewEviction(
      almost.state,
      tabs,
      1_000 + BACKGROUND_PREVIEW_IDLE_TTL_MS,
    );
    expect([...expired.state.evictedTabIds]).toEqual(["solo"]);
    expect(expired.nextIdleDelayMs).toBeNull();
  });
});
