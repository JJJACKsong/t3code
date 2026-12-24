import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { revealAssistantResponse } from "~/lib/assistantCitationNavigation";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { isThreadPoppedOut } from "~/threadPopoutStore";
import { isThreadRoutePathname } from "~/threadRoutes";
import { toastManager } from "../ui/toast";
import { findRunResponse } from "./roomRunReveal";

const REVEAL_TIMEOUT_MS = 30_000;

// Only the run asked for last is worth finding, whichever window asked.
let currentReveal: AbortController | null = null;

/** Scrolls a thread that was just opened to one of its runs and highlights its response. */
export function useRevealRoomRun() {
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();

  return async (ref: ScopedThreadRef, runId: RunId) => {
    currentReveal?.abort();
    const reveal = new AbortController();
    currentReveal = reveal;
    const response = await findRunResponse(
      appAtomRegistry,
      ref,
      runId,
      AbortSignal.any([reveal.signal, AbortSignal.timeout(REVEAL_TIMEOUT_MS)]),
    );
    if (response === null || response._tag === "silent") return;
    const stillOpen =
      isThreadPoppedOut(ref) || isThreadRoutePathname(router.latestLocation.pathname, ref);
    if (!stillOpen) return;
    if (response._tag === "found") {
      revealAssistantResponse(navigate, ref, response.messageId);
      return;
    }
    toastManager.add({
      type: "info",
      title: gt`This run is no longer in the thread’s history`,
    });
  };
}
