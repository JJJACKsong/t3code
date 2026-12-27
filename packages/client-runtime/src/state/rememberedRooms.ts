import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProjectRoomSummary } from "@t3tools/contracts/room";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { isAuthorizationFailure, request, subscribe } from "../rpc/client.ts";
import { runCachePersistence } from "./cachePersistence.ts";
import type { RoomsByEnvironment } from "./openableRooms.ts";
import { persistQuery } from "./queryPersistence.ts";
import { createEnvironmentSubscriptionAtomFamily } from "./runtime.ts";

type Rooms = ReadonlyArray<ProjectRoomSummary>;

const savedRooms = persistQuery(Schema.Array(ProjectRoomSummary));
const SAVED_ROOMS_KEY = "room-summaries";
const NO_ROOMS: Rooms = [];

/** A machine without rooms, or one that keeps them from this device, has none to show. */
const saysNoRooms = (cause: Cause.Cause<unknown>) =>
  Cause.hasDies(cause) || isAuthorizationFailure(cause);

const isArchived = ({ room }: ProjectRoomSummary) => room.archivedAt !== null;

const readArchivedRooms = request(WS_METHODS.projectRoomList, { includeArchived: true }).pipe(
  Effect.map(({ rooms }): Rooms => rooms.filter(isArchived)),
  Effect.catchCauseIf(saysNoRooms, () => Effect.succeed(NO_ROOMS)),
  Effect.retry({ schedule: Schedule.spaced("1 second"), times: 2 }),
  Effect.asSome,
  Effect.orElseSucceed(() => Option.none<Rooms>()),
);

/**
 * Each machine's rooms as it last named them, archived ones included. Only an answer from the
 * connected machine changes them: a dropped connection, a new subscription and a restart all begin
 * with the last answer.
 */
export function createRememberedRoomsAtoms<R, ER>(input: {
  readonly runtime: Atom.AtomRuntime<EnvironmentRegistry | R, ER>;
  readonly environmentIdsAtom: Atom.Atom<Iterable<EnvironmentId>>;
}) {
  // A subscription ends once nobody reads it, and saving runs behind it.
  const lastByEnvironment = new Map<EnvironmentId, Rooms>();

  const subscribeToRooms = (environmentId: EnvironmentId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const unsaved = yield* Queue.sliding<Rooms>(1);
        yield* runCachePersistence(unsaved, (rooms) =>
          savedRooms.save(environmentId, SAVED_ROOMS_KEY, rooms),
        ).pipe(Effect.forkScoped);
        const last = Effect.suspend(() => {
          const known = lastByEnvironment.get(environmentId);
          return known === undefined
            ? savedRooms.load(environmentId, SAVED_ROOMS_KEY).pipe(
                Effect.tap((saved) =>
                  Effect.sync(() => {
                    if (Option.isSome(saved)) lastByEnvironment.set(environmentId, saved.value);
                  }),
                ),
              )
            : Effect.succeedSome(known);
        });
        // The subscription names active rooms only. One that leaves it is looked up among the
        // archived ones before the change is told, or its members would show as threads of their own.
        let archivedReadFor: string | null = null;
        const withArchived = Effect.fnUntraced(function* (active: Rooms) {
          const activeIds = active.map(({ room }) => room.id);
          const readFor = [...activeIds].sort().join();
          let archived = lastByEnvironment.get(environmentId)?.filter(isArchived) ?? NO_ROOMS;
          if (readFor !== archivedReadFor) {
            const read = yield* readArchivedRooms;
            if (Option.isSome(read)) {
              archived = read.value;
              archivedReadFor = readFor;
            }
          }
          return [...active, ...archived.filter(({ room }) => !activeIds.includes(room.id))];
        });
        const live = subscribe(WS_METHODS.projectRoomSubscribe, {}).pipe(
          Stream.mapEffect((event) => withArchived(event.rooms)),
          Stream.catchCause((cause) =>
            saysNoRooms(cause) ? Stream.succeed(NO_ROOMS) : Stream.failCause(cause),
          ),
          Stream.retry(Schedule.spaced("5 seconds")),
          Stream.tap((rooms) =>
            Effect.suspend(() => {
              lastByEnvironment.set(environmentId, rooms);
              return Queue.offer(unsaved, rooms);
            }),
          ),
        );
        return Stream.fromEffect(last).pipe(
          Stream.flatMap(Option.match({ onNone: () => Stream.empty, onSome: Stream.succeed })),
          Stream.concat(live),
        );
      }),
    );

  const subscription = createEnvironmentSubscriptionAtomFamily(input.runtime, {
    label: "remembered-rooms",
    subscribe: (_input: Record<string, never>, environmentId) => subscribeToRooms(environmentId),
    idleTtlMs: 30_000,
  });
  const roomsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) =>
      Option.getOrNull(AsyncResult.value(get(subscription({ environmentId, input: {} })))),
    ),
  );

  const roomsByEnvironmentAtom = Atom.make((get): RoomsByEnvironment => {
    const byEnvironment = new Map<EnvironmentId, Rooms>();
    for (const environmentId of get(input.environmentIdsAtom)) {
      const rooms = get(roomsAtom(environmentId));
      if (rooms !== null && rooms.length > 0) byEnvironment.set(environmentId, rooms);
    }
    return byEnvironment;
  }).pipe(Atom.withLabel("remembered-rooms-by-environment"));

  /** Machines that never named their rooms to this device, so any of their threads may be in one. */
  const unreadEnvironmentIdsAtom = Atom.make(
    (get): ReadonlySet<EnvironmentId> =>
      new Set(
        [...get(input.environmentIdsAtom)].filter(
          (environmentId) => get(roomsAtom(environmentId)) === null,
        ),
      ),
  ).pipe(
    Atom.withEquality<ReadonlySet<EnvironmentId>>(
      (a, b) => a.size === b.size && [...a].every((environmentId) => b.has(environmentId)),
    ),
    Atom.withLabel("remembered-rooms-unread-environments"),
  );

  return { roomsByEnvironmentAtom, unreadEnvironmentIdsAtom };
}
