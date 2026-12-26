import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MachineSnapshot, MachineTarget } from "@t3tools/contracts/machineMonitor";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createFleetCache, type SnapshotStorage } from "./cache.ts";
import { readLegacy, watchFleet, type MachineRow, type MonitorApi } from "./monitor.ts";
import { pair } from "./presentation.ts";
import type { Host } from "./targets.ts";

const host = (label: string): Host => ({
  id: EnvironmentId.make(label),
  label,
  monitor: true,
  legacy: true,
  discover: true,
  enabled: true,
  connected: true,
});
const a = host("A"),
  b = host("B"),
  c = host("C");
const link = (h: Host): MachineTarget => ({
  environmentId: h.id,
  label: h.label,
  expired: false,
  linkedAt: 1,
});
const sample = (environmentId: EnvironmentId): MachineSnapshot => ({
  environmentId,
  platform: { os: "linux", arch: "x64" },
  version: "1",
  sampledAt: 123,
  uptime: 1,
  serverUptime: 1,
  rss: 10,
  cpu: 0.75,
  cores: 4,
  load: null,
  totalMemory: 8,
  availableMemory: 4,
  swapUsed: null,
  swapTotal: null,
  diskFree: null,
  diskTotal: null,
  pressure: "none",
  thermal: "unknown",
  gpus: [],
  runtime: { sessions: 0, busyTurns: 0, subagents: 0, providers: [] },
  recent: [],
  day: [],
});
const online = (id: EnvironmentId) => ({ status: "online" as const, snapshot: sample(id) });
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const stopAll: Array<() => void> = [];
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const stop of stopAll.splice(0)) stop();
  vi.useRealTimers();
});

function fixture() {
  let data: string | null = null;
  const storage: SnapshotStorage = {
    read: async () => data,
    save: async (value) => {
      data = value;
    },
  };
  let cache = createFleetCache(storage, Date.now);
  let rows: readonly MachineRow[] = [];
  const start = async (hosts: Host[], api: Partial<MonitorApi> = {}) => {
    const stop = watchFleet(
      hosts,
      cache,
      { discover: async () => [link(b)], query: async (_route, id) => online(id), ...api },
      (value) => {
        rows = value;
      },
    );
    stopAll.push(stop);
    await tick();
    return stop;
  };
  return {
    start,
    row: (h: Host) => rows.find((row) => row.id === h.id),
    raw: () => data,
    unlink: (via: Host, peer: Host) => cache.unlink(via.id, peer.id),
    reload: async () => {
      await cache.flush();
      cache = createFleetCache(storage, Date.now);
    },
  };
}

it("keeps a peer and its source across host loss and restart until authoritative unlink", async () => {
  const fleet = fixture();
  const stop = await fleet.start([a]);
  expect(fleet.row(b)?.source?.id).toBe(a.id);
  await tick(600);
  stop();
  await fleet.reload();
  const offline = await fleet.start([{ ...a, connected: false, discover: false }], {
    query: async () => {
      throw new Error("must not probe");
    },
  });
  expect(fleet.row(b)).toMatchObject({
    status: "offline",
    sample: { cpu: 0.75 },
    source: { id: a.id },
  });
  offline();
  const failed = await fleet.start([a], { discover: async () => null });
  expect(fleet.row(b)?.status).toBe("offline");
  failed();
  const renewed = await fleet.start([a]);
  expect(fleet.row(b)?.status).toBe("online");
  renewed();
  const unlinked = await fleet.start([a], { discover: async () => [] });
  expect(fleet.row(b)).toBeUndefined();
  unlinked();
  await fleet.reload();
  await fleet.start([{ ...a, connected: false }]);
  expect(fleet.row(b)).toBeUndefined();
});

it("unlinks while the page is closed, before the next discovery, even on a cold start", async () => {
  const fleet = fixture();
  const stop = await fleet.start([a], { discover: async () => [link(b), link(c)] });
  stop();
  await fleet.reload();
  await fleet.unlink(a, b);
  expect(fleet.raw()).not.toContain('"B"');
  await fleet.reload();
  await fleet.start([{ ...a, connected: false }]);
  expect(fleet.row(b)).toBeUndefined();
  expect(fleet.row(c)?.sample?.environmentId).toBe(c.id);
});

