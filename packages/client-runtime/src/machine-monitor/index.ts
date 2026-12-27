import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthAccessReadScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { offersLinkedEnvironments } from "../linkRequest.ts";
import { createEnvironmentRpcQueryAtomFamily, executeAtomQuery } from "../state/runtime.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "../state/session.ts";
import type { FleetCache, SnapshotStorage } from "./cache.ts";
import type { Host } from "./targets.ts";
import { readLegacy, watchFleet, type MachineRow } from "./monitor.ts";
export type { MachineRow, SnapshotStorage };
export { persistedSnapshot } from "./cache.ts";
export * from "./presentation.ts";

/** What is known of the machines, or null while nobody has looked. */
type Machines = readonly MachineRow[] | null;

/** Stands in for the monitor while its page is covered or hidden. */
export const idleMachines = Atom.make<Machines>(null);

export function createMachineMonitorAtom<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  presentations: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>,
  catalogState: Atom.Atom<{ readonly isReady: boolean }>,
  cache: FleetCache,
) {
  const sessions = createEnvironmentSessionAtoms(runtime);
  const config = { idleTtlMs: 0, staleTimeMs: 0 };
  const local = createEnvironmentRpcQueryAtomFamily(runtime, {
    ...config,
    label: "machines:local",
    tag: WS_METHODS.machineSnapshot,
  });
  const peers = createEnvironmentRpcQueryAtomFamily(runtime, {
    ...config,
    label: "machines:targets",
    tag: WS_METHODS.machineTargets,
  });
  const remote = createEnvironmentRpcQueryAtomFamily(runtime, {
    ...config,
    label: "machines:peer",
    tag: WS_METHODS.machinePeerSnapshot,
  });
  const legacy = createEnvironmentRpcQueryAtomFamily(runtime, {
    ...config,
    label: "machines:legacy",
    tag: WS_METHODS.serverGetHostResources,
  });
  const names = createEnvironmentRpcQueryAtomFamily(runtime, {
    ...config,
    label: "machines:names",
    tag: WS_METHODS.peerLinksNames,
  });
  const catalog = Atom.make((get) =>
    !get(catalogState).isReady
      ? null
      : JSON.stringify(
          [...get(presentations)].map(([id, env]): Host => {
            const descriptor = env.serverConfig?.environment;
            const connected =
              env.connection.phase === "connected" && env.entry.enabled && !!descriptor;
            const session = connected
              ? AsyncResult.getOrElse(get(sessions.sessionStateAtom(id)), () => null)
              : null;
            return {
              id,
              label: env.entry.target.label,
              enabled: env.entry.enabled,
              connected,
              monitor: descriptor?.capabilities.machineMonitor === true,
              legacy: descriptor?.capabilities.hostPressure === true,
              denied:
                connected &&
                (sessionDeniesScope(get(sessions.sessionStateAtom(id)), AuthAccessReadScope) ||
                  env.serverConfig?.managedPolicy?.limits?.linkedEnvironments === false),
              discover:
                !!session &&
                sessionGrantsScope(session, AuthAccessReadScope) &&
                offersLinkedEnvironments(env.serverConfig),
            };
          }),
        ),
  );

  return Atom.make((get): Machines => {
    const serialized = get(catalog);
    if (serialized === null) return null;
    const hosts = JSON.parse(serialized) as Host[];
    const read = async <A, Err>(
      atom: Atom.Atom<AsyncResult.AsyncResult<A, Err>>,
      signal: AbortSignal,
    ) => {
      const result = await executeAtomQuery(get.registry, atom, {
        refresh: true,
        reportFailure: false,
        signal,
      });
      return result._tag === "Success" ? result.value : null;
    };
    get.addFinalizer(
      watchFleet(
        hosts,
        cache,
        {
          discover: async (host, signal) => {
            const target = { environmentId: host.id, input: {} };
            if (host.monitor) return read(peers(target), signal);
            const list = await read(names(target), signal);
            return (
              list?.links.map(({ environmentId, label }) => ({
                environmentId,
                label,
                expired: false,
              })) ?? null
            );
          },
          query: async (host, id, signal) => {
            const environmentId = host.id;
            const target = { environmentId, input: {} };
            if (id !== environmentId)
              return (
                (await read(remote({ environmentId, input: { environmentId: id } }), signal)) ?? {
                  status: "offline",
                }
              );
            if (!host.monitor) return readLegacy(host, () => read(legacy(target), signal));
            const snapshot = await read(local(target), signal);
            return snapshot ? { status: "online", snapshot } : { status: "offline" };
          },
        },
        (rows) => get.setSelf(rows),
      ),
    );
    return null;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel("machines:visible"));
}
