import { msg, type M } from "gt-i18n";
import type { MachinePoint } from "@t3tools/contracts/machineMonitor";
import type { MachineRow } from "./index.ts";

export const machineCopy = {
  title: msg("Machine load"),
  empty: msg("No environments added"),
  board: msg("Taskboard"),
  open: msg("Open environment"),
  create: msg("New thread"),
  cpu: msg("CPU"),
  memory: msg("Memory"),
  gpu: msg("GPU"),
  swap: msg("Swap"),
  disk: msg("Free disk space"),
  pressure: msg("Memory pressure"),
  thermal: msg("Thermal state"),
  uptime: msg("System uptime"),
  server: msg("Server uptime"),
  load: msg("Load average"),
  rss: msg("Server RSS"),
  cores: msg("CPU cores"),
  sessions: msg("Resident sessions"),
  turns: msg("Busy turns"),
  children: msg("Active subagents"),
  via: msg("Via"),
  sample: msg("Last sample"),
  recent: msg("30 minutes"),
  day: msg("24 hours"),
  refresh: msg("Refresh"),
  available: msg("Available memory"),
} as const;
const statuses = {
  loading: msg("Checking"),
  online: msg("Online"),
  offline: msg("Unreachable"),
  disabled: msg("Turned off"),
  legacy: msg("Basic metrics"),
  unsupported: msg("Update required"),
  expired: msg("Link expired"),
  forbidden: msg("Access denied"),
};
const levels = {
  none: msg("Normal"),
  nominal: msg("Normal"),
  elevated: msg("Elevated"),
  severe: msg("Severe"),
  fair: msg("Fair"),
  serious: msg("Serious"),
  critical: msg("Critical"),
  unknown: msg("Unknown"),
};
const percent = (n: number | null | undefined) => (n == null ? "–" : Math.round(n * 100) + "%");
const size = (n: number | null | undefined) =>
  n == null
    ? "–"
    : n > 0 && n < 1073741824
      ? Math.round(n / 1048576) + " MiB"
      : (n / 1073741824).toFixed(1) + " GiB";
export function pair(used: number | null, total: number | null) {
  if (used === null || total === null) return "–";
  return total < 1073741824
    ? Math.round(used / 1048576) + " / " + Math.round(total / 1048576) + " MiB"
    : (used / 1073741824).toFixed(1) + " / " + (total / 1073741824).toFixed(1) + " GiB";
}
const duration = (seconds: number) =>
  Math.floor(seconds / 3600) + "h " + Math.floor((seconds % 3600) / 60) + "m";
export function machineView(row: MachineRow, m: M, locale: string | undefined) {
  const s = row.sample;
  const b = row.basic;
  const total = b?.totalMemoryBytes ?? s?.totalMemory;
  const available = b?.availableMemoryBytes ?? s?.availableMemory;
  const sampledAt = b?.sampledAt ?? s?.sampledAt;
  const metrics = [
    { label: m(machineCopy.cpu), value: percent(b ? b.cpuUtilization : s?.cpu) },
    {
      label: m(machineCopy.memory),
      value: total && available != null ? pair(total - available, total) : "–",
    },
    {
      label: m(machineCopy.gpu),
      value: s?.gpus.length ? s.gpus.map((g) => percent(g.utilization)).join(" / ") : "–",
    },
    { label: m(machineCopy.turns), value: String(s?.runtime.busyTurns ?? "–") },
  ];
  const details: Array<[string, string]> = [];
  if (available != null) details.push([m(machineCopy.available), size(available)]);
  if (b || s)
    details.push(
      [m(machineCopy.disk), size(b ? b.diskFreeBytes : s?.diskFree)],
      [m(machineCopy.cores), String(b?.cpuCount ?? s?.cores)],
    );
  if (s) {
    details.push(
      [m(machineCopy.swap), pair(s.swapUsed, s.swapTotal)],
      [m(machineCopy.pressure), m(levels[s.pressure])],
      [m(machineCopy.thermal), m(levels[s.thermal])],
      [m(machineCopy.uptime), duration(s.uptime)],
      [m(machineCopy.server), duration(s.serverUptime)],
      [m(machineCopy.rss), size(s.rss)],
      [m(machineCopy.sessions), String(s.runtime.sessions)],
      [m(machineCopy.children), String(s.runtime.subagents ?? "–")],
    );
    if (s.load !== null) details.push([m(machineCopy.load), s.load.toFixed(2)]);
    for (const [ordinal, gpu] of s.gpus.entries())
      details.push([
        s.gpus.length > 1 ? "GPU " + (ordinal + 1) + " " + gpu.name : gpu.name,
        [
          percent(gpu.utilization),
          pair(gpu.usedBytes, gpu.totalBytes),
          gpu.temperatureC === null ? "–" : gpu.temperatureC + " °C",
        ].join("\u2002"),
      ]);
    for (const provider of s.runtime.providers)
      details.push([
        provider.name,
        m(machineCopy.turns) +
          " " +
          provider.busyTurns +
          "\u2002" +
          m(machineCopy.sessions) +
          " " +
          provider.sessions,
      ]);
  }
  return {
    metrics,
    details,
    status: m(statuses[row.status]),
    stale: row.status !== "online" && row.status !== "legacy",
    timestamp: sampledAt
      ? Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(sampledAt)
      : null,
    via: row.source && row.id !== row.source.id ? row.source.label : null,
    platform: s ? [s.platform.os, s.platform.arch, "T3 " + s.version].join("  ") : null,
    warning:
      s?.pressure === "elevated" ||
      s?.pressure === "severe" ||
      s?.thermal === "critical" ||
      s?.thermal === "serious",
  };
}

export function trendFields(points: readonly MachinePoint[]) {
  return (["cpu", "memory", "swap", "busyTurns"] as const).filter((field) =>
    points.some((point) => point[field] !== null),
  );
}
export function trend(
  points: readonly MachinePoint[],
  minutes: 30 | 1440,
  field: "cpu" | "memory" | "busyTurns" | "swap",
  count = 48,
) {
  const end = points.at(-1)?.at ?? 0;
  const slots = Array<number | null>(count).fill(null);
  for (const point of points) {
    const i = count - 1 - Math.floor(((end - point.at) * count) / (minutes * 60000));
    const n = point[field];
    if (i >= 0 && i < count && n !== null) slots[i] = Math.max(slots[i] ?? 0, n);
  }
  const max = Math.max(1, ...slots.map((n) => n ?? 0));
  return slots.map((n, slot) => ({ slot, ratio: n === null ? null : n / max }));
}
