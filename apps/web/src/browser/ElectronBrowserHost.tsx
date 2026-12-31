import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopPreviewBridge, DesktopPreviewOpenLinkEvent } from "@t3tools/contracts/ipc";
import { FILL_PREVIEW_VIEWPORT } from "@t3tools/contracts/preview";
import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type ComponentProps, useEffect, useState } from "react";

import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { isElectron } from "~/env";
import { useClientSettingsHydrated } from "~/hooks/useSettings";
import { useDesktopHostedPreviewSessions } from "~/components/preview/usePreviewSession";
import {
  previewNavStatus,
  readActivePreviewSessions,
  type ThreadPreviewState,
  useActivePreviewSessions,
} from "~/previewStateStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { readPreviewTunnelUrl } from "~/state/previewTunnel";
import { useEnvironmentScope } from "~/state/session";

import { readPreviewAnnotationTheme } from "./annotationTheme";
import { useBrowserDefaults } from "./browserDefaults";
import { useBrowserPointerStore } from "./browserPointerStore";
import { useActiveBrowserRecordingTabIds } from "./browserRecording";
import { resolveBrowserSurfacePanelRect, useBrowserSurfaceStore } from "./browserSurfaceStore";
import { HostedBrowserWebview } from "./HostedBrowserWebview";
import {
  INITIAL_WEBVIEW_EVICTION_STATE,
  reconcileHostedBrowserWebviewEviction,
} from "./hostedBrowserWebviewStyle";
import { openUrlInPreview } from "./openFileInPreview";
import { rendersServerTabNatively } from "./previewRuntime";
import { previewRuntimeTabId } from "./previewRuntimeTabId";

/** Every session this window renders as a hosted webview, in a fixed (non-display) order. */
function hostedBrowserSessions(
  previewByThreadKey: Record<string, ThreadPreviewState>,
  primaryEnvironmentId: EnvironmentId | null,
) {
  const activeSessions = Object.entries(previewByThreadKey).flatMap(([threadKey, previewState]) => {
    const threadRef = parseScopedThreadKey(threadKey);
    return threadRef
      ? Object.values(previewState.sessions)
          .filter(
            (snapshot) =>
              snapshot.runtime !== "server" ||
              rendersServerTabNatively(threadRef.environmentId, primaryEnvironmentId, snapshot),
          )
          .map((snapshot) => {
            const desktop = previewState.desktopByTabId[snapshot.tabId] ?? null;
            const navStatus = previewNavStatus(snapshot, desktop);
            return {
              threadRef,
              snapshot,
              runtimeTabId: previewRuntimeTabId(
                threadRef,
                previewState.serverEpoch,
                snapshot.tabId,
              ),
              url: navStatus._tag === "Idle" ? null : navStatus.url,
              pictureInPicture: desktop?.pictureInPicture ?? false,
              audible: desktop?.audible ?? false,
              controller: desktop?.controller ?? "none",
              zoomFactor: desktop?.zoomFactor ?? 1,
            };
          })
      : [];
  });
  // Electron destroys a moved webview's guest, so the render order must not follow the server's
  // updatedAt order. Any fixed order works; this one is not a display order.
  return activeSessions.toSorted((left, right) =>
    left.runtimeTabId < right.runtimeTabId ? -1 : left.runtimeTabId > right.runtimeTabId ? 1 : 0,
  );
}

function startAnnotationThemeSync(preview: DesktopPreviewBridge): () => void {
  let lastSerializedTheme = "";
  const syncTheme = () => {
    const theme = readPreviewAnnotationTheme();
    const serializedTheme = JSON.stringify(theme);
    if (serializedTheme === lastSerializedTheme) return;
    lastSerializedTheme = serializedTheme;
    void preview.setAnnotationTheme(theme).catch(() => {
      lastSerializedTheme = "";
    });
  };
  // App services start before the first paint, when the theme styles may not be applied yet.
  const frameId = window.requestAnimationFrame(syncTheme);
  const observer = new MutationObserver(syncTheme);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  const headObserver = new MutationObserver(syncTheme);
  headObserver.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  return () => {
    window.cancelAnimationFrame(frameId);
    observer.disconnect();
    headObserver.disconnect();
  };
}

function openLinkInPreview({ tabId, url, background }: DesktopPreviewOpenLinkEvent): void {
  const source = hostedBrowserSessions(
    readActivePreviewSessions(),
    appAtomRegistry.get(primaryEnvironmentIdAtom),
  ).find((session) => session.runtimeTabId === tabId);
  if (!source) return;
  void openUrlInPreview({
    threadRef: source.threadRef,
    url,
    openPreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.open, input),
    profileId: source.snapshot.profileId,
    background,
  });
}

