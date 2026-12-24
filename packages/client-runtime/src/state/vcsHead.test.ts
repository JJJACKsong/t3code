import { expect, it } from "@effect/vitest";
import { createEnvironmentSessionAtoms } from "./session.ts";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationReadScope, type AuthSessionState } from "@t3tools/contracts/auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { PrimaryConnectionTarget } from "../connection/model.ts";
import * as Supervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import { createVcsHeadCommand } from "./vcs.ts";
import { runAtomCommand } from "./runtime.ts";

it.effect("reads the current head only when invoked and checks the host read grant", () =>
  Effect.gen(function* () {
    const environmentId = EnvironmentId.make("host");
    const calls: string[] = [];
    let commitSha = "first";
    const session = {
      client: {
        "vcs.head": ({ cwd }: { cwd: string }) =>
          Effect.sync(() => {
            calls.push(cwd);
            return { commitSha };
          }),
      },
    } as unknown as RpcSession.RpcSession;
    const supervisor = {
      target: new PrimaryConnectionTarget({
        environmentId,
        label: "host",
        httpBaseUrl: "http://localhost",
        wsBaseUrl: "ws://localhost",
      }),
      session: yield* SubscriptionRef.make(Option.some(session)),
    } as Supervisor.EnvironmentSupervisor["Service"];
    const service = {
      run: (_id, effect) =>
        Effect.provideService(effect, Supervisor.EnvironmentSupervisor, supervisor),
    } as EnvironmentRegistry.EnvironmentRegistry["Service"];
    const runtime = Atom.runtime(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, service));
    const head = createVcsHeadCommand(runtime);
    const sessions = createEnvironmentSessionAtoms(runtime).sessionStateAtom;
    const grant = (allowed: boolean): AuthSessionState => ({
      authenticated: true,
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "test",
      },
      scopes: allowed ? [AuthOrchestrationReadScope] : [],
      permissions: allowed ? [AuthOrchestrationReadScope] : [],
    });
    const createRegistry = (allowed: boolean) =>
      AtomRegistry.make({
        initialValues: [
          Atom.initialValue(sessions(environmentId), AsyncResult.success(grant(allowed)), {
            skipInitialRun: true,
          }),
        ],
      });
    const registry = createRegistry(true);
    const denied = createRegistry(false);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        registry.dispose();
        denied.dispose();
      }),
    );
    expect(calls).toEqual([]);
    expect(head.requiredScopes()).toEqual([AuthOrchestrationReadScope]);
    const target = { environmentId, input: { cwd: "/repo" } };
    const first = yield* head.run(registry, target);
    expect(first).toEqual({ commitSha: "first" });
    commitSha = "second";
    expect(yield* head.run(registry, target)).toEqual({ commitSha: "second" });
    expect(
      (yield* Effect.promise(() =>
        runAtomCommand(denied, head, target, { reportFailure: false, reportDefect: false }),
      ))._tag,
    ).toBe("Failure");
    expect(calls).toEqual(["/repo", "/repo"]);
  }).pipe(Effect.scoped),
);
