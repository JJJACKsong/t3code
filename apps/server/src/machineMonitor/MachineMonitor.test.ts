import { commandProbe } from "./probes/Command.ts";
import * as Fiber from "effect/Fiber";
import { expect, it } from "@effect/vitest";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { MACHINE_SNAPSHOT_ROUTE, type MachineSnapshot } from "@t3tools/contracts/machineMonitor";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
} from "../peer/PeerLinks.testkit.ts";
import { PeerLinks } from "../peer/PeerLinks.ts";
import { History } from "./History.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CALM_HOST_PRESSURE } from "@t3tools/contracts/resourceTelemetry";
import * as Stream from "effect/Stream";
import * as Power from "../background/HostPowerMonitor.ts";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { MachineMonitor, cachedGpu, make } from "./MachineMonitor.ts";
import * as Relay from "./MachineMonitorRelay.ts";
import { summarizeSessions } from "./RuntimeSummary.ts";
import * as LinkHttp from "./linkMachineHttp.ts";
import { parseNvidia } from "./probes/Nvidia.ts";
import { parseSwap } from "./probes/Swap.ts";

it("drops overwritten minutes and keeps sleep gaps and missing samples", () => {
  const h = new History();
  for (let i = 1; i <= 1500; i++)
    h.add({ at: i * 60000, cpu: null, memory: 0.5, swap: 0, busyTurns: i });
  const data = h.read(1500 * 60000);
  expect(data.day).toHaveLength(144);
  expect(data.recent).toHaveLength(30);
  expect(data.recent.at(-1)).toMatchObject({ cpu: null, busyTurns: 1500 });
  expect(h.read(1600 * 60000).recent).toEqual([]);
  h.add({ at: 60000, cpu: 0.1, memory: null, swap: null, busyTurns: 0 });
  expect(h.read(60000).day).toHaveLength(1);
});
it("distinguishes zero swap, absent tools, paging files and memory units", () => {
  expect(parseSwap("linux", "SwapTotal: 1024 kB\nSwapFree: 1024 kB")).toEqual({
    swapUsed: 0,
    swapTotal: 1048576,
  });
  expect(parseSwap("darwin", "total = 3.00G used = 1.50M free = 2.99G")).toEqual({
    swapUsed: 1572864,
    swapTotal: 3221225472,
  });
  expect(parseSwap("win32", " 512 2  \r\n   \r\n512  1  ")).toEqual({
    swapUsed: 3145728,
    swapTotal: 1073741824,
  });
  expect(parseSwap("win32", "").swapUsed).toBeNull();
  expect(parseNvidia("RTX 5060 Ti, 93, 512, 16384, 65\nRTX, N/A, N/A, N/A, N/A")).toMatchObject([
    { utilization: 0.93, usedBytes: 536870912, temperatureC: 65 },
    { utilization: null, temperatureC: null },
  ]);
  expect(parseNvidia("not installed")).toEqual([]);
});
it.effect("shares GPU reads, backs off on failure, then resets on success", () =>
  Effect.gen(function* () {
    const count = yield* Ref.make(0);
    const read = yield* cachedGpu(
      Ref.updateAndGet(count, (n) => n + 1).pipe(
        Effect.map((n) =>
          n === 4
            ? { status: "ok" as const, output: "RTX, 1, 2, 3, 4" }
            : { status: "failed" as const },
        ),
      ),
    );
    yield* Effect.all([read, read, read], { concurrency: "unbounded" });
    for (const [i, ttl] of [60, 180, 300, 30, 60].entries()) {
      yield* TestClock.adjust((ttl - 1) * 1000);
      yield* read;
      expect(yield* Ref.get(count)).toBe(i + 1);
      yield* TestClock.adjust(1100);
      yield* read;
      expect(yield* Ref.get(count)).toBe(i + 2);
    }
  }),
);
it.effect("starts at sixty seconds when a missing GPU tool becomes available but fails", () =>
  Effect.gen(function* () {
    const count = yield* Ref.make(0);
    const read = yield* cachedGpu(
      Ref.updateAndGet(count, (n) => n + 1).pipe(
        Effect.map((n) =>
          n === 1 ? { status: "missing" as const } : { status: "failed" as const },
        ),
      ),
    );
    yield* read;
    yield* TestClock.adjust("601 seconds");
    yield* read;
    yield* TestClock.adjust("59 seconds");
    yield* read;
    expect(yield* Ref.get(count)).toBe(2);
    yield* TestClock.adjust("2 seconds");
    yield* read;
    expect(yield* Ref.get(count)).toBe(3);
  }),
);
it.effect("caches a missing GPU utility for ten minutes", () =>
  Effect.gen(function* () {
    const count = yield* Ref.make(0);
    const read = yield* cachedGpu(
      Ref.update(count, (n) => n + 1).pipe(Effect.as({ status: "missing" } as const)),
    );
    yield* read;
    yield* TestClock.adjust("599 seconds");
    yield* read;
    expect(yield* Ref.get(count)).toBe(1);
    yield* TestClock.adjust("2 seconds");
    yield* read;
    expect(yield* Ref.get(count)).toBe(2);
  }),
);
it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "reaps a timed-out probe even if it ignores SIGTERM",
  () =>
    Effect.gen(function* () {
      let output = "";
      const probe = yield* commandProbe(
        process.execPath,
        [
          "-e",
          "process.on('SIGTERM',()=>{});console.log(process.pid);setTimeout(()=>process.exit(9),12000)",
        ],
        (chunk) => {
          output += new TextDecoder().decode(chunk);
        },
      );
      expect((yield* probe).status).toBe("failed");
      const pid = Number(output.trim());
      expect(pid).toBeGreaterThan(1);
      expect(() => process.kill(pid, 0)).toThrowError(/ESRCH/);
    }).pipe(Effect.provide(NodeServices.layer)),
);
it.live("bounds command output and distinguishes missing executables", () =>
  Effect.gen(function* () {
    const probe = yield* commandProbe(process.execPath, [
      "-e",
      "process.stdout.write('x'.repeat(65536))",
    ]);
    expect((yield* probe).status).toBe("failed");
    const missing = yield* commandProbe("/absent-machine-probe-bin", []);
    expect((yield* missing).status).toBe("missing");
  }).pipe(Effect.provide(NodeServices.layer)),
);
it("counts resident sessions separately from busy turns and unique attached threads", () => {
  const entry = {
    runtime: { providerSession: { driver: "codex" } },
    busyTurns: new Set(["a", "b"]),
    attachedThreadIds: new Set(["shared"]),
  };
  expect(summarizeSessions([entry, { ...entry, busyTurns: new Set() }])).toMatchObject({
    summary: {
      sessions: 2,
      busyTurns: 2,
      providers: [{ name: "codex", sessions: 2, busyTurns: 2 }],
    },
    threads: ["shared"],
  });
});

