import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { EnvironmentId, NonNegativeInt } from "./baseSchemas.ts";
import { HostPowerThermalState } from "./background.ts";
import { ExecutionEnvironmentPlatform } from "./environment.ts";
import { PeerLinkError } from "./peerLink.ts";
import { HostPressureLevel } from "./resourceTelemetry.ts";

export const MACHINE_SNAPSHOT_ROUTE = "/api/links/machine/snapshot";
const bytes = Schema.NullOr(NonNegativeInt);
const ratio = Schema.NullOr(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })));
const short = Schema.String.check(Schema.isMaxLength(256));
export const MachineGpu = Schema.Struct({
  name: short,
  utilization: ratio,
  usedBytes: bytes,
  totalBytes: bytes,
  temperatureC: Schema.NullOr(Schema.Finite),
});
export type MachineGpu = typeof MachineGpu.Type;
export const MachineRuntime = Schema.Struct({
  sessions: NonNegativeInt,
  busyTurns: NonNegativeInt,
  subagents: Schema.NullOr(NonNegativeInt),
  providers: Schema.Array(
    Schema.Struct({ name: short, sessions: NonNegativeInt, busyTurns: NonNegativeInt }),
  ).check(Schema.isMaxLength(128)),
});
export type MachineRuntime = typeof MachineRuntime.Type;
export const MachinePoint = Schema.Struct({
  at: NonNegativeInt,
  cpu: ratio,
  memory: ratio,
  swap: bytes,
  busyTurns: NonNegativeInt,
});
export type MachinePoint = typeof MachinePoint.Type;
export const MachineSnapshot = Schema.Struct({
  environmentId: EnvironmentId,
  platform: ExecutionEnvironmentPlatform,
  version: short,
  sampledAt: NonNegativeInt,
  uptime: NonNegativeInt,
  serverUptime: NonNegativeInt,
  rss: NonNegativeInt,
  cpu: ratio,
  cores: NonNegativeInt,
  load: Schema.NullOr(Schema.Finite),
  totalMemory: NonNegativeInt,
  availableMemory: NonNegativeInt,
  swapUsed: bytes,
  swapTotal: bytes,
  diskFree: bytes,
  diskTotal: bytes,
  pressure: HostPressureLevel,
  thermal: HostPowerThermalState,
  gpus: Schema.Array(MachineGpu).check(Schema.isMaxLength(16)),
  runtime: MachineRuntime,
  recent: Schema.Array(MachinePoint).check(Schema.isMaxLength(120)),
  day: Schema.Array(MachinePoint).check(Schema.isMaxLength(144)),
});
export type MachineSnapshot = typeof MachineSnapshot.Type;
export const MachineTarget = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  expired: Schema.Boolean,
  linkedAt: Schema.optionalKey(NonNegativeInt),
});
export type MachineTarget = typeof MachineTarget.Type;
export const MachineResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("online"), snapshot: MachineSnapshot }),
  Schema.Struct({ status: Schema.Literals(["offline", "unsupported", "forbidden", "expired"]) }),
]);
export type MachineResult = typeof MachineResult.Type;

export const machineMethods = {
  machineSnapshot: "machineMonitor.snapshot",
  machineTargets: "machineMonitor.targets",
  machinePeerSnapshot: "machineMonitor.peerSnapshot",
} as const;
export const machineRpcs = [
  Rpc.make(machineMethods.machineSnapshot, {
    payload: Schema.Struct({}),
    success: MachineSnapshot,
    error: EnvironmentAuthorizationError,
  }),
  Rpc.make(machineMethods.machineTargets, {
    payload: Schema.Struct({}),
    success: Schema.Array(MachineTarget),
    error: Schema.Union([EnvironmentAuthorizationError, PeerLinkError]),
  }),
  Rpc.make(machineMethods.machinePeerSnapshot, {
    payload: Schema.Struct({ environmentId: EnvironmentId }),
    success: MachineResult,
    error: EnvironmentAuthorizationError,
  }),
] as const;