/** App-lifetime listeners for the desktop preview bridge: annotation theme, agent pointer, links. */
export function startElectronBrowserHost(): () => void {
  const preview = window.desktopBridge?.preview;
  if (!preview) return () => {};
  const disposers = [
    startAnnotationThemeSync(preview),
    preview.onPointerEvent((event) => {
      useBrowserPointerStore.getState().apply(event);
    }),
    preview.onOpenLink(openLinkInPreview),
    preview.onTunnelAccessRequest(({ requestId, environmentId }) => {
      void readPreviewTunnelUrl(environmentId).then((url) =>
        preview.resolveTunnelAccess(requestId, url),
      );
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

export function ElectronBrowserHost() {
  const previewByThreadKey = useActivePreviewSessions();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const recordingTabIds = useActiveBrowserRecordingTabIds();
  const activeSurfaceKey = useBrowserSurfaceStore((state) => {
    const ids: string[] = [];
    for (const [tabId, entry] of Object.entries(state.byTabId)) {
      if (entry.visible && resolveBrowserSurfacePanelRect(state.byTabId, tabId) !== null) {
        ids.push(tabId);
      }
    }
    return ids.sort().join("\0");
  });
  const activitySurfaceKey = useBrowserSurfaceStore((state) => {
    const ids: string[] = [];
    for (const [tabId, count] of Object.entries(state.activityByTabId)) {
      if (count > 0) ids.push(tabId);
    }
    return ids.sort().join("\0");
  });
  useDesktopHostedPreviewSessions(primaryEnvironmentId);
  const sessions = hostedBrowserSessions(previewByThreadKey, primaryEnvironmentId);
  const activeTabIds = new Set(activeSurfaceKey ? activeSurfaceKey.split("\0") : []);
  const activityTabIds = new Set(activitySurfaceKey ? activitySurfaceKey.split("\0") : []);

  const [evictionState, setEvictionState] = useState(INITIAL_WEBVIEW_EVICTION_STATE);
  const [idleCheckTick, setIdleCheckTick] = useState(0);
  const evictionInputKey = JSON.stringify(
    sessions.map((session) => ({
      runtimeTabId: session.runtimeTabId,
      updatedAt: session.snapshot.updatedAt,
      active: activeTabIds.has(session.runtimeTabId),
      pictureInPicture: session.pictureInPicture,
      recordingActive: recordingTabIds.has(session.runtimeTabId),
      audible: session.audible,
      backgroundActivity: activityTabIds.has(session.runtimeTabId),
      controller: session.controller,
    })),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles background preview webview eviction and schedules the next idle timeout
  useEffect(() => {
    if (!isElectron) return;
    const candidates = JSON.parse(evictionInputKey) as Parameters<
      typeof reconcileHostedBrowserWebviewEviction
    >[1];
    const result = reconcileHostedBrowserWebviewEviction(evictionState, candidates);
    if (result.state !== evictionState) {
      // oxlint-disable-next-line react/set-state-in-effect -- commits LRU/TTL eviction outside render to satisfy React Compiler purity rules
      setEvictionState(result.state);
      return;
    }
    if (result.nextIdleDelayMs === null) return;
    const timer = window.setTimeout(() => {
      setIdleCheckTick((tick) => tick + 1);
    }, result.nextIdleDelayMs);
    return () => window.clearTimeout(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- idleCheckTick intentionally re-runs reconciliation when the idle timer fires
  }, [evictionInputKey, evictionState, idleCheckTick]);

  if (!isElectron) return null;
  const mountedSessions = sessions.filter(
    (session) => !evictionState.evictedTabIds.has(session.runtimeTabId),
  );
  return (
    <div className="contents" data-electron-browser-host>
      {mountedSessions.map(
        ({ threadRef, snapshot, runtimeTabId, url, pictureInPicture, zoomFactor }) => (
          <AuthorizedBrowserWebview
            key={runtimeTabId}
            threadRef={threadRef}
            tabId={snapshot.tabId}
            runtimeTabId={runtimeTabId}
            initialUrl={url}
            viewport={snapshot.viewport ?? FILL_PREVIEW_VIEWPORT}
            pictureInPicture={pictureInPicture}
            profileId={snapshot.profileId}
            zoomFactor={zoomFactor}
            serverDriven={snapshot.runtime === "server"}
            {...(snapshot.runtime === "server"
              ? {
                  serverRendering: {
                    colorScheme: snapshot.colorScheme ?? "system",
                    zoomFactor: snapshot.zoomFactor ?? 1,
                  },
                }
              : {})}
          />
        ),
      )}
    </div>
  );
}

function AuthorizedBrowserWebview(props: ComponentProps<typeof HostedBrowserWebview>) {
  const canOperatePreview = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthPreviewOperateScope,
  );
  const profileId = useTabProfileId(props.profileId);
  return canOperatePreview ? <HostedBrowserWebview {...props} profileId={profileId} /> : null;
}

// Latch after hydration: Electron fixes the partition when the guest attaches.
function useTabProfileId(profileId: string | undefined): string | undefined {
  const hydrated = useClientSettingsHydrated();
  const defaultProfileId = useBrowserDefaults().profileId;
  const [fallback, setFallback] = useState<string | undefined>(undefined);
  if (profileId === undefined && hydrated && fallback === undefined) {
    setFallback(defaultProfileId);
  }
  return profileId ?? fallback;
}