it.effect("only a paired session reads a single host, without allowing a second target", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const box = descriptorOf("box", "Box", { machineMonitor: true });
      const sample: MachineSnapshot = {
        environmentId: box.environmentId,
        platform: box.platform,
        version: "1",
        sampledAt: 11,
        uptime: 1,
        serverUptime: 1,
        rss: 10,
        cpu: null,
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
      };
      const schedule = yield* Relay.makeRelayScheduler();
      const success = Effect.succeed({ status: "online", snapshot: sample } as const);
      yield* schedule(box.environmentId, success);
      const stalled = Array.from(
        { length: 4 },
        (_, i) => descriptorOf("slow-" + i, "Slow").environmentId,
      );
      const slow = yield* Effect.forEach(stalled, (id) => schedule(id, Effect.never), {
        concurrency: "unbounded",
      }).pipe(Effect.forkScoped);
      yield* TestClock.adjust("1 second");
      expect((yield* schedule(box.environmentId, success)).status).toBe("online");
      yield* Fiber.interrupt(slow);
      const peer = yield* servePeer(
        box,
        Layer.empty,
        LinkHttp.layer.pipe(
          Layer.provide(Layer.succeed(MachineMonitor, { snapshot: Effect.succeed(sample) })),
        ),
      );
      const request = (suffix: string) =>
        HttpClient.get(peer.url + MACHINE_SNAPSHOT_ROUTE + suffix).pipe(
          Effect.provide(FetchHttpClient.layer),
        );
      expect((yield* request("")).status).toBe(401);
      expect((yield* request("?target=other")).status).toBe(403);
      const linking = yield* layerLinkingEnvironment(descriptorOf("host", "Host")).pipe(
        Layer.build,
      );
      const links = Context.get(linking, PeerLinks);
      const relay = yield* Relay.layer.pipe(
        Layer.provide(Layer.succeedContext(linking)),
        Layer.provide(FetchHttpClient.layer),
        Layer.build,
      );
      const read = Context.get(relay, Relay.MachineMonitorRelay).snapshot(box.environmentId);
      expect((yield* read).status).toBe("forbidden");
      yield* linkTo(links, peer, "read-only");
      expect(yield* read).toEqual({ status: "online", snapshot: sample });
      yield* Ref.set(peer.descriptor, descriptorOf("box", "Box"));
      expect((yield* read).status).toBe("unsupported");
      yield* links.unlink(box.environmentId);
      expect((yield* read).status).toBe("forbidden");
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("records idle minutes without live reads, then shares a single on-demand snapshot", () =>
  Effect.gen(function* () {
    const count = yield* Ref.make(0);
    const descriptor = descriptorOf("monitor", "Test");
    const host = HostResources.of({
      read: Ref.update(count, (n) => n + 1).pipe(
        Effect.as({
          cpuCount: 2,
          cpuUtilization: 0.75,
          availableMemoryBytes: 2,
          totalMemoryBytes: 8,
          sampledAt: 120000,
        }),
      ),
      memoryOnly: Effect.succeed({ availableMemoryBytes: 2, totalMemoryBytes: 8 }),
      readPressure: Effect.succeed(CALM_HOST_PRESSURE),
      pressure: Stream.empty,
    });
    const monitor = yield* make(Effect.succeed(summarizeSessions([]))).pipe(
      Effect.provideService(HostResources, host),
      Effect.provideService(Power.HostPowerMonitor, yield* Power.make()),
      Effect.provideService(ServerEnvironment, {
        getEnvironmentId: Effect.succeed(descriptor.environmentId),
        getDescriptor: Effect.succeed(descriptor),
      }),
      Effect.provideService(HostProcess.Platform, "freebsd"),
    );
    yield* TestClock.adjust("125 seconds");
    expect(yield* Ref.get(count)).toBe(0);
    const [a, b] = yield* Effect.all([monitor.snapshot, monitor.snapshot], {
      concurrency: "unbounded",
    });
    expect(a).toEqual(b);
    expect(a.recent.map((point) => point.memory)).toEqual([0.75, 0.75]);
    expect(a.recent.map((point) => point.at)).toEqual([60000, 125000]);
    expect(yield* Ref.get(count)).toBe(1);
    yield* TestClock.adjust("11 seconds");
    yield* monitor.snapshot;
    expect(yield* Ref.get(count)).toBe(2);
  }).pipe(Effect.provide(Sqlite.layerMemory.pipe(Layer.provideMerge(NodeServices.layer)))),
);
