import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomId } from "@t3tools/contracts/room";
import * as Atom from "effect/reactivity/Atom";

const roomUnconfirmedKey = (environmentId: EnvironmentId, roomId: RoomId) =>
  `${environmentId}:${roomId}`;

/** Tracks handles with unconfirmed remote delivery per room so UI pauses instead of blind resends. */
const roomUnconfirmedHandlesAtom = Atom.family((_key: string) =>
  Atom.make<ReadonlyArray<string>>([]),
);

export function roomUnconfirmedHandlesFor(environmentId: EnvironmentId, roomId: RoomId) {
  return roomUnconfirmedHandlesAtom(roomUnconfirmedKey(environmentId, roomId));
}
