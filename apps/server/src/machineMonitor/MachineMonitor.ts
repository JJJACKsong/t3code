import * as NodeOS from "node:os";
import type { MachineSnapshot, MachineRuntime } from "@t3tools/contracts/machineMonitor";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsPowerShellPath, windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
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

function cpuTimes() {
  let idle = 0,
    total = 0;
  for (const { times } of NodeOS.cpus()) {
    idle += times.idle;
    total += times.idle + times.user + times.nice + times.sys + times.irq;
  }
  return { idle, total };
}

export const cachedGpu = (probe: Effect.Effect<string>) =>
  Effect.cachedWithTTL(probe.pipe(Effect.map(parseNvidia)), "30 seconds");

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
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const history = new History();
  const run = (command: string, args: string[]) =>
    spawner.string(ChildProcess.make(command, args, { stdin: "ignore", stderr: "ignore" })).pipe(
      Effect.timeout("2500 millis"),
      Effect.orElseSucceed(() => ""),
    );
  const gpu = yield* cachedGpu(
    platform === "linux" || platform === "win32"
      ? run(
          platform === "linux" ? "/usr/bin/nvidia-smi" : windowsSystem32Path(env, "nvidia-smi.exe"),
          [
            "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
            "--format=csv,noheader,nounits",
          ],
        )
      : Effect.succeed(""),
  );
  const readNativeSwap = nativeSwapReader(platform);
  const meminfo = fs.readFileString("/proc/meminfo").pipe(
    Effect.timeout("500 millis"),
    Effect.orElseSucceed(() => ""),
  );
  const fallbackSwap = (
    platform === "linux"
      ? meminfo
      : platform === "darwin"
        ? run("/usr/sbin/sysctl", ["vm.swapusage"])
        : platform === "win32"
          ? run(windowsPowerShellPath(env), [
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
    const available =
      Number(/^MemAvailable:\s+(\d+) kB/m.exec(info)?.[1]) * 1024 || NodeOS.freemem();
    const { summary } = yield* sessions;
    const at = yield* Clock.currentTimeMillis;
    history.add({
      at,
      cpu,
      memory: Math.max(0, 1 - available / NodeOS.totalmem()),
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
        memory: base.totalMemoryBytes
          ? 1 - base.availableMemoryBytes / base.totalMemoryBytes
          : null,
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
