import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  EnvironmentId,
  AuthOrchestrationReadScope,
  type AuthSessionState,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { PrimaryConnectionTarget } from "../connection/model.ts";
import * as Supervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import * as Persistence from "../platform/persistence.ts";
import { createVcsEnvironmentAtoms } from "./vcs.ts";
import * as VcsStatuses from "./vcsStatuses.ts";
import { runAtomCommand } from "./runtime.ts";

vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));
const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState>>(AsyncResult.initial()),
);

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
    const runtime = Atom.runtime(
      Layer.mergeAll(
        Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, service),
        Layer.mock(Persistence.EnvironmentCacheStore)({}),
        Layer.mock(VcsStatuses.VcsStatuses)({}),
      ),
    );
    const vcs = createVcsEnvironmentAtoms(runtime);
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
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
    registry.mount(sessions(environmentId));
    registry.set(sessions(environmentId), AsyncResult.success(grant(true)));
    expect(calls).toEqual([]);
    expect(vcs.head.requiredScopes()).toEqual([AuthOrchestrationReadScope]);
    const target = { environmentId, input: { cwd: "/repo" } };
    const first = yield* vcs.head.run(registry, target);
    expect(first).toEqual({ commitSha: "first" });
    commitSha = "second";
    expect(yield* vcs.head.run(registry, target)).toEqual({ commitSha: "second" });
    registry.set(sessions(environmentId), AsyncResult.success(grant(false)));
    expect(
      (yield* Effect.promise(() =>
        runAtomCommand(registry, vcs.head, target, { reportFailure: false, reportDefect: false }),
      ))._tag,
    ).toBe("Failure");
    expect(calls).toEqual(["/repo", "/repo"]);
  }).pipe(Effect.scoped),
);