it("rejects stale discovery after unlink and preserves the alternate route", async () => {
  const fleet = fixture();
  const late = Promise.withResolvers<readonly MachineTarget[]>();
  let repeat = false;
  await fleet.start([a, c], {
    discover: async (via) => (via === a && repeat ? late.promise : [link(b)]),
  });
  expect(fleet.row(b)?.source?.id).toBe(a.id);
  repeat = true;
  await tick(60000);
  await fleet.unlink(a, b);
  expect(fleet.row(b)?.via).toEqual([c]);
  late.resolve([link(b)]);
  await tick();
  expect(fleet.row(b)?.via).toEqual([c]);
  expect(fleet.row(b)?.source?.id).toBe(c.id);
  await fleet.unlink(c, b);
  expect(fleet.row(b)).toBeUndefined();
});

it("preserves a direct snapshot when the same device is unlinked from a relay", async () => {
  const fleet = fixture();
  await fleet.start([a, b]);
  await fleet.unlink(a, b);
  expect(fleet.row(b)).toMatchObject({ status: "online", via: [], source: { id: b.id } });
});

it("persists the first slow peer reading even after a faster local write", async () => {
  const fleet = fixture();
  const reading = Promise.withResolvers<ReturnType<typeof online>>();
  const local = Promise.withResolvers<ReturnType<typeof online>>();
  const stop = await fleet.start([a], {
    query: async (_route, id) => (id === b.id ? reading.promise : local.promise),
  });
  local.resolve(online(a.id));
  await tick(1000);
  reading.resolve(online(b.id));
  await tick(600);
  stop();
  await fleet.reload();
  await fleet.start([{ ...a, connected: false }]);
  expect(fleet.row(b)).toMatchObject({ status: "offline", sample: { cpu: 0.75 } });
});

it("drops cached descendants on host removal and never inherits a replaced pairing's sample", async () => {
  const fleet = fixture();
  const stop = await fleet.start([a]);
  stop();
  const replaced = await fleet.start([a], {
    discover: async () => [{ ...link(b), linkedAt: 22 }],
    query: async () => ({ status: "offline" }),
  });
  expect(fleet.row(b)?.sample).toBeUndefined();
  replaced();
  const removed = await fleet.start([]);
  removed();
  await fleet.reload();
  await fleet.start([{ ...a, connected: false }]);
  expect(fleet.row(b)).toBeUndefined();
});

it("resumes a terminal device when a second host reports its link later", async () => {
  const fleet = fixture();
  const late = Promise.withResolvers<readonly MachineTarget[]>();
  const calls: string[] = [];
  await fleet.start([a, c], {
    discover: async (route) => (route === a ? [link(b)] : late.promise),
    query: async (route, id) => {
      if (id !== b.id) return online(id);
      calls.push(route.id);
      return route === a ? { status: "unsupported" } : online(id);
    },
  });
  expect(fleet.row(b)?.status).toBe("unsupported");
  late.resolve([link(b)]);
  await tick();
  expect(fleet.row(b)).toMatchObject({ status: "online", source: { id: c.id } });
  await tick(15000);
  expect(calls).toEqual([a.id, c.id, c.id]);
});

it("clears the current source immediately when only a terminal alternative remains", async () => {
  const fleet = fixture();
  let removed = false;
  const reading = Promise.withResolvers<ReturnType<typeof online>>();
  await fleet.start([a, c], {
    discover: async (route) => (removed && route === c ? [] : [link(b)]),
    query: async (route, id) =>
      id !== b.id ? online(id) : route === a ? { status: "unsupported" } : reading.promise,
  });
  await tick(1000);
  reading.resolve(online(b.id));
  await tick();
  expect(fleet.row(b)?.status).toBe("online");
  removed = true;
  await tick(59000);
  expect(fleet.row(b)?.sample).toBeUndefined();
  expect(fleet.row(b)?.status).toBe("unsupported");
});

it("reserves healthy refreshes and direct reads even when four downstream probes stall", async () => {
  const fleet = fixture();
  const warm = await fleet.start([a]);
  warm();
  const slow = ["d", "e", "f", "g"].map(host);
  const started = new Map<EnvironmentId, number>();
  const never = new Promise<never>(() => {});
  await fleet.start([a], {
    discover: async () => [...slow.map(link), link(b)],
    query: async (_host, id) => {
      started.set(id, (started.get(id) ?? 0) + 1);
      return id === a.id || id === b.id ? online(id) : never;
    },
  });
  expect(started.get(b.id)).toBe(1);
  await tick(15000);
  expect(started.get(a.id)).toBe(2);
  expect(started.get(b.id)).toBe(2);
  await tick(30000);
  expect(started.get(b.id)).toBe(4);
  expect(started.get(a.id)).toBe(4);
});

