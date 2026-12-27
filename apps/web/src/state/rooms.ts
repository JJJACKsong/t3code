import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";
import { environmentThreadShells } from "./threads";

export const roomsEnvironment = {
  history: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:history",
    tag: WS_METHODS.projectRoomGet,
  }),
  list: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:list",
    tag: WS_METHODS.projectRoomList,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
  forThread: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:for-thread",
    tag: WS_METHODS.projectRoomForThread,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
  subscribe: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:subscribe",
    tag: WS_METHODS.projectRoomSubscribe,
    idleTtlMs: 30_000,
  }),
  createRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:create",
    tag: WS_METHODS.projectRoomCreate,
  }),
  addSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:add-seat",
    tag: WS_METHODS.projectRoomAddSeat,
  }),
  updateSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:update-seat",
    tag: WS_METHODS.projectRoomUpdateSeat,
  }),
  removeSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:remove-seat",
    tag: WS_METHODS.projectRoomRemoveSeat,
  }),
  updateRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:update",
    tag: WS_METHODS.projectRoomUpdate,
  }),
  markOwnerRead: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:mark-owner-read",
    tag: WS_METHODS.projectRoomMarkOwnerRead,
  }),
  postMessage: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:post-message",
    tag: WS_METHODS.projectRoomPostMessage,
  }),
  feedLead: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:feed-lead",
    tag: WS_METHODS.projectRoomFeedLead,
  }),
  stopRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:stop",
    tag: WS_METHODS.projectRoomStop,
  }),
  archiveRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:archive",
    tag: WS_METHODS.projectRoomArchive,
  }),
  pauseRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:pause",
    tag: WS_METHODS.projectRoomPause,
  }),
  resumeRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:resume",
    tag: WS_METHODS.projectRoomResume,
  }),
  sendSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:send-seat",
    tag: WS_METHODS.projectRoomSendSeat,
  }),
  handoffSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:handoff-seat",
    tag: WS_METHODS.projectRoomHandoffSeat,
  }),
  listWorkflows: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:list-workflows",
    tag: WS_METHODS.projectRoomListWorkflows,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
};

type RoomsByEnvironment = ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;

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

/** The rooms of every machine that has some, over one subscription each. */
const subscribedRoomsAtom = Atom.make((get) => {
  const summaries = new Map<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>();
  for (const environmentId of get(environmentPresentations.serverConfigsAtom).keys()) {
    const result = get(roomsEnvironment.subscribe({ environmentId, input: {} }));
    if (AsyncResult.isSuccess(result) && result.value.rooms.length > 0) {
      summaries.set(environmentId, result.value.rooms);
    }
  }
  return summaries as RoomsByEnvironment;
}).pipe(Atom.withLabel("subscribed-room-summaries-by-environment"));

/** The subscribed rooms that can be opened. */
export const roomSummariesByEnvironmentAtom = createOpenableRoomsAtom({
  roomsAtom: subscribedRoomsAtom,
  threadGoneAtom: environmentThreadShells.threadGoneAtom,
}).pipe(Atom.withLabel("room-summaries-by-environment"));

/** Active rooms' titles by their lead's `${environmentId}:${threadId}`. */
export function roomTitleByLeadKey(rooms: RoomsByEnvironment): ReadonlyMap<string, string> {
  return new Map(
    [...rooms].flatMap(([environmentId, summaries]) =>
      summaries
        .filter(({ room }) => room.archivedAt === null)
        .map(
          ({ room, leadThreadId }) =>
            [scopedThreadKey({ environmentId, threadId: leadThreadId }), room.title] as const,
        ),
    ),
  );
}

/** Whether a thread leads a room, also once that thread is archived or deleted. */
export function useLeadsRoom(ref: ScopedThreadRef | null): boolean {
  return useAtomValue(
    subscribedRoomsAtom,
    (rooms) => ref !== null && roomTitleByLeadKey(rooms).has(scopedThreadKey(ref)),
  );
}

export function readLedRoomTitle(ref: ScopedThreadRef): string | undefined {
  return roomTitleByLeadKey(appAtomRegistry.get(subscribedRoomsAtom)).get(scopedThreadKey(ref));
}
