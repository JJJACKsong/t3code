import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import { EnvironmentQueryStore } from "./queryPersistence.ts";
import { createRememberedRoomsAtoms } from "./rememberedRooms.ts";

const environmentId = EnvironmentId.make("host");
const TIME = "2026-01-01T00:00:00.000Z";
const room = {
  room: {
    id: "room-1",
    projectId: "project-1",
    title: "Release",
    leadSeatId: "seat-1",
    leadThreadId: "lead",
    directoryVersion: 1,
    ownerLastReadSeq: 0,
    whiteboard: "",
    rules: "",
    wakePolicy: "human_only",
    hopBudgetPerHumanTurn: 1,
    hopsUsedSinceHuman: 0,
    pausedAt: null,
    createdAt: TIME,
    updatedAt: TIME,
    archivedAt: null,
  },
  seatCount: 1,
  workingCount: 0,
  attentionCount: 0,
  ownerUnreadCount: 0,
  latestSeq: 0,
  leadThreadId: ThreadId.make("lead"),
  seatThreadIds: [ThreadId.make("lead")],
} as unknown as ProjectRoomSummary;
const inArchive: ProjectRoomSummary = { ...room, room: { ...room.room, archivedAt: TIME } };

/** One machine, and what this device keeps on disk about it. */
const makeMachine = Effect.fn("TestRooms.makeMachine")(function* () {
  const clock = yield* Clock.Clock;
  const answers = yield* Queue.unbounded<ReadonlyArray<ProjectRoomSummary>>();
  const session = yield* SubscriptionRef.make<Option.Option<RpcSession>>(Option.none());
  const disk = new Map<string, string>();
  const lists = yield* Queue.unbounded<ReadonlyArray<ProjectRoomSummary> | "fails">();
  const openSession = (stream: Stream.Stream<unknown, unknown>) =>
    SubscriptionRef.set(
      session,
      Option.some({
        client: {
          [WS_METHODS.projectRoomSubscribe]: () => stream,
          [WS_METHODS.projectRoomList]: () =>
            Queue.take(lists).pipe(
              Effect.flatMap((rooms) =>
                rooms === "fails" ? Effect.fail("busy") : Effect.succeed({ rooms }),
              ),
            ),
        },
      } as unknown as RpcSession),
    );
  const supervisor = {
    target: { environmentId },
    session,
  } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  const registry = {
    followStream: <A, E>(
      _environmentId: EnvironmentId,
      stream: Stream.Stream<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
    ) => Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
  const services = Layer.mergeAll(
    Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry),
    Layer.succeed(Clock.Clock, clock),
    Layer.succeed(EnvironmentQueryStore, {
      load: (_environmentId, key) => Effect.sync(() => Option.fromUndefinedOr(disk.get(key))),
      save: (_environmentId, key, payload) => Effect.sync(() => void disk.set(key, payload)),
    }),
  );
  return {
    connect: openSession(
      Stream.fromQueue(answers).pipe(
        Stream.map((rooms) => ({ type: "snapshot", rooms, detail: null })),
      ),
    ),
    connectWithoutRooms: openSession(Stream.die("Unknown request tag")),
    disconnect: SubscriptionRef.set(session, Option.none()),
    answer: (rooms: ReadonlyArray<ProjectRoomSummary>) => Queue.offer(answers, rooms),
    /** Answers the next time the app asks for every room, archived ones too. */
    list: (rooms: ReadonlyArray<ProjectRoomSummary> | "fails") => Queue.offer(lists, rooms),
    /** What the app does when it starts: nothing but the disk is left of before. */
    startApp: Effect.sync(() => {
      const atoms = createRememberedRoomsAtoms({
        runtime: Atom.runtime(services),
        environmentIdsAtom: Atom.make([environmentId]),
      });
      /** Home comes on screen; leaving it for long drops every subscription. */
      const openHome = () => {
        const reader = AtomRegistry.make();
        reader.mount(atoms.roomsByEnvironmentAtom);
        reader.mount(atoms.unreadEnvironmentIdsAtom);
        return {
          leave: () => reader.dispose(),
          read: () => ({
            titles: reader
              .get(atoms.roomsByEnvironmentAtom)
              .get(environmentId)
              ?.map(({ room }) => room.title),
            archived: reader
              .get(atoms.roomsByEnvironmentAtom)
              .get(environmentId)
              ?.some(({ room }) => room.archivedAt !== null),
            unread: reader.get(atoms.unreadEnvironmentIdsAtom).has(environmentId),
          }),
        };
      };
      return { openHome };
    }),
  };
});

