import { EnvironmentId, NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import { MachineSnapshot, MachineTarget } from "@t3tools/contracts/machineMonitor";
import { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import * as Schema from "effect/Schema";
import type { Host } from "./targets.ts";

export interface SnapshotStorage {
  read: () => Promise<string | null>;
  save: (data: string) => Promise<void>;
}

const StoredReading = Schema.Struct({
  id: EnvironmentId,
  sample: Schema.optionalKey(MachineSnapshot),
  basic: Schema.optionalKey(HostResourcesSnapshot),
  via: Schema.NullOr(EnvironmentId),
  linkedAt: Schema.NullOr(NonNegativeInt),
  receivedAt: NonNegativeInt,
});
type Reading = typeof StoredReading.Type;
const HostDirectory = Schema.Struct({
  host: EnvironmentId,
  links: Schema.Array(MachineTarget).check(Schema.isMaxLength(128)),
});
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      directory: Schema.Array(HostDirectory).check(Schema.isMaxLength(128)),
      readings: Schema.Array(StoredReading).check(Schema.isMaxLength(128)),
    }),
  ),
);

export function persistedSnapshot(data: MachineSnapshot): MachineSnapshot {
  return { ...data, recent: [], day: [], runtime: { ...data.runtime, providers: [] } };
}

function compact(entry: Reading): Reading {
  const { id, receivedAt, via, linkedAt, basic, sample } = entry;
  if (sample) return { id, receivedAt, via, linkedAt, sample: persistedSnapshot(sample) };
  if (!basic) return { id, receivedAt, via, linkedAt };
  const { disks: _private, ...summary } = basic;
  return { id, receivedAt, via, linkedAt, basic: summary };
}

export function createFleetCache(storage: SnapshotStorage, now: () => number) {
  const directory = new Map<EnvironmentId, readonly MachineTarget[]>();
  const readings = new Map<EnvironmentId, Reading>();
  const listeners = new Set<() => void>();
  let hydrated = false;
  let dirty = false,
    firstReading = false,
    lastWrite = -Infinity;
  let pending = Promise.resolve();
  let loading: Promise<void> | undefined;
  const hydrate = () =>
    (loading ??= storage
      .read()
      .then((raw) => {
        if (!raw) return;
        const parsed = decode(raw);
        if (parsed._tag === "None") return;
        for (const { host, links } of parsed.value.directory) directory.set(host, links);
        for (const entry of parsed.value.readings) readings.set(entry.id, compact(entry));
      })
      .catch(() => undefined)
      .then(() => {
        hydrated = true;
      }));
  const flush = (force = false) => {
    const at = now();
    if (!dirty || (!force && !firstReading && at - lastWrite < 300000)) return pending;
    dirty = false;
    firstReading = false;
    if (!force) lastWrite = at;
    const data = JSON.stringify({
      directory: [...directory]
        .slice(-128)
        .map(([host, links]) => ({ host, links: links.slice(0, 128) })),
      readings: [...readings.values()].slice(-128).map(compact),
    });
    pending = pending
      .then(() => storage.save(data))
      .catch(() => {
        dirty = true;
        lastWrite = -Infinity;
      });
    return pending;
  };
  const forget = (id: EnvironmentId) => {
    if (readings.delete(id)) dirty = true;
  };
  const prune = (host: EnvironmentId, links: readonly MachineTarget[]) => {
    for (const entry of readings.values()) {
      if (
        entry.via === host &&
        !links.some(
          (l) =>
            l.environmentId === entry.id && !l.expired && (l.linkedAt ?? null) === entry.linkedAt,
        )
      )
        forget(entry.id);
    }
  };
  const reconcile = (hosts: readonly Host[]) => {
    const previousSize = directory.size + readings.size;
    const saved = new Set(hosts.map((h) => h.id));
    for (const id of directory.keys())
      if (!saved.has(id) || hosts.some((h) => h.id === id && h.denied)) {
        directory.delete(id);
        prune(id, []);
        dirty = true;
      }
    for (const reading of readings.values()) {
      if (
        (reading.sample && reading.sample.environmentId !== reading.id) ||
        (reading.via === null
          ? !saved.has(reading.id)
          : !directory
              .get(reading.via)
              ?.some(
                (link) =>
                  link.environmentId === reading.id &&
                  !link.expired &&
                  (link.linkedAt ?? null) === reading.linkedAt,
              )) ||
        now() - reading.receivedAt > 7 * 86400000
      )
        forget(reading.id);
    }
    return flush(previousSize !== directory.size + readings.size);
  };
  const replace = (host: EnvironmentId, links: readonly MachineTarget[]) => {
    const previous = directory.get(host);
    if (JSON.stringify(previous ?? []) === JSON.stringify(links)) return;
    directory.set(host, links);
    prune(host, links);
    dirty = true;
    // Link changes invalidate older pairings immediately, independently of the reading write limit.
    void flush(true);
  };
  const unlink = async (via: EnvironmentId, id: EnvironmentId) => {
    if (!hydrated) await hydrate();
    // Replace the list even when empty so an older discovery cannot restore a revoked route.
    const links = directory.get(via) ?? [];
    const remaining = links.filter((link) => link.environmentId !== id);
    directory.set(via, remaining);
    if (readings.get(id)?.via === via) forget(id);
    if (links.length !== remaining.length) dirty = true;
    const saved = flush(true);
    for (const sync of listeners) sync();
    await saved;
  };
  const onUnlink = (sync: () => void) => {
    listeners.add(sync);
    return () => listeners.delete(sync);
  };
  const remember = (entry: Omit<Reading, "receivedAt">) => {
    if (readings.size < 128 && !readings.has(entry.id)) firstReading = true;
    readings.delete(entry.id);
    readings.set(entry.id, { ...entry, receivedAt: now() });
    if (readings.size > 128) {
      const oldest = readings.keys().next();
      if (!oldest.done) readings.delete(oldest.value);
    }
    dirty = true;
  };
  return {
    hydrate,
    flush,
    unlink,
    onUnlink,
    remember,
    forget,
    reconcile,
    replace,
    directory,
    readings,
  };
}
export type FleetCache = ReturnType<typeof createFleetCache>;
