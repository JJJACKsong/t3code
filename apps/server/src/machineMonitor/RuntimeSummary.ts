import type { MachineRuntime } from "@t3tools/contracts/machineMonitor";

export interface ResidentSession {
  readonly runtime: { readonly providerSession: { readonly driver: string } };
  readonly busyTurns: ReadonlySet<string>;
  readonly attachedThreadIds: ReadonlySet<string>;
}
export function summarizeSessions(entries: Iterable<ResidentSession>) {
  const providers = new Map<string, { name: string; sessions: number; busyTurns: number }>();
  const threads = new Set<string>();
  let sessions = 0,
    busyTurns = 0;
  for (const entry of entries) {
    const name = entry.runtime.providerSession.driver;
    const row = providers.get(name) ?? { name, sessions: 0, busyTurns: 0 };
    sessions++;
    row.sessions++;
    busyTurns += entry.busyTurns.size;
    row.busyTurns += entry.busyTurns.size;
    providers.set(name, row);
    for (const id of entry.attachedThreadIds) threads.add(id);
  }
  const summary: MachineRuntime = {
    sessions,
    busyTurns,
    providers: [...providers.values()],
    subagents: null,
  };
  return { summary, threads: [...threads] };
}
