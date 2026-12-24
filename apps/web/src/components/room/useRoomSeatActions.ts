import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSeatView, RoomId } from "@t3tools/contracts/room";
import { useGT } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

type RoomActionSeat = Pick<ProjectRoomSeatView, "seatId" | "name" | "handle">;

/** The seat actions nothing can take back. Each asks once, and Enter confirms. */
export function useRoomSeatActions(environmentId: EnvironmentId, roomId: RoomId | null) {
  const gt = useGT();
  const view = useOwnerWindow();
  const handoffSeat = useAtomCommand(roomsEnvironment.handoffSeat, { reportFailure: true });
  const removeSeat = useAtomCommand(roomsEnvironment.removeSeat, { reportFailure: true });
  const [busySeatId, setBusySeatId] = useState<string | null>(null);

  const confirm = async (question: string, consequence: string) =>
    (await requestConfirmDialog(
      `${question}\n${consequence}`,
      { initialFocus: "confirm" },
      view,
    )) === true;

  const handoff = async (seat: RoomActionSeat, contextMode: "handoff" | "clean") => {
    if (roomId === null || busySeatId !== null) return;
    const name = seat.name || seat.handle;
    const confirmed =
      contextMode === "clean"
        ? await confirm(
            gt`Start @${{ name }} clean?`,
            gt`It starts a new session and forgets everything it has seen so far.`,
          )
        : await confirm(
            gt`Hand off @${{ name }} with its card?`,
            gt`It starts a new session that knows only what is on its handoff card.`,
          );
    if (!confirmed) return;
    setBusySeatId(seat.seatId);
    const result = await handoffSeat({
      environmentId,
      input: { roomId, seatId: seat.seatId, contextMode },
    });
    setBusySeatId(null);
    if (result._tag === "Failure") return;
    const { status } = result.value;
    toastManager.add({
      type: "info",
      title:
        status === "completed"
          ? contextMode === "clean"
            ? gt`Clean session started for @${{ name }}`
            : gt`Handoff completed for @${{ name }}`
          : status === "started"
            ? gt`Handoff started for @${{ name }}`
            : gt`Handoff queued for @${{ name }}`,
    });
  };

  const remove = async (seat: RoomActionSeat) => {
    if (roomId === null || busySeatId !== null) return;
    const name = seat.name || seat.handle;
    const confirmed = await confirm(
      gt`Remove @${{ name }} from the room?`,
      gt`Its role and handoff card are deleted; its thread stays.`,
    );
    if (!confirmed) return;
    setBusySeatId(seat.seatId);
    await removeSeat({ environmentId, input: { roomId, seatId: seat.seatId } });
    setBusySeatId(null);
  };

  return { busySeatId, handoff, remove };
}
