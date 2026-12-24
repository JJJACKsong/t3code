import { expect, it } from "@effect/vitest";
import { createEnvironmentSessionAtoms } from "../state/session.ts";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationOperateScope, type AuthSessionState } from "@t3tools/contracts/auth";
import type { CanvasSnapshot, CanvasDetail } from "@t3tools/contracts/canvas";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { AVAILABLE_CONNECTION_STATE, PrimaryConnectionTarget } from "../connection/model.ts";
import * as Supervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import { runAtomCommand } from "../state/runtime.ts";
import { createCanvasEnvironmentAtoms } from "./index.ts";

const envA = EnvironmentId.make("a");
const envB = EnvironmentId.make("b");
const empty = (revision: number): CanvasSnapshot => ({
  revision,
  canvases: [],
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
            "canvas.subscribe": () => SubscriptionRef.changes(states.get(id)!),
            "canvas.get": () =>
              SubscriptionRef.get(states.get(id)!).pipe(
                Effect.map((state): CanvasDetail => ({
                  canvas: {
                    id: 1,
                    title: `${id}:${state.revision}`,
                    description: "",
                    viewport: { x: 0, y: 0, zoom: 1 },
                    createdAt: "now",
                    updatedAt: "now",
                  },
                  nodes: [],
                  edges: [],
                  revision: state.revision,
                  markdown: "",
                })),
              ),
            "canvas.delete": () =>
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
          state: yield* SubscriptionRef.make({
            ...AVAILABLE_CONNECTION_STATE,
            phase: "connected" as const,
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
      const board = createCanvasEnvironmentAtoms(runtime);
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
      const sessions = createEnvironmentSessionAtoms(runtime).sessionStateAtom;
      const registry = AtomRegistry.make({
        initialValues: [
          Atom.initialValue(sessions(envA), AsyncResult.success(grant(true)), {
            skipInitialRun: true,
          }),
          Atom.initialValue(sessions(envB), AsyncResult.success(grant(false)), {
            skipInitialRun: true,
          }),
        ],
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      registry.mount(board.snapshot(envA));
      registry.mount(board.snapshot(envB));
      registry.mount(sessions(envA));
      registry.mount(sessions(envB));
      expect(board.snapshot(envA)).toBe(board.snapshot(envA));
      expect((yield* AtomRegistry.getResult(registry, board.snapshot(envA))).revision).toBe(1);
      expect((yield* AtomRegistry.getResult(registry, board.snapshot(envB))).revision).toBe(20);
      for (const command of [
        board.create,
        board.update,
        board.upsertNode,
        board.moveNodes,
        board.deleteNodes,
        board.upsertEdge,
        board.deleteEdges,
        board.layout,
        board.batchMutate,
        board.delete,
      ]) {
        expect(command.requiredScopes()).toEqual([AuthOrchestrationOperateScope]);
        expect(registry.get(command.permissionAtom(envA))).toBe(true);
        expect(registry.get(command.permissionAtom(envB))).toBe(false);
      }
      const getA = board.get({ environmentId: envA, input: { id: 1 } });
      const getB = board.get({ environmentId: envB, input: { id: 1 } });
      registry.mount(getA);
      registry.mount(getB);
      expect((yield* AtomRegistry.getResult(registry, getA)).revision).toBe(1);
      expect((yield* AtomRegistry.getResult(registry, getB)).revision).toBe(20);
      const refreshed = yield* AtomRegistry.toStreamResult(registry, getA).pipe(
        Stream.filter((d) => d.revision === 2),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      const options = { reportFailure: false, reportDefect: false };
      const success = yield* Effect.promise(() =>
        runAtomCommand(registry, board.delete, { environmentId: envA, input: { id: 1 } }, options),
      );
      expect(success._tag).toBe("Success");
      const denied = yield* Effect.promise(() =>
        runAtomCommand(registry, board.delete, { environmentId: envB, input: { id: 1 } }, options),
      );
      expect(denied._tag).toBe("Failure");
      expect((yield* Fiber.join(refreshed))[0]?.canvas.title).toBe("a:2");
      expect((yield* AtomRegistry.getResult(registry, getB)).revision).toBe(20);
      expect(calls).toEqual([envA]);
      expect((yield* SubscriptionRef.get(states.get(envA)!)).revision).toBe(2);
      expect((yield* SubscriptionRef.get(states.get(envB)!)).revision).toBe(20);
    }).pipe(Effect.scoped),
);
