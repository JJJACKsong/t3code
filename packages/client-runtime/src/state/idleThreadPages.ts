import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentCatalogState } from "./connections.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { isThreadRunWorking } from "./threadInbox.ts";
import { effectiveSnoozed } from "./threadSettled.ts";

// A reconnect after a long absence can report many finished threads at once.
const MAX_IDLE_PAGES_PER_UPDATE = 8;

type ListedThread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "settledOverride"> &
  Parameters<typeof isThreadRunWorking>[0] &
  Parameters<typeof effectiveSnoozed>[0];

interface SeenThread {
  readonly working: boolean;
  readonly runId: string | null;
  readonly finished: boolean;
}

const MAX_ABSENT_PER_ENVIRONMENT = 512;

export function createIdleThreadIndex() {
  const environments = new Map<
    EnvironmentId,
    {
      initialized: boolean;
      active: Map<string, SeenThread>;
      absent: Map<string, SeenThread>;
    }
  >();
  let previousRows: ReadonlyArray<ListedThread> = [];

  function update(
    threads: ReadonlyArray<ListedThread>,
    now: string,
    catalog?: Pick<EnvironmentCatalogState, "entries">,
  ): ReadonlyArray<ScopedThreadRef> {
    if (catalog) {
      for (const id of environments.keys()) {
        if (!catalog.entries.has(id)) environments.delete(id);
      }
    }
    if (threads === previousRows) return [];
    // Only displaced rows can have left. Restore them before trimming so a reorder is lossless.
    for (let i = 0; i < previousRows.length; i++) {
      const old = previousRows[i]!;
      const next = threads[i];
      if (old === next || (old.id === next?.id && old.environmentId === next.environmentId))
        continue;
      const env = environments.get(old.environmentId);
      const row = env?.active.get(old.id);
      if (env && row) {
        env.active.delete(old.id);
        env.absent.set(old.id, row);
      }
    }
    const idle: ListedThread[] = [];
    for (let i = 0; i < threads.length; i++) {
      const thread = threads[i]!;
      if (thread === previousRows[i]) continue;
      let env = environments.get(thread.environmentId);
      if (!env) {
        env = { initialized: false, active: new Map(), absent: new Map() };
        environments.set(thread.environmentId, env);
      }
      const previous = env.active.get(thread.id) ?? env.absent.get(thread.id);
      const restored = env.absent.delete(thread.id);
      const working = isThreadRunWorking(thread);
      const runId = thread.latestRun?.runId ?? null;
      const finished = thread.latestRun?.completedAt != null;
      if (
        previous?.working === working &&
        previous.runId === runId &&
        previous.finished === finished
      ) {
        if (restored) env.active.set(thread.id, previous);
        continue;
      }
      env.active.set(thread.id, { working, runId, finished });
      if (working || (!previous && (!finished || !env.initialized))) continue;
      if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
      idle.push(thread);
    }
    previousRows = threads;
    for (const env of environments.values()) {
      env.initialized = true;
      while (env.absent.size > MAX_ABSENT_PER_ENVIRONMENT) {
        env.absent.delete(env.absent.keys().next().value!);
      }
    }
    const finishedAt = (thread: ListedThread) => thread.latestRun?.completedAt ?? "";
    return idle
      .sort((left, right) => finishedAt(right).localeCompare(finishedAt(left)))
      .slice(0, MAX_IDLE_PAGES_PER_UPDATE)
      .map((thread) => ({ environmentId: thread.environmentId, threadId: thread.id }));
  }
  return { update };
}

/**
 * Calls `save` for each listed thread as it stops working, whatever screen shows, so its latest
 * page is on the device before the user opens it. Returns the stop.
 */
export function startIdleThreadPageSaver(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly registry: AtomRegistry.AtomRegistry;
  /** The rows a thread list can show: no archived rows and no subagents shown under a parent. */
  readonly threadsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly save: (ref: ScopedThreadRef) => void;
}): () => void {
  const index = createIdleThreadIndex();
  const source = Atom.make((get) => ({
    threads: get(input.threadsAtom),
    catalog: get(input.catalogValueAtom),
  }));
  return input.registry.subscribe(
    source,
    ({ threads, catalog }) => {
      // oxlint-disable-next-line effecttsgo/global-date -- Atom subscriptions run outside an Effect runtime
      for (const ref of index.update(threads, new Date().toISOString(), catalog)) input.save(ref);
    },
    { immediate: true },
  );
}
