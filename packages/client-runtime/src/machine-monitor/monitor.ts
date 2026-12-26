// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- The page's atom cancels the timers when its last viewer leaves.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MachineResult,
  MachineTarget,
  MachineSnapshot,
} from "@t3tools/contracts/machineMonitor";
import type { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import type { FleetCache } from "./cache.ts";
import { fleetTargets, routesFor, retryDelay, type Host, type Target } from "./targets.ts";

export interface MachineRow extends Target {
  status: MachineResult["status"] | "loading" | "disabled" | "legacy";
  sample?: MachineSnapshot | undefined;
  basic?: HostResourcesSnapshot | undefined;
  source?: Host | undefined;
}
type Reading = MachineResult | { status: "legacy"; basic: HostResourcesSnapshot };
export async function readLegacy(
  host: Host,
  read: () => Promise<HostResourcesSnapshot | null>,
): Promise<Reading> {
  if (!host.legacy) return { status: "unsupported" };
  const basic = await read();
  return basic ? { status: "legacy", basic } : { status: "offline" };
}
export interface MonitorApi {
  discover: (host: Host, signal: AbortSignal) => Promise<readonly MachineTarget[] | null>;
  query: (host: Host, id: EnvironmentId, signal: AbortSignal) => Promise<Reading>;
}
type Timer = ReturnType<typeof setTimeout>;
interface ProbeState {
  order: number;
  failures: number;
  retryAt: number;
  failedPaths: Set<string>;
}
// Keep scheduling state across page visibility changes, without persisting it as a health signal.
const schedules = new WeakMap<
  FleetCache,
  { sequence: number; probes: Map<EnvironmentId, ProbeState> }
>();
interface Device {
  probe: ProbeState;
  row: MachineRow;
  attempted: Set<string>;
  terminal: Map<string, "unsupported" | "expired" | "forbidden">;
  running: boolean;
  timer: Timer | undefined;
}
type Job = () => Promise<void>;

function lane(limit: number, signal: AbortSignal) {
  const pending: Job[] = [];
  let active = 0;
  const pump = () => {
    while (!signal.aborted && active < limit && pending.length) {
      const job = pending.shift()!;
      active++;
      void job().finally(() => {
        active--;
        pump();
      });
    }
  };
  return (job: Job) => {
    pending.push(job);
    pump();
  };
}

export function watchFleet(
  hosts: readonly Host[],
  cache: FleetCache,
  api: MonitorApi,
  emit: (rows: readonly MachineRow[]) => void,
) {
  const scheduleState = schedules.get(cache) ?? {
    sequence: 0,
    probes: new Map<EnvironmentId, ProbeState>(),
  };
  schedules.set(cache, scheduleState);
  const { probes } = scheduleState;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const timers = new Set<Timer>();
  const devices = new Map<EnvironmentId, Device>();
  const confirmed = new Set<EnvironmentId>();
  const requests = new Set<AbortController>();
  const direct = lane(2, signal),
    newDirect = lane(2, signal),
    healthy = lane(2, signal),
    restoring = lane(3, signal),
    fresh = lane(3, signal),
    retries = lane(1, signal),
    discovery = lane(2, signal);
  const later = (fn: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
    return timer;
  };
  const publish = () => {
    if (!signal.aborted) emit([...devices.values()].map((d) => ({ ...d.row })));
  };
  const bounded = async <T>(
    work: (abort: AbortSignal) => Promise<T>,
    ms: number,
  ): Promise<T | null> => {
    const child = new AbortController();
    const abort = () => child.abort();
    requests.add(child);
    const timer = setTimeout(abort, ms);
    try {
      const cancelled = new Promise<null>((resolve) =>
        child.signal.addEventListener("abort", () => resolve(null), { once: true }),
      );
      return await Promise.race([work(child.signal), cancelled]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      requests.delete(child);
    }
  };
  const linkedAt = (host: Host, id: EnvironmentId) =>
    cache.directory.get(host.id)?.find((p) => p.environmentId === id)?.linkedAt ?? null;
  const pathKey = (host: Host, id: EnvironmentId) => JSON.stringify([host.id, linkedAt(host, id)]);
  const paths = (device: Device) =>
    routesFor(device.row).filter((host) => host.id === device.row.id || confirmed.has(host.id));
  const available = (device: Device) =>
    paths(device).filter((host) => !device.terminal.has(pathKey(host, device.row.id)));
  const unavailableStatus = (device: Device): MachineRow["status"] => {
    const { row } = device;
    const statuses = paths(device).map((host) => device.terminal.get(pathKey(host, row.id)));
    if (!statuses.length) {
      if (row.direct?.enabled === false) return "disabled";
      if (row.expired) return "expired";
      return row.via.some((h) => confirmed.has(h.id) && !h.monitor) ? "unsupported" : "offline";
    }
    if (statuses.includes(undefined)) return "offline";
    if (statuses.includes("forbidden")) return "forbidden";
    return statuses.includes("expired") ? "expired" : "unsupported";
  };
  const untried = (device: Device) =>
    available(device).some((host) => !device.attempted.has(pathKey(host, device.row.id)));
  const current = (device: Device) => !signal.aborted && devices.get(device.row.id) === device;
  let writeTimer: Timer | undefined;
  const persistSoon = () => {
    if (writeTimer !== undefined) return;
    writeTimer = later(() => {
      writeTimer = undefined;
      void cache.flush();
    }, 500);
  };
  const schedule = (device: Device) => {
    if (device.running || !current(device)) return;
    const { row } = device;
    if (device.timer !== undefined) {
      clearTimeout(device.timer);
      timers.delete(device.timer);
      device.timer = undefined;
    }
    const { probe } = device;
    const retry =
      probe.failures > 0 &&
      available(device).every((host) => probe.failedPaths.has(pathKey(host, row.id)));
    const wait = probe.retryAt - Date.now();
    if (retry && wait > 0) {
      row.status = "offline";
      device.timer = later(() => schedule(device), wait);
      return;
    }
    const currentReading = row.status === "online" || row.status === "legacy";
    const queue = retry
      ? retries
      : currentReading
        ? row.direct?.connected
          ? direct
          : healthy
        : row.sample || row.basic
          ? restoring
          : row.direct?.connected
            ? newDirect
            : fresh;
    device.running = true;
    queue(async () => {
      if (!current(device)) return;
      const { id } = row;
      probe.order = ++scheduleState.sequence;
      const deadline = Date.now() + (queue === restoring ? 4500 : 10000);
      const tried = new Set<string>();
      let succeeded = false;
      while (current(device)) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        const routes = available(device).filter((host) => {
          const key = pathKey(host, id);
          return !tried.has(key) && !(probe.retryAt > Date.now() && probe.failedPaths.has(key));
        });
        const rank = (h: Host) =>
          !probe.failures && h.id === row.source?.id
            ? 0
            : !device.attempted.has(pathKey(h, id))
              ? 1
              : 2;
        const host = routes.sort((a, b) => rank(a) - rank(b))[0];
        if (!host) break;
        const key = pathKey(host, id);
        tried.add(key);
        device.attempted.add(key);
        const budget = Math.min(
          remaining,
          queue === fresh || queue === newDirect ? 5000 : 10000,
          Math.max(1500, Math.floor(remaining / routes.length)),
        );
        const result = await bounded((abort) => api.query(host, id, abort), budget);
        if (!current(device)) return;
        if (!paths(device).includes(host) || key !== pathKey(host, id)) continue;
        if (!result || result.status === "offline") continue;
        if (result.status === "online" || result.status === "legacy") {
          if (result.status === "online" && result.snapshot.environmentId !== id) continue;
          row.sample = result.status === "online" ? result.snapshot : undefined;
          row.basic = result.status === "legacy" ? result.basic : undefined;
          row.status = result.status;
          row.source = host;
          cache.remember({
            id,
            via: id === host.id ? null : host.id,
            linkedAt: linkedAt(host, id),
            ...(result.status === "online" ? { sample: result.snapshot } : { basic: result.basic }),
          });
          persistSoon();
          succeeded = true;
          break;
        }
        device.terminal.set(key, result.status);
        if (result.status !== "unsupported" && row.source?.id === host.id) {
          cache.forget(id);
          void cache.flush(true);
          row.sample = undefined;
          row.basic = undefined;
          row.source = undefined;
        }
      }
      device.running = false;
      if (!current(device)) return;
      const retryable = available(device).length > 0;
      if (!succeeded) row.status = unavailableStatus(device);
      publish();
      if (!retryable) return;
      probe.failures = succeeded ? 0 : probe.failures + 1;
      const delay = retryDelay(probe.failures);
      probe.retryAt = succeeded ? 0 : Date.now() + delay;
      probe.failedPaths = succeeded ? new Set() : tried;
      device.timer = later(() => schedule(device), delay);
    });
  };
  const sync = () => {
    const targets = fleetTargets(hosts, cache.directory);
    const present = new Set(targets.map((t) => t.id));
    for (const [id, d] of devices)
      if (!present.has(id)) {
        if (d.timer !== undefined) {
          clearTimeout(d.timer);
          timers.delete(d.timer);
        }
        devices.delete(id);
      }
    for (const id of probes.keys()) if (!present.has(id)) probes.delete(id);
    const pending: Device[] = [];
    for (const target of targets) {
      const entry = cache.readings.get(target.id);
      const existing = devices.get(target.id);
      const probe = probes.get(target.id) ?? {
        order: 0,
        failures: 0,
        retryAt: 0,
        failedPaths: new Set<string>(),
      };
      probes.set(target.id, probe);
      const device: Device = existing ?? {
        probe,
        row: { ...target, status: "loading" },
        terminal: new Map(),
        attempted: new Set(),
        running: false,
        timer: undefined,
      };
      const row = device.row;
      if (row.source && !entry) row.status = "offline";
      Object.assign(row, target);
      row.sample = entry?.sample;
      row.basic = entry?.basic;
      row.source = entry?.via
        ? hosts.find((h) => h.id === entry.via)
        : entry
          ? (target.direct ?? undefined)
          : undefined;
      devices.set(target.id, device);
      if (!available(device).length) {
        row.status = unavailableStatus(device);
      } else if (
        untried(device) &&
        (!existing || (row.status !== "online" && row.status !== "legacy") || !entry)
      ) {
        pending.push(device);
      }
    }
    // A cancelled first probe goes behind peers that never got a slot on the previous mount.
    pending.sort((left, right) => left.probe.order - right.probe.order);
    for (const device of pending) schedule(device);
    publish();
  };
  const discover = (host: Host, failures = 0) =>
    discovery(async () => {
      const previous = cache.directory.get(host.id);
      const result = await bounded((abort) => api.discover(host, abort), 10000);
      const links = cache.directory.get(host.id) === previous ? result : null;
      if (signal.aborted) return;
      if (links) {
        confirmed.add(host.id);
        cache.replace(host.id, links);
        sync();
      }
      later(
        () => discover(host, links ? 0 : failures + 1),
        links ? 60000 : retryDelay(failures + 1),
      );
    });
  let unsubscribe: (() => void) | undefined;
  void cache.hydrate().then(() => {
    if (signal.aborted) return;
    unsubscribe = cache.onUnlink(sync);
    void cache.reconcile(hosts);
    sync();
    for (const host of hosts) if (host.discover && host.connected && host.enabled) discover(host);
  });
  return () => {
    unsubscribe?.();
    lifecycle.abort();
    for (const request of requests) request.abort();
    for (const timer of timers) clearTimeout(timer);
    void cache.flush();
  };
}
