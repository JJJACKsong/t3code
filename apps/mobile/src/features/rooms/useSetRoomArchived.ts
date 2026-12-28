import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProjectRoomError, type RoomId } from "@t3tools/contracts/room";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { roomsEnvironment } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";

const isRoomError = Schema.is(ProjectRoomError);

/** Archives or restores a room and says so when that fails. */
export function useSetRoomArchived() {
  const gt = useGT();
  const archiveRoom = useAtomCommand(roomsEnvironment.archiveRoom, { reportFailure: false });
  return async (environmentId: EnvironmentId, roomId: RoomId, archived: boolean) => {
    const result = await archiveRoom({ environmentId, input: { roomId, archived } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    Dialog.alert(
      archived ? gt`Archive failed` : gt`Restore failed`,
      !archived && isRoomError(failure) && failure.code === "conflict"
        ? gt`One of its members is in another room now. Take them out of that room first.`
        : failure instanceof Error
          ? failure.message
          : gt`Please try again.`,
    );
  };
}
