import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  EnvironmentId,
  AuthOrchestrationOperateScope,
  type AuthSessionState,
  type TaskboardSnapshot,
  type TaskboardDetail,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { AVAILABLE_CONNECTION_STATE, PrimaryConnectionTarget } from "../connection/model.ts";
import * as Supervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import { runAtomCommand } from "../state/runtime.ts";
import { createTaskboardEnvironmentAtoms } from "./index.ts";

vi.mock("../state/session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));
const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState>>(AsyncResult.initial()),
);
const envA = EnvironmentId.make("a");
const envB = EnvironmentId.make("b");
const empty = (revision: number): TaskboardSnapshot => ({
  revision,
  tasks: [],
  repos: [],
  counts: { todo: 0, doing: 0, parked: 0, done: 0, active: 0, all: 0 },
});
it.effect(
  "shares snapshots per environment, keeps environments isolated and authorizes command destinations",
  () =>
    Effect.gen(function* () {
      const states = new Map([
        [envA, yield* SubscriptionRef.make(empty(1))],
        [envB, yield* SubscriptionRef.make(empty(20))],
      ]);
      const calls: string[] = [];
      const supervisors = new Map<EnvironmentId, Supervisor.EnvironmentSupervisor["Service"]>();
      for (const id of [envA, envB]) {
        const session = {
          client: {
            "taskboard.subscribe": () => SubscriptionRef.changes(states.get(id)!),
            "taskboard.delete": () =>
              Effect.gen(function* () {
                calls.push(id);
                yield* SubscriptionRef.update(states.get(id)!, (s) => empty(s.revision + 1));
              }),
          },
        } as unknown as RpcSession.RpcSession;
        supervisors.set(id, {
          target: new PrimaryConnectionTarget({
            environmentId: id,
            label: id,
            httpBaseUrl: "http://localhost",
            wsBaseUrl: "ws://localhost",
          }),
          session: yield* SubscriptionRef.make(Option.some(session)),
        } as Supervisor.EnvironmentSupervisor["Service"]);
      }
      const run: EnvironmentRegistry.EnvironmentRegistry["Service"]["run"] = (id, effect) =>
        Effect.provideService(effect, Supervisor.EnvironmentSupervisor, supervisors.get(id)!);
      const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
        id,
        stream,
      ) => Stream.provideService(stream, Supervisor.EnvironmentSupervisor, supervisors.get(id)!);
      const registryService = {
        run,
        followStream,
      } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
      const runtime = Atom.runtime(
        Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registryService),
      );
      const board = createTaskboardEnvironmentAtoms(runtime);
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      registry.mount(board.snapshot(envA));
      registry.mount(board.snapshot(envB));
      registry.mount(sessions(envA));
      registry.mount(sessions(envB));
      const grant = (allowed: boolean): AuthSessionState => ({
        authenticated: true,
        auth: {
          policy: "remote-reachable",
          bootstrapMethods: [],
          sessionMethods: [],
          sessionCookieName: "test",
        },
        scopes: allowed ? [AuthOrchestrationOperateScope] : [],
        permissions: allowed ? [AuthOrchestrationOperateScope] : [],
      });
      registry.set(sessions(envA), AsyncResult.success(grant(true)));
      registry.set(sessions(envB), AsyncResult.success(grant(false)));
      expect(board.snapshot(envA)).toBe(board.snapshot(envA));
      expect((yield* AtomRegistry.getResult(registry, board.snapshot(envA))).revision).toBe(1);
      expect((yield* AtomRegistry.getResult(registry, board.snapshot(envB))).revision).toBe(20);
      for (const command of [
        board.create,
        board.update,
        board.reorder,
        board.claim,
        board.commit,
        board.note,
        board.park,
        board.close,
        board.reopen,
        board.delete,
      ]) {
        expect(command.requiredScopes()).toEqual([AuthOrchestrationOperateScope]);
        expect(registry.get(command.permissionAtom(envA))).toBe(true);
        expect(registry.get(command.permissionAtom(envB))).toBe(false);
      }
      const options = { reportFailure: false, reportDefect: false };
      const success = yield* Effect.promise(() =>
        runAtomCommand(registry, board.delete, { environmentId: envA, input: { id: 1 } }, options),
      );
      expect(success._tag).toBe("Success");
      const denied = yield* Effect.promise(() =>
        runAtomCommand(registry, board.delete, { environmentId: envB, input: { id: 1 } }, options),
      );
      expect(denied._tag).toBe("Failure");
      expect(calls).toEqual([envA]);
      expect((yield* SubscriptionRef.get(states.get(envA)!)).revision).toBe(2);
      expect((yield* SubscriptionRef.get(states.get(envB)!)).revision).toBe(20);
    }).pipe(Effect.scoped),
);

