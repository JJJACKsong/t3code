import * as NodeOS from "node:os";
import type { MachineSnapshot, MachineRuntime } from "@t3tools/contracts/machineMonitor";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsPowerShellPath, windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Exit from "effect/Exit";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import { commandProbe, type ProbeResult } from "./probes/Command.ts";
import * as SqlClient from "effect/sql/SqlClient";
import { HostPowerMonitor } from "../background/HostPowerMonitor.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { HostResources } from "../resourceTelemetry/HostResources.ts";
import type { summarizeSessions } from "./RuntimeSummary.ts";
import { History } from "./History.ts";
import { parseNvidia } from "./probes/Nvidia.ts";
import { nativeSwapReader } from "./probes/NativeSwap.ts";
import { parseSwap } from "./probes/Swap.ts";

export class MachineMonitor extends Context.Service<
  MachineMonitor,
  {
    readonly snapshot: Effect.Effect<MachineSnapshot>;
  }
>()("t3/machineMonitor/MachineMonitor") {}

export function memoryUsage(
  sample: { availableMemoryBytes: number; totalMemoryBytes: number } | null,
) {
  return sample?.totalMemoryBytes
    ? Math.max(0, 1 - sample.availableMemoryBytes / sample.totalMemoryBytes)
    : null;
}
function cpuTimes() {
  let idle = 0,
    total = 0;
  for (const { times } of NodeOS.cpus()) {
    idle += times.idle;
    total += times.idle + times.user + times.nice + times.sys + times.irq;
  }
  return { idle, total };
}

export const cachedGpu = Effect.fn("MachineMonitor.cachedGpu")(function* (
  probe: Effect.Effect<ProbeResult>,
) {
  let failures = 0;
  const cache = yield* Cache.makeWith(
    (_key: "gpu") =>
      probe.pipe(
        Effect.map((result) => {
          const cards = result.status === "ok" ? parseNvidia(result.output) : [];
          failures = cards.length || result.status === "missing" ? 0 : failures + 1;
          const seconds = cards.length
            ? 30
            : result.status === "missing"
              ? 600
              : failures === 1
                ? 60
                : failures === 2
                  ? 180
                  : 300;
          return { cards, seconds };
        }),
      ),
    {
      capacity: 1,
      timeToLive: (exit) => Duration.seconds(Exit.isSuccess(exit) ? exit.value.seconds : 0),
    },
  );
  return Cache.get(cache, "gpu").pipe(Effect.map((value) => value.cards));
});

const encodeThreadIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
export const make = Effect.fn("MachineMonitor.make")(function* (
  sessions: Effect.Effect<ReturnType<typeof summarizeSessions>>,
) {
  const host = yield* HostResources;
  const power = yield* HostPowerMonitor;
  const server = yield* ServerEnvironment;
  const sql = yield* SqlClient.SqlClient;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const fs = yield* FileSystem.FileSystem;
  const history = new History();
  const gpu = yield* cachedGpu(
    platform === "linux" || platform === "win32"
      ? yield* commandProbe(
          platform === "linux" ? "/usr/bin/nvidia-smi" : windowsSystem32Path(env, "nvidia-smi.exe"),
          [
            "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
            "--format=csv,noheader,nounits",
          ],
        )
      : Effect.succeed({ status: "missing" } as const),
  );
  const readNativeSwap = nativeSwapReader(platform);
  const meminfo = fs.readFileString("/proc/meminfo").pipe(
    Effect.timeout("500 millis"),
    Effect.orElseSucceed(() => ""),
  );
  const swapCommand = Effect.fnUntraced(function* (command: string, args: string[]) {
    const probe = yield* commandProbe(command, args);
    return probe.pipe(Effect.map((result) => (result.status === "ok" ? result.output : "")));
  });
  const fallbackSwap = (
    platform === "linux"
      ? meminfo
      : platform === "darwin"
        ? yield* swapCommand("/usr/sbin/sysctl", ["vm.swapusage"])
        : platform === "win32"
          ? yield* swapCommand(windowsPowerShellPath(env), [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              'Get-CimInstance Win32_PageFileUsage | ForEach-Object { "$($_.AllocatedBaseSize) $($_.CurrentUsage)" }',
            ])
          : Effect.succeed("")
  ).pipe(Effect.map((text) => parseSwap(platform, text)));
  const swap = yield* Effect.cachedWithTTL(
    Effect.suspend(() => {
      const native = readNativeSwap();
      return native.swapUsed === null ? fallbackSwap : Effect.succeed(native);
    }),
    "60 seconds",
  );
  const runtime = Effect.gen(function* (): Effect.fn.Return<MachineRuntime> {
    const { threads, summary } = yield* sessions;
    if (!threads.length) return { ...summary, subagents: 0 };
    const subagents = yield* sql<{ count: number }>`
   SELECT count(DISTINCT coalesce(child_thread_id,subagent_id)) AS count
   FROM orchestration_v2_projection_subagents INDEXED BY orchestration_v2_projection_subagents_settled_idx
   WHERE thread_id IN (SELECT value FROM json_each(${encodeThreadIds(threads)}))
    AND status IN ('pending','running','waiting')
    AND json_extract(payload_json,'$.remoteChild') IS NULL
  `.pipe(
      Effect.map((rows) => rows[0]?.count ?? 0),
      Effect.timeout("500 millis"),
      Effect.orElseSucceed(() => null),
    );
    return { ...summary, subagents };
  });

  // HostResources.read can discover drives and run platform tools. Never call it from this timer.
  let previous = cpuTimes();
  const baseline = Effect.gen(function* () {
    const current = cpuTimes();
    const elapsed = current.total - previous.total;
    const cpu =
      elapsed > 0 ? Math.min(1, Math.max(0, 1 - (current.idle - previous.idle) / elapsed)) : null;
    previous = current;
    const info = platform === "linux" ? yield* meminfo : "";
    const memory = yield* (host.memoryOnly ?? Effect.succeed(null)).pipe(
      Effect.timeout("750 millis"),
      Effect.orElseSucceed(() => null),
    );
    const { summary } = yield* sessions;
    const at = yield* Clock.currentTimeMillis;
    history.add({
      at,
      cpu,
      memory: memoryUsage(memory),
      swap: info ? parseSwap(platform, info).swapUsed : readNativeSwap().swapUsed,
      busyTurns: summary.busyTurns,
    });
  });
  yield* Effect.forkScoped(Effect.repeat(Effect.delay(baseline, "1 minute"), Schedule.forever));
  const snapshot = yield* Effect.cachedWithTTL(
    Effect.gen(function* (): Effect.fn.Return<MachineSnapshot> {
      const [base, pressure, thermal, descriptor, gpus, paging, summary] = yield* Effect.all(
        [host.read, host.readPressure, power.snapshot, server.getDescriptor, gpu, swap, runtime],
        { concurrency: "unbounded" },
      );
      const now = yield* Clock.currentTimeMillis;
      history.add({
        at: now,
        cpu: base.cpuUtilization,
        memory: memoryUsage(base),
        swap: paging.swapUsed,
        busyTurns: summary.busyTurns,
      });
      return {
        environmentId: descriptor.environmentId,
        platform: descriptor.platform,
        version: descriptor.serverVersion,
        sampledAt: base.sampledAt,
        uptime: Math.floor(NodeOS.uptime()),
        serverUptime: Math.floor(process.uptime()),
        rss: process.memoryUsage.rss(),
        cpu: base.cpuUtilization,
        cores: base.cpuCount,
        load: platform === "win32" ? null : (NodeOS.loadavg()[0] ?? null),
        totalMemory: base.totalMemoryBytes,
        availableMemory: base.availableMemoryBytes,
        ...paging,
        diskFree: base.diskFreeBytes ?? null,
        diskTotal: base.diskTotalBytes ?? null,
        pressure: pressure.memory,
        thermal: thermal.stale ? "unknown" : thermal.thermalState,
        gpus,
        runtime: summary,
        ...history.read(now),
      };
    }),
    "10 seconds",
  );
  return MachineMonitor.of({ snapshot });
});
export const layer = Layer.effect(
  MachineMonitor,
  Effect.gen(function* () {
    const manager = yield* ProviderSessionManagerV2;
    return yield* make(
      manager.monitorSessions ??
        Effect.succeed({
          summary: { sessions: 0, busyTurns: 0, providers: [], subagents: null },
          threads: [],
        }),
    );
  }),
);
