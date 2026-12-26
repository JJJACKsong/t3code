import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MachineTarget } from "@t3tools/contracts/machineMonitor";
import { fleetEnvironmentNodeId } from "../environmentsMap.ts";

export interface Host {
  id: EnvironmentId;
  label: string;
  enabled: boolean;
  connected: boolean;
  monitor: boolean;
  legacy: boolean;
  discover: boolean;
  denied?: boolean;
}
export interface Target {
  id: EnvironmentId;
  label: string;
  direct: Host | null;
  via: Host[];
  expired: boolean;
}
export function fleetTargets(
  hosts: readonly Host[],
  lists: ReadonlyMap<EnvironmentId, readonly MachineTarget[]>,
) {
  const nodes = new Map<string, Target>();
  for (const host of hosts) {
    nodes.set(fleetEnvironmentNodeId(host.id), {
      id: host.id,
      label: host.label,
      direct: host,
      via: [],
      expired: false,
    });
  }
  for (const host of hosts) {
    if (host.denied) continue;
    for (const peer of lists.get(host.id) ?? []) {
      if (peer.environmentId === host.id) continue;
      const key = fleetEnvironmentNodeId(peer.environmentId);
      const row: Target = nodes.get(key) ?? {
        id: peer.environmentId,
        label: peer.label,
        direct: null,
        via: [],
        expired: peer.expired,
      };
      if (!peer.expired && row.direct?.enabled !== false && !row.via.includes(host)) {
        row.via.push(host);
        row.expired = false;
      }
      nodes.set(key, row);
    }
  }
  return [...nodes.values()];
}

export function routesFor(target: Target) {
  if (target.direct?.enabled === false) return [];
  if (target.direct?.connected) return [target.direct];
  return target.via.filter(
    (host) => host.enabled && host.connected && host.discover && host.monitor,
  );
}

export function retryDelay(failures: number) {
  return Math.min(300000, 15000 * 2 ** Math.min(5, Math.max(0, failures)));
}
