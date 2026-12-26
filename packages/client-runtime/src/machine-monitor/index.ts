// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- The atom owns the visible page's cancellable refresh timers.
import { EnvironmentId, NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import { AuthAccessReadScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import {
  MachineSnapshot,
  type MachineResult,
  type MachineTarget,
} from "@t3tools/contracts/machineMonitor";
import type { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { offersLinkedEnvironments } from "../linkRequest.ts";
import { createEnvironmentRpcQueryAtomFamily, executeAtomQuery } from "../state/runtime.ts";
import { createEnvironmentSessionAtoms } from "../state/session.ts";
import { fleetTargets, retryDelay, routesFor, type Host, type Target } from "./targets.ts";
export * from "./presentation.ts";

export interface MachineRow extends Target {
  status: MachineResult["status"] | "loading" | "disabled" | "legacy";
  sample?: MachineSnapshot | undefined;
  basic?: HostResourcesSnapshot | undefined;
  source?: Host | undefined;
}
export interface SnapshotStorage {
  read: () => Promise<string | null>;
  save: (data: string) => Promise<void>;
}
const SavedSnapshot = Schema.Struct({
  sample: MachineSnapshot,
  via: Schema.NullOr(EnvironmentId),
  linkedAt: Schema.NullOr(NonNegativeInt),
  receivedAt: NonNegativeInt,
});
const saved = Schema.fromJsonString(Schema.Array(SavedSnapshot).check(Schema.isMaxLength(128)));
const decode = Schema.decodeUnknownOption(saved);
export function persistedSnapshot(data: MachineSnapshot): MachineSnapshot {
  return { ...data, recent: [], day: [], runtime: { ...data.runtime, providers: [] } };
}
export const idleMachines = Atom.make<readonly MachineRow[]>([]);

export function createMachineMonitorAtom<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  presentations: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>,
  storage: SnapshotStorage,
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
    JSON.stringify(
      [...get(presentations)].map(([id, env]): Host => {
        const descriptor = env.serverConfig?.environment;
        const connected = env.connection.phase === "connected" && env.entry.enabled;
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
          discover:
            !!session &&
            sessionGrantsScope(session, AuthAccessReadScope) &&
            offersLinkedEnvironments(env.serverConfig),
        };
      }),
    ),
  );
  const last = new Map<EnvironmentId, typeof SavedSnapshot.Type>();
  let lastWrite = 0;
  return Atom.make((get): readonly MachineRow[] => {
    const hosts = JSON.parse(get(catalog)) as Host[];

    const lists = new Map<EnvironmentId, readonly MachineTarget[]>();
    const linkedAt = (via: EnvironmentId, id: EnvironmentId) =>
      lists.get(via)?.find((link) => link.environmentId === id && !link.expired)?.linkedAt ?? null;
    const previous = (target: Target) => {
      const entry = last.get(target.id);
      if (!entry || target.expired || Date.now() - entry.receivedAt > 7 * 86400000)
        return undefined;
      if (entry.via === null) return target.direct ? entry.sample : undefined;
      return entry.linkedAt !== null && entry.linkedAt === linkedAt(entry.via, target.id)
        ? entry.sample
        : undefined;
    };
    const rows = new Map<EnvironmentId, MachineRow>();
    const controller = new AbortController();
    const { signal } = controller;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const queued: Array<() => Promise<void>> = [];
    let active = 0;
    let pendingWrite = false;
    const pump = () => {
      while (!signal.aborted && active < 4 && queued.length) {
        const next = queued.shift()!;
        active++;
        void next().finally(() => {
          active--;
          if (!active && !queued.length && pendingWrite) persist();
          pump();
        });
      }
    };
    const enqueue = (work: () => Promise<void>) => {
      queued.push(work);
      pump();
    };
    get.addFinalizer(() => {
      if (pendingWrite) persist();
      controller.abort();
      for (const timer of timers) clearTimeout(timer);
    });
    const publish = () => {
      if (!signal.aborted) get.setSelf([...rows.values()].map((row) => ({ ...row })));
    };
    const read = async <A, Err>(atom: Atom.Atom<AsyncResult.AsyncResult<A, Err>>) => {
      const request = new AbortController();
      const abort = () => request.abort();
      signal.addEventListener("abort", abort);
      const timer = setTimeout(abort, 10000);
      try {
        const result = await executeAtomQuery(get.registry, atom, {
          refresh: true,
          reportFailure: false,
          signal: request.signal,
        });

        return result._tag === "Success" ? result.value : null;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
    };
    const persist = (force = false) => {
      if (!force && Date.now() - lastWrite < 300000) return;
      pendingWrite = false;
      lastWrite = Date.now();
      const data = [...last.values()]
        .slice(-128)
        .map((entry) => ({ ...entry, sample: persistedSnapshot(entry.sample) }));
      void storage.save(JSON.stringify(data)).catch(() => undefined);
    };
    const poll = async (id: EnvironmentId, failures = 0) => {
      const held = rows.get(id);
      if (!held || signal.aborted) return;
      const row = { ...held };
      const routes = routesFor(row);
      if (!routes.length) {
        row.status =
          row.direct?.enabled === false
            ? "disabled"
            : row.expired
              ? "expired"
              : row.via.length
                ? "unsupported"
                : "offline";
        rows.set(id, row);
        publish();
        return;
      }
      row.status = "offline";
      for (const route of routes) {
        const environmentId = route.id;
        const target = { environmentId, input: {} };
        row.source = route;
        if (route === row.direct && !route.monitor) {
          row.basic = route.legacy ? ((await read(legacy(target))) ?? undefined) : undefined;
          row.status = row.basic ? "legacy" : "unsupported";
          if (row.basic) row.sample = undefined;
          break;
        }
        const snapshot = route === row.direct ? await read(local(target)) : null;
        const result =
          route === row.direct
            ? null
            : await read(remote({ environmentId, input: { environmentId: id } }));
        if (signal.aborted) return;
        const sample = snapshot ?? (result?.status === "online" ? result.snapshot : null);
        if (sample && sample.environmentId === id) {
          row.sample = sample;
          row.status = "online";
          if (last.size >= 128 && !last.has(id)) {
            const oldest = last.keys().next();
            if (!oldest.done) last.delete(oldest.value);
          }
          last.set(id, {
            sample,
            via: route === row.direct ? null : route.id,
            linkedAt: linkedAt(route.id, id),
            receivedAt: Date.now(),
          });
          pendingWrite = true;
          break;
        }
        if (result && result.status !== "online") {
          row.status = result.status;
          if (row.status === "forbidden" || row.status === "expired") {
            row.sample = undefined;
            if (last.delete(id)) persist(true);
            continue;
          }
        }
      }
      if (signal.aborted) return;
      const newRoute = held.via.some((route) => route.monitor && !routes.includes(route));
      Object.assign(held, {
        sample: row.sample,
        status: row.status,
        source: row.source,
        basic: row.basic,
      });
      publish();
      if (newRoute && row.status !== "online" && !row.direct?.connected) {
        enqueue(() => poll(id, failures));
        return;
      }
      if (row.status === "unsupported" || row.status === "expired" || row.status === "forbidden")
        return;
      const count = row.status === "offline" ? failures + 1 : 0;
      const timer = setTimeout(() => {
        timers.delete(timer);
        enqueue(() => poll(id, count));
      }, retryDelay(count));
      timers.add(timer);
    };
    const sync = () => {
      for (const target of fleetTargets(hosts, lists)) {
        const existing = rows.get(target.id);
        if (existing) {
          const retry = !routesFor(existing).length && routesFor(target).length;
          Object.assign(existing, target);
          if (!existing.sample) existing.sample = previous(target);
          if (retry) enqueue(() => poll(target.id));
          continue;
        }
        rows.set(target.id, {
          ...target,
          status: "loading",
          sample: previous(target),
        });
        enqueue(() => poll(target.id));
      }
      publish();
    };
    const discover = async (host: Host) => {
      const target = { environmentId: host.id, input: {} };
      const links = host.monitor
        ? await read(peers(target))
        : (await read(names(target)))?.links.map((link) => ({ ...link, expired: false }));
      if (signal.aborted || !links) return;
      lists.set(host.id, links);
      sync();
    };
    const start = async () => {
      const decoded = decode(await storage.read().catch(() => null));
      if (signal.aborted) return;
      if (decoded._tag === "Some")
        for (const entry of decoded.value) {
          if (Date.now() - entry.receivedAt < 7 * 86400000 && !last.has(entry.sample.environmentId))
            last.set(entry.sample.environmentId, entry);
        }
      sync();
      for (const host of hosts) if (host.discover) enqueue(() => discover(host));
    };
    void start();
    return [];
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel("machines:visible"));
}