const named = { titles: ["Release"], archived: false, unread: false };
const putAway = { ...named, archived: true };
const none = { titles: undefined, archived: undefined, unread: false };
const unread = { ...none, unread: true };

describe("remembered rooms", () => {
  it.effect("stay through a lost connection until the connected machine drops them", () =>
    Effect.gen(function* () {
      const machine = yield* makeMachine();
      let home = (yield* machine.startApp).openHome();
      const read = Effect.suspend(() =>
        TestClock.adjust("1 second").pipe(Effect.map(() => home.read())),
      );
      yield* machine.connect;
      yield* machine.list([room]);
      yield* machine.answer([room]);
      expect(yield* read).toEqual(named);

      yield* machine.disconnect;
      expect(yield* read).toEqual(named);
      home.leave();
      home = (yield* machine.startApp).openHome();
      expect(yield* read).toEqual(named);

      yield* machine.connect;
      expect(yield* read).toEqual(named);
      yield* machine.list([]);
      yield* machine.answer([]);
      expect(yield* read).toEqual(none);
      home.leave();
    }),
  );

  it.effect("go from active to archived and back without ever being gone", () =>
    Effect.gen(function* () {
      const machine = yield* makeMachine();
      const app = yield* machine.startApp;
      let home = app.openHome();
      const read = Effect.suspend(() =>
        TestClock.adjust("1 second").pipe(Effect.map(() => home.read())),
      );
      yield* machine.connect;
      yield* machine.list([room]);
      yield* machine.answer([room]);
      expect(yield* read).toEqual(named);

      yield* machine.answer([]);
      expect(yield* read).toEqual(named);
      yield* machine.list("fails");
      yield* machine.list([inArchive]);
      yield* read;
      expect(yield* read).toEqual(putAway);

      yield* TestClock.adjust("10 seconds");
      home.leave();
      yield* machine.disconnect;
      home = (yield* machine.startApp).openHome();
      expect(yield* read).toEqual(putAway);

      yield* machine.connect;
      yield* machine.answer([room]);
      yield* machine.list("fails");
      yield* machine.list("fails");
      yield* machine.list("fails");
      yield* read;
      yield* read;
      expect(yield* read).toEqual(named);
      home.leave();
    }),
  );

  it.effect("outlast the subscription Home drops while another page covers it", () =>
    Effect.gen(function* () {
      const machine = yield* makeMachine();
      const app = yield* machine.startApp;
      yield* machine.connect;
      yield* machine.list([room]);
      yield* machine.answer([room]);
      const before = app.openHome();
      yield* TestClock.adjust("100 millis");
      expect(before.read()).toEqual(named);
      yield* machine.disconnect;
      before.leave();
      const after = app.openHome();
      yield* TestClock.adjust("100 millis");
      expect(after.read()).toEqual(named);
      after.leave();
    }),
  );

  it.effect("are unread until a machine that was never reached answers", () =>
    Effect.gen(function* () {
      const machine = yield* makeMachine();
      const home = (yield* machine.startApp).openHome();
      const read = TestClock.adjust("1 second").pipe(Effect.map(() => home.read()));
      expect(yield* read).toEqual(unread);
      yield* machine.connect;
      expect(yield* read).toEqual(unread);
      yield* machine.connectWithoutRooms;
      expect(yield* read).toEqual(none);
      home.leave();
    }),
  );
});