it("keeps established direct readings out of a queue of unresponsive new hosts", async () => {
  const fleet = fixture();
  const warm = await fleet.start([a]);
  warm();
  const slow = ["d", "e", "f", "g"].map(host);
  await fleet.start([...slow, a], {
    discover: async () => [],
    query: async (_route, id) => (id === a.id ? online(id) : new Promise<never>(() => {})),
  });
  expect(fleet.row(a)?.status).toBe("online");
});

it("finds a new fifth peer behind four stalled cold probes in the first refresh interval", async () => {
  const fleet = fixture();
  const slow = ["d", "e", "f", "g"].map(host);
  await fleet.start([a], {
    discover: async () => [...slow.map(link), link(b)],
    query: async (_route, id) =>
      id === a.id || id === b.id ? online(id) : new Promise<never>(() => {}),
  });
  await tick(5000);
  expect(fleet.row(b)?.status).toBe("online");
});

it.each([false, true])(
  "rotates five cached peers past four stalled probes, remount=%s",
  async (remount) => {
    const fleet = fixture();
    const peers = [...["d", "e", "f", "g"].map(host), b];
    const discover = async () => peers.map(link);
    const warm = await fleet.start([a], { discover });
    warm();
    await fleet.reload();
    const api: MonitorApi = {
      discover,
      query: async (_via, id) =>
        id === a.id || id === b.id ? online(id) : new Promise<never>(() => {}),
    };
    const stop = await fleet.start([a], api);
    if (remount) {
      await tick(200);
      stop();
      await fleet.start([a], api);
    } else await tick(5000);
    expect(fleet.row(b)?.status).toBe("online");
  },
);

it("retains retry deadlines and failure counts across page remounts, but allows new paths", async () => {
  const fleet = fixture();
  let reads = 0;
  const api: MonitorApi = {
    discover: async () => [link(b)],
    query: async (via, id) => {
      if (id !== b.id || via === c) return online(id);
      reads++;
      return { status: "offline" };
    },
  };
  let stop = await fleet.start([a], api);
  stop();
  await tick(10000);
  stop = await fleet.start([a], api);
  expect(fleet.row(b)?.status).toBe("offline");
  expect(reads).toBe(1);
  await tick(20000);
  expect(reads).toBe(2);
  stop();
  stop = await fleet.start([a], api);
  await tick(59000);
  expect(reads).toBe(2);
  stop();
  await fleet.start([a, c], api);
  expect(fleet.row(b)?.source?.id).toBe(c.id);
  expect(reads).toBe(2);
});

it("bounds a multi-route round and cancels its outstanding requests", async () => {
  const fleet = fixture();
  const aborted: string[] = [];
  await fleet.start([a, c], {
    query: async (route, id, signal) => {
      if (id !== b.id) return online(id);
      signal.addEventListener("abort", () => aborted.push(route.id));
      return new Promise<never>(() => {});
    },
  });
  await tick(10000);
  expect(aborted.length).toBeGreaterThan(0);
  expect(fleet.row(b)?.status).toBe("offline");
});

it("stops only when a host advertises no compatible metrics capability", async () => {
  const read = vi.fn(async () => null);
  expect(await readLegacy({ ...a, monitor: false, legacy: false }, read)).toEqual({
    status: "unsupported",
  });
  expect(read).not.toHaveBeenCalled();
});

it("keeps legacy numbers without volume names on transient failure and retries", async () => {
  const fleet = fixture();
  const old = { ...a, monitor: false, discover: false };
  let reads = 0;
  const stop = await fleet.start([old], {
    query: async (route) =>
      readLegacy(route, async () =>
        ++reads === 2
          ? null
          : {
              sampledAt: 10,
              cpuCount: 2,
              cpuUtilization: 0.65,
              totalMemoryBytes: 10,
              availableMemoryBytes: 5,
              disks: [{ mount: "/secret-mount", freeBytes: 2, totalBytes: 5 }],
            },
      ),
  });
  await tick(15000);
  expect(fleet.row(old)).toMatchObject({ status: "offline", basic: { cpuUtilization: 0.65 } });
  expect(fleet.raw()).not.toContain("secret-mount");
  await tick(29999);
  expect(reads).toBe(2);
  await tick(1);
  expect(fleet.row(old)?.status).toBe("legacy");
  stop();
  await fleet.reload();
  await fleet.start([{ ...old, connected: false }]);
  expect(fleet.row(old)).toMatchObject({ status: "offline", basic: { cpuUtilization: 0.65 } });
});
it("formats both sides in the total's unit", () => {
  expect(pair(256 * 1048576, 512 * 1048576)).toBe("256 / 512 MiB");
  expect(pair(512 * 1048576, 2 * 1073741824)).toBe("0.5 / 2.0 GiB");
});
