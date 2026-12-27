import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { parseThreadKey, threadKey } from "./entities.ts";

export type RoomsByEnvironment = ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;

/** Leaves out the rooms whose lead's thread is archived or deleted, since a room opens on it. */
export function createOpenableRoomsAtom(input: {
  readonly roomsAtom: Atom.Atom<RoomsByEnvironment>;
  readonly threadGoneAtom: (ref: ScopedThreadRef) => Atom.Atom<boolean | null>;
}) {
  // Keeps its last answer while the lead's machine cannot give one, so a dropped connection
  // neither takes a room away nor brings one back.
  const leadGoneAtom = Atom.family((key: string) =>
    Atom.make(
      (get): boolean =>
        get(input.threadGoneAtom(parseThreadKey(key))) ??
        Option.getOrElse(get.self<boolean>(), () => false),
    ).pipe(Atom.withLabel(`room-lead-gone:${key}`)),
  );
  return Atom.make((get): RoomsByEnvironment => {
    const rooms = get(input.roomsAtom);
    const openable = new Map<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>();
    for (const [environmentId, summaries] of rooms) {
      openable.set(
        environmentId,
        summaries.filter(
          ({ leadThreadId, room }) =>
            room.archivedAt !== null ||
            !get(leadGoneAtom(threadKey({ environmentId, threadId: leadThreadId }))),
        ),
      );
    }
    return openable;
  });
}
