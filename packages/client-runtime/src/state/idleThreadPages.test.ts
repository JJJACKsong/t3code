import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { createIdleThreadIndex } from "./idleThreadPages.ts";

const environmentId = EnvironmentId.make("environment-1");
const now = "2026-06-01T01:00:00.000Z";

function thread(
  id: string,
  state: "working" | "idle",
  options: {
    readonly run?: string;
    readonly status?: "running" | "waiting";
    readonly hasPendingApprovals?: boolean;
    readonly settled?: boolean;
    readonly snoozedUntil?: string;
  } = {},
) {
  const working = state === "working";
  const runId = RunId.make(options.run ?? "run-1");
  return {
    id: ThreadId.make(id),
    environmentId,
    hasActionableProposedPlan: false,
    hasPendingApprovals: options.hasPendingApprovals ?? false,
    hasPendingUserInput: false,
    interactionMode: "default" as const,
    settledOverride: options.settled ? ("settled" as const) : null,
    snoozedUntil: options.snoozedUntil ?? null,
    latestRun: {
      runId,
      status: options.status ?? (working ? ("running" as const) : ("completed" as const)),
      requestedAt: null,
      startedAt: null,
      completedAt: working ? null : "2026-06-01T00:30:00.000Z",
      assistantMessageId: null,
    },
    runtime: {
      status: working ? ("running" as const) : ("completed" as const),
      activeRunId: working ? runId : null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: "2026-06-01T00:00:00.000Z",
    },
  };
}

const ids = (result: ReturnType<ReturnType<typeof createIdleThreadIndex>["update"]>) =>
  result.map((ref) => ref.threadId);

describe("createIdleThreadIndex", () => {
  it("skips unchanged rows and resets the baseline only on catalog removal", () => {
    const index = createIdleThreadIndex();
    let reads = 0;
    const row = thread("a", "working");
    const tracked = {
      ...row,
      get latestRun() {
        reads++;
        return row.latestRun;
      },
    };
    index.update([tracked], now);
    const before = reads;
    expect(ids(index.update([tracked, thread("b", "idle")], now))).toEqual(["b"]);
    expect(reads).toBe(before);
    index.update([], now, { entries: new Map() });
    expect(ids(index.update([thread("a", "idle")], now))).toEqual([]);
  });

  it("returns a thread that stopped working or appeared since its environment was first listed", () => {
    const index = createIdleThreadIndex();
    const first = index.update([thread("a", "working"), thread("b", "idle")], now);
    expect(ids(first)).toEqual([]);

    const second = index.update(
      [thread("a", "idle"), thread("b", "idle"), thread("new", "idle")],
      now,
    );
    expect(ids(second)).toEqual(["a", "new"]);

    expect(ids(index.update([thread("a", "idle")], now))).toEqual([]);
  });

  it("returns a thread that finished while it was off the list, and only then", () => {
    const index = createIdleThreadIndex();
    const rows = [thread("a", "working"), thread("b", "idle")];
    index.update(rows, now);
    index.update([], now);
    const back = [thread("a", "idle"), thread("b", "idle")];
    expect(ids(index.update(back, now))).toEqual(["a"]);
  });

  it("keeps all listed rows across a reorder, then bounds the history of missing rows", () => {
    const index = createIdleThreadIndex();
    const rows = Array.from({ length: 513 }, (_, i) => thread(String(i), "idle"));
    index.update(rows, now);
    expect(index.update(rows.toReversed(), now)).toEqual([]);
    index.update([], now);
    expect(ids(index.update([rows[0]!, rows[512]!], now))).toEqual(["512"]);
  });

  it("waits for the run to finish while a guest request is pending", () => {
    const index = createIdleThreadIndex();
    index.update([thread("a", "working")], now);
    const waiting = index.update([{ ...thread("a", "working"), pendingGuestMessageCount: 1 }], now);
    expect(ids(waiting)).toEqual([]);
    expect(ids(index.update([thread("a", "idle")], now))).toEqual(["a"]);
  });

  it("returns an idle thread whose run changed between updates", () => {
    const index = createIdleThreadIndex();
    index.update([thread("a", "idle", { run: "run-1" })], now);
    expect(ids(index.update([thread("a", "idle", { run: "run-2" })], now))).toEqual(["a"]);
  });

  it("skips settled and snoozed threads", () => {
    const index = createIdleThreadIndex();
    index.update(
      [thread("settled", "working"), thread("snoozed", "working"), thread("listed", "working")],
      now,
    );
    const second = index.update(
      [
        thread("settled", "idle", { settled: true }),
        thread("snoozed", "idle", { snoozedUntil: "2026-06-02T00:00:00.000Z" }),
        thread("listed", "idle"),
      ],
      now,
    );
    expect(ids(second)).toEqual(["listed"]);
  });

  it("returns a paused thread once its run finishes between updates", () => {
    const index = createIdleThreadIndex();
    index.update([thread("a", "working", { hasPendingApprovals: true })], now);
    const stillPaused = index.update(
      [thread("a", "working", { hasPendingApprovals: true, status: "waiting" })],
      now,
    );
    expect(ids(stillPaused)).toEqual([]);
    expect(ids(index.update([thread("a", "idle")], now))).toEqual(["a"]);
  });
});
