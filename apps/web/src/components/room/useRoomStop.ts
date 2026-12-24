import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSnapshot, ProjectRoomStopInput } from "@t3tools/contracts/room";
import { useGT } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

// The header and the chat toolbar can both request a stop, including in pop-outs.
const pendingStops = new Set<string>();

export function useRoomStop(
  environmentId: EnvironmentId,
  detail: ProjectRoomSnapshot | null,
  disabled: boolean,
) {
  const gt = useGT();
  const stopRoom = useAtomCommand(roomsEnvironment.stopRoom, { reportFailure: true });
  return useConfirmRoomStop(environmentId, detail, disabled, async (target) => {
    const result = await stopRoom(target);
    if (result._tag !== "Success") return;
    const value = result.value;
    const interruptedCount = value.interruptedHandles.length;
    const cancelledQueuedCount = (value.results ?? []).reduce(
      (sum, row) => sum + (row.cancelledQueuedCount ?? 0),
      0,
    );
    const cancelledWorkflowCount = value.cancelledWorkflowRunIds?.length ?? 0;
    const failedHandles = (value.results ?? [])
      .filter((row) => row.outcome === "failed" || row.outcome === "unknown")
      .map((row) => `@${row.handle}`);
    const failedWorkflowCount = value.failedWorkflowRunIds?.length ?? 0;
    const summary = gt`Interrupted: ${{ interruptedCount }} · Queued cancelled: ${{ cancelledQueuedCount }} · Workflows cancelled: ${{ cancelledWorkflowCount }}`;
    if (value.allStopped === false || failedHandles.length > 0 || failedWorkflowCount > 0) {
      const failedDetail =
        failedHandles.length > 0
          ? `${summary} · ${gt`Failed: ${{ failed: failedHandles.join(", ") }}`}`
          : summary;
      toastManager.add({
        type: "error",
        title: gt`Emergency stop completed with issues`,
        description: failedDetail,
      });
    } else {
      toastManager.add({
        type: "info",
        title: gt`Room stopped`,
        description: summary,
      });
    }
  });
}

export function useConfirmRoomStop(
  environmentId: EnvironmentId,
  detail: {
    readonly room: Pick<ProjectRoomSnapshot["room"], "id" | "title">;
    readonly seats: Pick<ProjectRoomSnapshot["seats"], "length">;
  } | null,
  disabled: boolean,
  onConfirmed: (target: {
    environmentId: EnvironmentId;
    input: ProjectRoomStopInput;
  }) => Promise<void>,
) {
  const gt = useGT();
  const view = useOwnerWindow();
  const [stopping, setStopping] = useState(false);

  const requestStop = async () => {
    if (!detail || disabled || stopping) return;
    const roomId = detail.room.id;
    const key = JSON.stringify([environmentId, roomId]);
    if (pendingStops.has(key)) return;
    pendingStops.add(key);
    setStopping(true);
    await Promise.resolve(
      requestConfirmDialog(
        [
          gt`Stop all activity in “${{ title: detail.room.title }}”?`,
          gt`This pauses the room, interrupts active work across all ${{ count: detail.seats.length }} seats, and cancels queued tasks and linked workflow runs.`,
        ].join("\n"),
        { variant: "destructive", initialFocus: "cancel" },
        view,
      ),
    )
      .then((confirmed) => {
        if (confirmed) return onConfirmed({ environmentId, input: { roomId } });
      })
      .finally(() => {
        pendingStops.delete(key);
        setStopping(false);
      });
  };

  return { stopping, requestStop };
}