it.effect(
  "queries peers through the host, refreshes both remote queries after writes, and starts no snapshot stream",
  () =>
    Effect.gen(function* () {
      const refreshedList = yield* Deferred.make<void>();
      const refreshedGet = yield* Deferred.make<void>();
      const targetEnvironmentId = EnvironmentId.make("linked-peer");
      const calls: Array<{ tag: string; input: unknown }> = [];
      let revision = 0;
      const session = {
        client: {
          "taskboard.subscribe": () => {
            return Stream.die("remote queries must not subscribe locally");
          },
          "taskboard.list": (input: unknown) =>
            Effect.gen(function* () {
              calls.push({ tag: "list", input });
              if (revision === 1) yield* Deferred.succeed(refreshedList, undefined);
              return empty(revision);
            }),
          "taskboard.get": (input: unknown) =>
            Effect.gen(function* () {
              calls.push({ tag: "get", input });
              if (revision === 1) yield* Deferred.succeed(refreshedGet, undefined);
              return {} as TaskboardDetail;
            }),
          "taskboard.note": (input: unknown) =>
            Effect.sync(() => {
              calls.push({ tag: "note", input });
              revision += 1;
              return {} as TaskboardDetail;
            }),
        },
      } as unknown as RpcSession.RpcSession;
      const supervisor = {
        target: new PrimaryConnectionTarget({
          environmentId: envA,
          label: "host",
          httpBaseUrl: "http://localhost",
          wsBaseUrl: "ws://localhost",
        }),
        session: yield* SubscriptionRef.make(Option.some(session)),
        state: yield* SubscriptionRef.make({
          ...AVAILABLE_CONNECTION_STATE,
          desired: true,
          network: "online",
          phase: "connected",
          attempt: 1,
          generation: 1,
        }),
      } as Supervisor.EnvironmentSupervisor["Service"];
      const registryService = {
        followStream: (_id, stream) =>
          Stream.provideService(stream, Supervisor.EnvironmentSupervisor, supervisor),
        run: (id, effect) => {
          expect(id).toBe(envA);
          return Effect.provideService(effect, Supervisor.EnvironmentSupervisor, supervisor);
        },
      } as EnvironmentRegistry.EnvironmentRegistry["Service"];
      const runtime = Atom.runtime(
        Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registryService),
      );
      const board = createTaskboardEnvironmentAtoms(runtime);
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const list = board.list({ environmentId: envA, input: { targetEnvironmentId } });
      const get = board.get({ environmentId: envA, input: { id: 1, targetEnvironmentId } });
      registry.mount(list);
      registry.mount(get);
      registry.set(
        sessions(envA),
        AsyncResult.success({
          authenticated: true,
          auth: {
            policy: "remote-reachable",
            bootstrapMethods: [],
            sessionMethods: [],
            sessionCookieName: "test",
          },
          scopes: [AuthOrchestrationOperateScope],
          permissions: [AuthOrchestrationOperateScope],
        }),
      );
      expect((yield* AtomRegistry.getResult(registry, list)).revision).toBe(0);
      yield* AtomRegistry.getResult(registry, get);
      const result = yield* Effect.promise(() =>
        runAtomCommand(
          registry,
          board.note,
          { environmentId: envA, input: { id: 1, message: "step", targetEnvironmentId } },
          { reportFailure: false, reportDefect: false },
        ),
      );
      expect(result._tag).toBe("Success");
      yield* Deferred.await(refreshedList);
      yield* Deferred.await(refreshedGet);
      expect(calls.filter((call) => call.tag === "list")).toHaveLength(2);
      expect(calls.filter((call) => call.tag === "get")).toHaveLength(2);
      expect(
        calls.every(
          (call) =>
            (call.input as { targetEnvironmentId: EnvironmentId }).targetEnvironmentId ===
            targetEnvironmentId,
        ),
      ).toBe(true);
    }).pipe(Effect.scoped),
);
