import type { CanvasDetail, EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useState } from "react";
import { useLaunchEnvironmentThread } from "~/hooks/useLaunchEnvironmentThread";
import { m } from "~/i18n/messages";
import { buildCanvasAgentPrompt, buildCanvasThreadTitle } from "./canvas.logic";

export function useLaunchCanvasThread() {
  const { launchEnvironmentThread } = useLaunchEnvironmentThread();
  const [launchingCanvasId, setLaunchingCanvasId] = useState<number | null>(null);

  const launchCanvasThread = (
    environmentId: EnvironmentId,
    detail: CanvasDetail,
  ): Promise<boolean> => {
    if (launchingCanvasId !== null) return Promise.resolve(false);
    setLaunchingCanvasId(detail.canvas.id);
    return launchEnvironmentThread({
      environmentId,
      title: buildCanvasThreadTitle(detail.canvas),
      prompt: buildCanvasAgentPrompt(detail),
      navigateOnDirectStart: true,
      errorTitle: m(msg("Could not send canvas to agent")),
    })
      .then((result) => result.ok)
      .finally(() => setLaunchingCanvasId(null));
  };

  return { launchCanvasThread, launchingCanvasId };
}
