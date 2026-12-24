import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomId, RoomSeatId } from "@t3tools/contracts/room";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "~/lib/storage";

interface RoomRecipientStore {
  /** Per room, the seat its group chat writes to. A room without one writes to its lead. */
  readonly seatByRoom: Readonly<Record<string, RoomSeatId>>;
}

const roomKey = (environmentId: EnvironmentId, roomId: RoomId) => `${environmentId}\u0000${roomId}`;

const useRoomRecipientStore = create<RoomRecipientStore>()(
  persist(() => ({ seatByRoom: {} }) as RoomRecipientStore, {
    name: "t3code:room-recipients:v1",
    storage: createJSONStorage(() =>
      resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
    ),
  }),
);

export function useRememberedRoomRecipient(
  environmentId: EnvironmentId,
  roomId: RoomId | null,
): RoomSeatId | null {
  return useRoomRecipientStore((state) =>
    roomId === null ? null : (state.seatByRoom[roomKey(environmentId, roomId)] ?? null),
  );
}

export function rememberRoomRecipient(
  environmentId: EnvironmentId,
  roomId: RoomId,
  seatId: RoomSeatId | null,
): void {
  useRoomRecipientStore.setState(({ seatByRoom }) => {
    const { [roomKey(environmentId, roomId)]: _previous, ...rest } = seatByRoom;
    return {
      seatByRoom: seatId === null ? rest : { ...rest, [roomKey(environmentId, roomId)]: seatId },
    };
  });
}
