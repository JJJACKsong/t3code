import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  EnvironmentId,
  AuthOrchestrationOperateScope,
  type AuthSessionState,
  type TaskboardSnapshot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { PrimaryConnectionTarget } from "../connection/model.ts";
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
