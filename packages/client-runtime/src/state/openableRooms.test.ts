import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { createOpenableRoomsAtom, type RoomsByEnvironment } from "./openableRooms.ts";

it.each([
  ["a room", null],
  ["an archived room", "2026-01-01T00:00:00.000Z"],
])("drops %s once its lead's thread is gone, and moves nothing while unsure", (_, archivedAt) => {
  const environmentId = EnvironmentId.make("env");
  const room = {
    room: { archivedAt },
    leadThreadId: ThreadId.make("lead"),
  } as ProjectRoomSummary;
  const gone = Atom.make<boolean | null>(false).pipe(Atom.keepAlive);
  const openable = createOpenableRoomsAtom({
    roomsAtom: Atom.make<RoomsByEnvironment>(new Map([[environmentId, [room]]])),
    threadGoneAtom: () => gone,
  });
  const registry = AtomRegistry.make();
  registry.mount(openable);
  const steps = [null, true, null, false].map((answer) => {
    registry.set(gone, answer);
    return registry.get(openable).get(environmentId)?.length;
  });
  expect(steps).toEqual([1, 0, 0, 1]);
  registry.dispose();
});
