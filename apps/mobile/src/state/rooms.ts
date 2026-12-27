import { environmentPresentations } from "./presentation";
import { appAtomRegistry } from "./atom-registry";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  createOpenableRoomsAtom,
  type RoomsByEnvironment,
} from "@t3tools/client-runtime/state/openable-rooms";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { scopedThreadKey } from "../lib/scopedEntities";
import { environmentServerConfigsAtom } from "./server";
import { environmentThreadShells } from "./threads";

export const roomsEnvironment = {
  history: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:history",
    tag: WS_METHODS.projectRoomGet,
  }),
  list: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "mobile-rooms:list",
    tag: WS_METHODS.projectRoomList,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
  forThread: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "mobile-rooms:for-thread",
    tag: WS_METHODS.projectRoomForThread,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
  subscribe: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "mobile-rooms:subscribe",
    tag: WS_METHODS.projectRoomSubscribe,
    idleTtlMs: 30_000,
  }),
  createRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:create",
    tag: WS_METHODS.projectRoomCreate,
  }),
  addSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:add-seat",
    tag: WS_METHODS.projectRoomAddSeat,
  }),
  removeSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:remove-seat",
    tag: WS_METHODS.projectRoomRemoveSeat,
  }),
  updateRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:update",
    tag: WS_METHODS.projectRoomUpdate,
  }),
  updateSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:update-seat",
    tag: WS_METHODS.projectRoomUpdateSeat,
  }),
  markOwnerRead: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:mark-owner-read",
    tag: WS_METHODS.projectRoomMarkOwnerRead,
  }),
  stopRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:stop",
    tag: WS_METHODS.projectRoomStop,
  }),
  archiveRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:archive",
    tag: WS_METHODS.projectRoomArchive,
  }),
  pauseRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:pause",
    tag: WS_METHODS.projectRoomPause,
  }),
  resumeRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:resume",
    tag: WS_METHODS.projectRoomResume,
  }),
  sendSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:send-seat",
    tag: WS_METHODS.projectRoomSendSeat,
  }),
  handoffSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile-rooms:handoff-seat",
    tag: WS_METHODS.projectRoomHandoffSeat,
  }),
};

/**
 * Rooms on every known machine, one subscription each. A dropped connection keeps the last rooms,
 * so their seats do not spill into the thread list until it returns.
 */
export const roomSummariesByEnvironmentAtom = Atom.make((get) => {
  const byEnvironment = new Map<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>();
  for (const environmentId of get(environmentServerConfigsAtom).keys()) {
    const event = AsyncResult.value(get(roomsEnvironment.subscribe({ environmentId, input: {} })));
    if (Option.isSome(event) && event.value.rooms.length > 0) {
      byEnvironment.set(environmentId, event.value.rooms);
    }
  }
  return byEnvironment as RoomsByEnvironment;
}).pipe(Atom.withLabel("mobile-rooms:summaries-by-environment"));

/** The rooms that can be opened: without its lead's thread a room hands its members back. */
export const openableRoomsAtom = createOpenableRoomsAtom({
  roomsAtom: roomSummariesByEnvironmentAtom,
  threadGoneAtom: environmentThreadShells.threadGoneAtom,
}).pipe(Atom.withLabel("mobile-rooms:openable"));

export interface LedRoom {
  readonly title: string;
  /** Everyone in it, the lead included. */
  readonly people: number;
  readonly archived: boolean;
}

/** The room each thread leads, by `<environment id>:<thread id>`, archived rooms included. */
export const ledRoomsAtom = Atom.make((get): ReadonlyMap<string, LedRoom> => {
  const rooms = new Map<string, LedRoom>();
  for (const [environmentId, summaries] of get(roomSummariesByEnvironmentAtom)) {
    for (const { leadThreadId, room, seatThreadIds, seatThreadRefs } of summaries) {
      const archived = room.archivedAt !== null;
      const key = scopedThreadKey(environmentId, leadThreadId);
      if (archived && rooms.has(key)) continue;
      const people = (seatThreadRefs ?? seatThreadIds).length;
      rooms.set(key, { title: room.title, people, archived });
    }
  }
  return rooms;
}).pipe(Atom.withLabel("mobile-rooms:led"));

export const NO_ROOM_SUMMARIES_ATOM = Atom.make<RoomsByEnvironment>(new Map()).pipe(
  Atom.withLabel("mobile-rooms:none"),
);

export function notificationRooms(host: string, signal: AbortSignal) {
  const environmentId = EnvironmentId.make(host);
  const phase = environmentPresentations.connectionPhaseAtom(environmentId);
  const atom = roomsEnvironment.list({ environmentId, input: {} });
  return new Promise<readonly ProjectRoomSummary[]>((resolve) => {
    let release: (() => void) | undefined;
    const read = () => appAtomRegistry.get(atom);
    const check = () => {
      if (appAtomRegistry.get(phase) !== "connected") {
        release?.();
        release = undefined;
        return;
      }
      if (release) return;
      // A cached summary can outlive an archive or deletion while the app is in the background.
      const cached = read();
      if (!cached.waiting && cached._tag !== "Initial") appAtomRegistry.refresh(atom);
      const receive = (result: ReturnType<typeof read>) => {
        if (result !== cached && result._tag === "Success" && !result.waiting)
          resolve(result.value.rooms);
      };
      release = appAtomRegistry.subscribe(atom, receive);
      receive(read());
    };
    const stop = appAtomRegistry.subscribe(phase, check);
    signal.addEventListener(
      "abort",
      () => {
        stop();
        release?.();
      },
      { once: true },
    );
    check();
  });
}
