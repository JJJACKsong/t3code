import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { roomStopFailures } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSnapshot, ProjectRoomSummary, RoomSeatId } from "@t3tools/contracts/room";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { countOwnerUnreadSummaries, selectTurnSummaryCards } from "./roomInboxModel";

/** What can be done with a room as a whole, one thing at a time. */
export function useRoomActions(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: ProjectRoomSnapshot | null;
  readonly archivedRoom: ProjectRoomSummary | null;
  readonly blocked: boolean;
}) {
  const gt = useGT();
  const { detail } = props;
  const markOwnerRead = useAtomCommand(roomsEnvironment.markOwnerRead, { reportFailure: false });
  const stopRoom = useAtomCommand(roomsEnvironment.stopRoom, { reportFailure: false });
  const archiveRoom = useAtomCommand(roomsEnvironment.archiveRoom, { reportFailure: false });
  const pauseRoom = useAtomCommand(roomsEnvironment.pauseRoom, { reportFailure: false });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: false });
  const handoffSeat = useAtomCommand(roomsEnvironment.handoffSeat, { reportFailure: false });

  const [running, setBusy] = useState(false);
  const busy = running || props.blocked;
  const room = detail?.room ?? props.archivedRoom?.room ?? null;
  const summaryCards = detail !== null ? selectTurnSummaryCards(detail.entries, 50) : [];
  const unreadCount =
    detail !== null ? countOwnerUnreadSummaries(summaryCards, detail.room.ownerLastReadSeq) : 0;

  const markRead = async () => {
    if (detail === null || busy) return;
    const latestSeq = summaryCards.reduce((max, entry) => Math.max(max, entry.seq), 0);
    if (latestSeq <= detail.room.ownerLastReadSeq) return;
    setBusy(true);
    const result = await markOwnerRead({
      environmentId: props.environmentId,
      input: { roomId: detail.room.id, seq: latestSeq },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Action failed`,
        failure instanceof Error ? failure.message : gt`Failed to mark read.`,
      );
    }
    setBusy(false);
  };

  const setPaused = async (paused: boolean) => {
    if (detail === null || busy) return;
    setBusy(true);
    const result = paused
      ? await pauseRoom({ environmentId: props.environmentId, input: { roomId: detail.room.id } })
      : await resumeRoom({ environmentId: props.environmentId, input: { roomId: detail.room.id } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        paused ? gt`Pause failed` : gt`Resume failed`,
        failure instanceof Error ? failure.message : gt`Please try again.`,
      );
    }
    setBusy(false);
  };

  const setArchived = async (archived: boolean) => {
    if (room === null || busy) return;
    setBusy(true);
    const result = await archiveRoom({
      environmentId: props.environmentId,
      input: { roomId: room.id, archived },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        archived ? gt`Archive failed` : gt`Restore failed`,
        failure instanceof Error ? failure.message : gt`Please try again.`,
      );
    }
    setBusy(false);
  };

  const stopAll = async () => {
    if (detail === null || busy) return;
    setBusy(true);
    const result = await stopRoom({
      environmentId: props.environmentId,
      input: { roomId: detail.room.id },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Stop failed`,
        failure instanceof Error ? failure.message : gt`Please try again.`,
      );
    } else if (
      result._tag === "Success" &&
      (result.value.allStopped === false || roomStopFailures(result.value.results ?? []).length > 0)
    ) {
      const failed = roomStopFailures(result.value.results ?? []).join(", ");
      Dialog.alert(
        gt`Some room seats failed to stop`,
        failed.length > 0 ? failed : gt`Please check the remote seat status.`,
      );
    }
    setBusy(false);
  };

  /** Resolves to whether the member goes on in a new context. */
  const handOff = async (
    seatId: RoomSeatId,
    contextMode: "handoff" | "clean",
    text: string,
  ): Promise<boolean> => {
    if (detail === null || busy) return false;
    setBusy(true);
    const note = text.trim();
    const result = await handoffSeat({
      environmentId: props.environmentId,
      input: {
        roomId: detail.room.id,
        seatId,
        contextMode,
        ...(note.length > 0 ? { note } : {}),
      },
    });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Handoff failed`,
        failure instanceof Error
          ? failure.message
          : gt`Could not start a fresh context. The current generation was kept.`,
      );
      return false;
    }
    if (result._tag === "Success") {
      const status = result.value.status;
      if (status === "queued" || status === "started") {
        Dialog.alert(
          status === "queued" ? gt`Handoff queued` : gt`Handoff started`,
          gt`The new context generation will be committed once the run completes.`,
        );
      }
    }
    return true;
  };

  return {
    room,
    isArchived: detail !== null ? detail.room.archivedAt !== null : props.archivedRoom !== null,
    isPaused: detail !== null && detail.room.pausedAt != null,
    busy,
    summaryCards,
    unreadCount,
    markRead,
    setPaused,
    setArchived,
    stopAll,
    handOff,
  };
}
