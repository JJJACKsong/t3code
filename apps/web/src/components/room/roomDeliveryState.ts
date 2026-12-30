import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomPostMessageResult, RoomId } from "@t3tools/contracts/room";
import * as Atom from "effect/reactivity/Atom";

import { extractUnconfirmedHandles } from "./roomInbox.logic";

const roomUnconfirmedKey = (environmentId: EnvironmentId, roomId: RoomId) =>
  `${environmentId}:${roomId}`;

/** Tracks handles with unconfirmed remote delivery per room so UI pauses instead of blind resends. */
export const roomUnconfirmedHandlesAtom = Atom.family((_key: string) =>
  Atom.make<ReadonlyArray<string>>([]),
);

export function roomUnconfirmedHandlesFor(environmentId: EnvironmentId, roomId: RoomId) {
  return roomUnconfirmedHandlesAtom(roomUnconfirmedKey(environmentId, roomId));
}

export function reconcilePostMessageUnconfirmedHandles(
  result: Pick<ProjectRoomPostMessageResult, "unconfirmedHandles">,
): { readonly hasUnconfirmed: boolean; readonly handles: ReadonlyArray<string> } {
  const handles = extractUnconfirmedHandles(result);
  return { hasUnconfirmed: handles.length > 0, handles };
}
