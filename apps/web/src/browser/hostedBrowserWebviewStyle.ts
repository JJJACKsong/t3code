import type { BrowserSurfaceRect } from "./browserSurfaceStore";

export interface HostedBrowserWebviewSize {
  readonly width: number;
  readonly height: number;
}

export interface HostedBrowserWebviewWrapperStyle {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly zIndex: number;
  readonly pointerEvents: "auto" | "none";
  readonly borderRadius?: number;
  readonly visibility?: "hidden" | "visible";
  readonly opacity?: number;
}

const HIDDEN_BROWSER_WEBVIEW_OFFSET = -100_000;
// Translucent themes show the parked guest through the app; 0 would let the compositor skip it and stall captures.
const PARKED_BROWSER_WEBVIEW_OPACITY = 0.01;

export const MAX_BACKGROUND_PREVIEW_WEBVIEWS = 2;
export const BACKGROUND_PREVIEW_IDLE_TTL_MS = 5 * 60_000;

export interface HostedBrowserWebviewEvictionCandidate {
  readonly runtimeTabId: string;
  readonly updatedAt: string;
  readonly active: boolean;
  readonly pictureInPicture: boolean;
  readonly recordingActive: boolean;
  readonly audible: boolean;
  readonly backgroundActivity: boolean;
  readonly controller: "human" | "agent" | "none";
}

export interface HostedBrowserWebviewRecencyEntry {
  readonly lastActiveAt: number;
  readonly order: number;
  readonly wasExempt: boolean;
}

export interface HostedBrowserWebviewEvictionState {
  readonly entries: ReadonlyMap<string, HostedBrowserWebviewRecencyEntry>;
  readonly evictedTabIds: ReadonlySet<string>;
  readonly nextOrder: number;
}

export const INITIAL_WEBVIEW_EVICTION_STATE: HostedBrowserWebviewEvictionState = {
  entries: new Map(),
  evictedTabIds: new Set(),
  nextOrder: 0,
};

export function isPreviewWebviewExempt(
  candidate: Omit<HostedBrowserWebviewEvictionCandidate, "runtimeTabId" | "updatedAt">,
): boolean {
  return (
    candidate.active ||
    candidate.pictureInPicture ||
    candidate.recordingActive ||
    candidate.audible ||
    candidate.backgroundActivity ||
    candidate.controller === "agent"
  );
}

/**
 * Keeps every exempt preview webview mounted and caps idle human background
 * webviews by LRU count and idle TTL. Returns `state` itself when nothing
 * structurally changed so callers can skip redundant React state updates.
 */
export function reconcileHostedBrowserWebviewEviction(
  state: HostedBrowserWebviewEvictionState,
  candidates: readonly HostedBrowserWebviewEvictionCandidate[],
  now = Date.now(),
  options?: {
    readonly maxBackground?: number;
    readonly idleTtlMs?: number;
  },
): {
  readonly state: HostedBrowserWebviewEvictionState;
  readonly nextIdleDelayMs: number | null;
} {
  const maxBackground = Math.max(0, options?.maxBackground ?? MAX_BACKGROUND_PREVIEW_WEBVIEWS);
  const idleTtlMs = Math.max(0, options?.idleTtlMs ?? BACKGROUND_PREVIEW_IDLE_TTL_MS);
  const currentIds = new Set(candidates.map((candidate) => candidate.runtimeTabId));
  const nextEntries = new Map(state.entries);
  const nextEvicted = new Set(state.evictedTabIds);
  let nextOrder = state.nextOrder;
  let changed = false;

  for (const existingId of nextEntries.keys()) {
    if (!currentIds.has(existingId)) {
      nextEntries.delete(existingId);
      changed = true;
    }
  }
  for (const evictedId of nextEvicted) {
    if (!currentIds.has(evictedId)) {
      nextEvicted.delete(evictedId);
      changed = true;
    }
  }

  // Assign first-seen order by ascending updatedAt so an initial batch keeps the newest tabs.
  const unseen = candidates
    .filter((candidate) => !nextEntries.has(candidate.runtimeTabId))
    .toSorted((left, right) =>
      left.updatedAt < right.updatedAt ? -1 : left.updatedAt > right.updatedAt ? 1 : 0,
    );
  for (const candidate of unseen) {
    nextOrder += 1;
    nextEntries.set(candidate.runtimeTabId, {
      lastActiveAt: now,
      order: nextOrder,
      wasExempt: isPreviewWebviewExempt(candidate),
    });
    changed = true;
  }

  const backgroundCandidates: Array<{
    runtimeTabId: string;
    entry: HostedBrowserWebviewRecencyEntry;
  }> = [];
  for (const candidate of candidates) {
    const exempt = isPreviewWebviewExempt(candidate);
    const existing = nextEntries.get(candidate.runtimeTabId)!;
    if (exempt) {
      if (nextEvicted.delete(candidate.runtimeTabId)) {
        changed = true;
      }
      if (!existing.wasExempt) {
        nextOrder += 1;
        nextEntries.set(candidate.runtimeTabId, {
          lastActiveAt: now,
          order: nextOrder,
          wasExempt: true,
        });
        changed = true;
      }
      continue;
    }

    let entry = existing;
    if (existing.wasExempt) {
      // Start the idle window when the tab leaves exemption, not when it originally became active.
      nextOrder += 1;
      entry = {
        lastActiveAt: now,
        order: nextOrder,
        wasExempt: false,
      };
      nextEntries.set(candidate.runtimeTabId, entry);
      changed = true;
    }

    if (nextEvicted.has(candidate.runtimeTabId)) continue;
    if (now - entry.lastActiveAt >= idleTtlMs) {
      nextEvicted.add(candidate.runtimeTabId);
      changed = true;
      continue;
    }
    backgroundCandidates.push({ runtimeTabId: candidate.runtimeTabId, entry });
  }

  if (backgroundCandidates.length > maxBackground) {
    backgroundCandidates.sort((left, right) => left.entry.order - right.entry.order);
    const excess = backgroundCandidates.length - maxBackground;
    for (let index = 0; index < excess; index += 1) {
      nextEvicted.add(backgroundCandidates[index]!.runtimeTabId);
      changed = true;
    }
    backgroundCandidates.splice(0, excess);
  }

  let nextIdleDelayMs: number | null = null;
  for (const { entry } of backgroundCandidates) {
    const remaining = Math.max(0, entry.lastActiveAt + idleTtlMs - now);
    if (nextIdleDelayMs === null || remaining < nextIdleDelayMs) {
      nextIdleDelayMs = remaining;
    }
  }

  return {
    state: changed ? { entries: nextEntries, evictedTabIds: nextEvicted, nextOrder } : state,
    nextIdleDelayMs,
  };
}

export function resolveHostedBrowserWebviewWrapperStyle(input: {
  readonly active: boolean;
  readonly renderingActive: boolean;
  readonly cornerRadius?: number;
  readonly zIndex?: number;
  readonly rect: BrowserSurfaceRect | null;
  readonly hiddenSize: HostedBrowserWebviewSize;
}): HostedBrowserWebviewWrapperStyle {
  const { active, cornerRadius = 0, hiddenSize, rect, renderingActive, zIndex = 30 } = input;
  if (active && rect) {
    return {
      left: rect.x,
      top: rect.y,
      width: rect.width,
      height: rect.height,
      zIndex,
      pointerEvents: "auto",
      ...(cornerRadius > 0 ? { borderRadius: cornerRadius } : {}),
    };
  }

  if (renderingActive) {
    // Electron stops compositing offscreen guests; keep capture-active guests inside the viewport behind the app.
    return {
      left: 0,
      top: 0,
      width: hiddenSize.width,
      height: hiddenSize.height,
      zIndex: -1,
      pointerEvents: "none",
      visibility: "visible",
      opacity: PARKED_BROWSER_WEBVIEW_OPACITY,
    };
  }

  return {
    left: HIDDEN_BROWSER_WEBVIEW_OFFSET,
    top: HIDDEN_BROWSER_WEBVIEW_OFFSET,
    width: hiddenSize.width,
    height: hiddenSize.height,
    zIndex: -1,
    pointerEvents: "none",
    visibility: "hidden",
  };
}
