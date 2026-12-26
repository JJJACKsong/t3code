import { EnvironmentId, PlanId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import {
  applyHomeAnswers,
  homeAnswerKeys,
  homeApprovalChoices,
  homeJustCleared,
  homeNamedRequestKeys,
  homeOpenRequests,
  mergeHomeConversations,
  messageHeadline,
  projectHomeOverview,
  type HomeEnvironmentLink,
} from "./home-overview.ts";
import { createRequestGate } from "./request-gate.ts";
import type { RoomCard, RoomCardSeat } from "./room-inbox.ts";
import type { EnvironmentThreadShell } from "./state/models.ts";

const MAC = EnvironmentId.make("mac");
const MINI = EnvironmentId.make("mini");
const NOW = "2026-01-02T12:00:00.000Z";
const at = (minute: number) => `2026-01-02T11:${String(minute).padStart(2, "0")}:00.000Z`;

function thread(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: MAC,
    id: ThreadId.make(id),
    title: id,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    archivedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    snoozedAt: null,
    updatedAt: at(0),
    lastVisitedAt: at(0),
    source: { pendingRuntimeRequest: null },
    ...overrides,
  } as EnvironmentThreadShell;
}

const working = (startedAt: string, blocked = false) =>
  ({
    runtime: { status: "running", activeRunId: "run", activityStartedAt: startedAt },
    blockedOnThreadWait: blocked,
  }) as unknown as Partial<EnvironmentThreadShell>;
const finishedRun = (completedAt: string, status = "completed") =>
  ({
    latestRun: { runId: "run", status, completedAt },
  }) as unknown as Partial<EnvironmentThreadShell>;

function room(title: string, threads: ReadonlyArray<EnvironmentThreadShell>): RoomCard {
  const seats = threads.map((item, index): RoomCardSeat => ({
    key: `${item.environmentId}:${item.id}`,
    environmentId: item.environmentId,
    threadId: item.id,
    name: item.title,
    isLead: index === 0,
    tone: item.hasPendingApprovals ? "attention" : "idle",
    thread: item,
    projectTitle: null,
  }));
  return {
    roomId: RoomId.make(title),
    key: `${MAC}:${title}`,
    environmentId: MAC,
    title,
    status: seats.some((seat) => seat.tone === "attention") ? "attention" : "idle",
    lead: seats[0]!,
    members: seats.slice(1),
    toneCounts: { attention: 0, failed: 0, working: 0, done: 0, idle: 0 },
    projectTitles: [],
    projectKeys: new Set(),
    latestActivityMs: Date.parse(at(5)),
  };
}

function overview(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: {
    readonly rooms?: ReadonlyArray<RoomCard>;
    readonly mini?: HomeEnvironmentLink;
    readonly environmentId?: EnvironmentId | null;
  } = {},
) {
  return projectHomeOverview({
    threads,
    rooms: options.rooms ?? [],
    environments: [
      { environmentId: MAC, link: "live" },
      { environmentId: MINI, link: options.mini ?? "live" },
    ],
    environmentId: options.environmentId ?? null,
    now: NOW,
  });
}

const ids = (entries: ReadonlyArray<{ readonly threadId: ThreadId }>) =>
  entries.map((entry) => entry.threadId);

describe("projectHomeOverview", () => {
  it("puts each thread in one list and the longest wait first", () => {
    const result = overview([
      // Asks while its run goes on and an earlier result is unseen.
      thread("asks-late", {
        ...working(at(1)),
        ...finishedRun(at(2)),
        hasPendingUserInput: true,
        pendingUserInputAt: at(30),
      }),
      thread("asks-early", { hasPendingUserInput: true, pendingUserInputAt: at(10) }),
      thread("runs", { ...working(at(20)), ...finishedRun(at(3)) }),
      thread("runs-newer", working(at(25))),
      thread("done", finishedRun(at(15))),
      thread("failed", finishedRun(at(16), "failed")),
      thread("seen", { ...finishedRun(at(15)), lastVisitedAt: at(15) }),
      thread("imported", { ...finishedRun(at(15), "failed"), lastVisitedAt: null }),
      thread("put-away", { ...finishedRun(at(15)), settledOverride: "settled" }),
    ]);
    expect(result.standing).toBe("waiting");
    expect(ids(result.waiting)).toEqual(["asks-early", "asks-late"]);
    expect(ids(result.running)).toEqual(["runs-newer", "runs"]);
    expect(result.finished.map((entry) => [entry.threadId, entry.outcome])).toEqual([
      ["failed", "failed"],
      ["done", "completed"],
    ]);
  });

  it("asks for a plan until it is confirmed, put away or worked on", () => {
    const plan = (overrides: Partial<EnvironmentThreadShell> = {}) =>
      thread("plan", {
        ...finishedRun(at(15)),
        interactionMode: "plan",
        hasActionableProposedPlan: true,
        lastVisitedAt: at(20),
        ...overrides,
      });
    const waiting = overview([plan()]).waiting;
    expect(waiting).toMatchObject([{ request: "plan", sinceMs: Date.parse(at(15)) }]);
    expect(overview([plan({ interactionMode: "default" })]).standing).toBe("clear");
    expect(overview([plan({ settledOverride: "settled" })]).standing).toBe("clear");
    const revising = overview([
      plan({
        ...working(at(30)),
        latestRun: { runId: "run", status: "running", completedAt: null },
      } as unknown as Partial<EnvironmentThreadShell>),
    ]);
    expect(revising.waiting).toEqual([]);
    expect(ids(revising.running)).toEqual(["plan"]);
  });

  it("leaves a thread put off for later out until it asks something new", () => {
    const later = { snoozedAt: at(40), snoozedUntil: "2026-01-03T09:00:00.000Z" };
    const asks = (askedAt: string) =>
      thread("asks", { hasPendingUserInput: true, pendingUserInputAt: askedAt, ...later });
    const result = overview([asks(at(30)), thread("runs", { ...working(at(20)), ...later })]);
    expect(result).toMatchObject({ standing: "clear", waiting: [], running: [] });
    expect(ids(overview([asks(at(50))]).waiting)).toEqual(["asks"]);
  });

  it("names the room of its members and lists shared work once", () => {
    const lead = thread("lead", working(at(1), true));
    const editor = thread("editor", working(at(2)));
    const subagent = (hasPendingApprovals: boolean) =>
      thread("subagent", {
        hasPendingApprovals,
        lineage: {
          parentThreadId: lead.id,
          relationshipToParent: "subagent",
          rootThreadId: lead.id,
        },
      });
    const quiet = room("Covers", [lead, editor]);
    const result = overview([lead, editor], { rooms: [quiet] });
    expect(result.running.map((entry) => [entry.threadId, entry.room?.title])).toEqual([
      ["editor", "Covers"],
    ]);
    // Alone, the waiting lead still shows that the room is busy.
    expect(ids(overview([lead], { rooms: [room("Covers", [lead])] }).running)).toEqual(["lead"]);

    const asking = { ...lead, pendingSubagentRequest: "approval" as const };
    const seat = subagent(true);
    expect(
      ids(overview([asking, seat], { rooms: [room("Covers", [asking, seat])] }).waiting),
    ).toEqual(["subagent"]);
    // A subagent outside the room is reached through its parent.
    expect(ids(overview([asking, seat]).waiting)).toEqual(["lead"]);
  });

  it("never calls it clear while a machine cannot be reached or is still loading", () => {
    expect(overview([]).standing).toBe("clear");
    expect(overview([], { mini: "syncing" }).standing).toBe("syncing");
    const offline = overview([thread("stale", { environmentId: MINI, ...working(at(1)) })], {
      mini: "offline",
    });
    expect(offline).toMatchObject({
      standing: "unreachable",
      running: [],
      unreachableEnvironmentIds: [MINI],
    });
    expect(overview([], { mini: "offline", environmentId: MAC }).standing).toBe("clear");
  });

  it("scopes to one machine and still points at the others that wait", () => {
    const result = overview(
      [thread("here"), thread("there", { environmentId: MINI, hasPendingApprovals: true })],
      { environmentId: MAC },
    );
    expect(result).toMatchObject({ standing: "clear", waiting: [] });
    expect([...result.attentionEnvironmentIds]).toEqual([MINI]);
  });

  it("celebrates only the last wait across every connected machine", () => {
    const all = (standing: "waiting" | "unreachable" | "syncing" | "clear") => ({
      environmentId: null,
      standing,
    });
    expect(homeJustCleared(all("waiting"), all("clear"))).toBe(true);
    expect(homeJustCleared(all("waiting"), all("unreachable"))).toBe(false);
    expect(homeJustCleared(all("syncing"), all("clear"))).toBe(false);
    expect(homeJustCleared({ ...all("waiting"), environmentId: MAC }, all("clear"))).toBe(false);
    expect(
      homeJustCleared(
        { ...all("waiting"), environmentId: MAC },
        { ...all("clear"), environmentId: MAC },
      ),
    ).toBe(false);
  });
});

const approval = (requestId: string) => ({
  requestId: RuntimeRequestId.make(requestId),
  requestKind: "command" as const,
  createdAt: at(1),
  responseCapability: "live" as const,
});
const ref = (item: EnvironmentThreadShell) => ({
  environmentId: item.environmentId,
  threadId: item.id,
});
const asking = (id: string, requestId: string, overrides: Partial<EnvironmentThreadShell> = {}) =>
  thread(id, {
    hasPendingApprovals: true,
    source: { pendingRuntimeRequest: { id: requestId, kind: "command", createdAt: at(1) } },
    ...overrides,
  } as unknown as Partial<EnvironmentThreadShell>);

describe("applyHomeAnswers", () => {
  const answer = { entryKey: "mac:lead", resumes: true };
  const child = asking("child", "2", { environmentId: MINI });
  const apply = (
    lead: EnvironmentThreadShell,
    answered: ReadonlyArray<string>,
    children: ReadonlyArray<EnvironmentThreadShell>,
    loaded: Partial<Parameters<typeof homeOpenRequests>[0]> = {},
  ) =>
    applyHomeAnswers(
      overview([lead], { mini: "offline" }),
      new Map(answered.map((key) => [key, answer])),
      new Map([
        [
          "mac:lead",
          {
            requests: homeOpenRequests({
              thread: ref(lead),
              pending: null,
              children: [],
              plan: null,
              ...loaded,
            }),
            named: homeNamedRequestKeys(lead, children),
          },
        ],
      ]),
    );

  it("drops an answered request at once, and lists the thread again when it asks once more", () => {
    const answered = apply(asking("lead", "1"), ["mac:lead:1"], []);
    // The other machine cannot say whether something waits there.
    expect(answered).toMatchObject({ standing: "unreachable", waiting: [] });
    expect(ids(answered.running)).toEqual(["lead"]);
    expect(ids(apply(asking("lead", "2"), ["mac:lead:1"], []).waiting)).toEqual(["lead"]);
    // The thread already loaded its next request; its shell is a step behind.
    const pending = { approvals: [approval("2")], userInputs: [] };
    expect(ids(apply(asking("lead", "1"), ["mac:lead:1"], [], { pending }).waiting)).toEqual([
      "lead",
    ]);
  });

  it("keeps the thread listed while a subagent asks, loaded or not", () => {
    const lead = thread("lead", { pendingSubagentRequest: "approval" });
    expect(apply(lead, ["mac:lead:1"], [child])).toMatchObject({
      standing: "waiting",
      waiting: [{ threadId: "lead" }],
    });
    expect(apply(asking("lead", "1"), ["mac:lead:1"], [child]).standing).toBe("waiting");
    expect(apply(lead, ["mini:child:2"], [child]).waiting).toEqual([]);
    const question = thread("lead", { hasPendingUserInput: true });
    expect(apply(question, ["mac:lead:1"], []).standing).toBe("waiting");
  });

  it("hides an answered plan until another run writes one", () => {
    const plan = { planId: PlanId.make("p"), markdown: "# Plan" };
    const planned = (runId: string) =>
      thread("lead", {
        interactionMode: "plan",
        hasActionableProposedPlan: true,
        latestRun: { runId, status: "completed", completedAt: at(1) },
      } as unknown as Partial<EnvironmentThreadShell>);
    const entry = overview([planned("one")]).waiting[0]!;
    const [request] = homeOpenRequests({
      thread: ref(planned("one")),
      pending: null,
      children: [],
      plan,
    });
    const keys = homeAnswerKeys(entry, request!);
    expect(apply(planned("one"), keys, [], { plan }).waiting).toEqual([]);
    expect(apply(planned("one"), keys, []).waiting).toEqual([]);
    expect(ids(apply(planned("two"), keys, []).waiting)).toEqual(["lead"]);
  });
});

describe("homeOpenRequests", () => {
  it("lists a thread's own requests first and names the subagent that asks", () => {
    const lead = { environmentId: MAC, threadId: ThreadId.make("lead") };
    const child = { environmentId: MINI, threadId: ThreadId.make("subagent") };
    const plan = { planId: PlanId.make("p"), markdown: "# Plan" };
    const input = {
      thread: lead,
      pending: { approvals: [approval("1")], userInputs: [] },
      children: [{ thread: child, title: "Run the tests", approval: approval("1") }],
      plan,
    };
    expect(homeOpenRequests(input)).toMatchObject([
      { kind: "approval", key: "mac:lead:1", thread: lead, child: null },
      {
        kind: "approval",
        key: "mini:subagent:1",
        thread: child,
        child: { title: "Run the tests" },
      },
      { kind: "plan", key: "mac:lead:p", thread: lead, child: null },
    ]);
    expect(homeOpenRequests({ ...input, pending: null, children: [], plan: null })).toEqual([]);
  });

  it("only ever allows once", () => {
    const always = { decision: "acceptAlways" as const, label: "Always" };
    const session = { decision: "acceptForSession" as const, label: "Session" };
    const project = { decision: "accept" as const, label: "Project", scope: "project" as const };
    const cancel = { decision: "cancel" as const, label: "Cancel" };
    expect(homeApprovalChoices({ options: [always, session, project, cancel] })).toMatchObject({
      accept: null,
      decline: "cancel",
    });
    expect(
      homeApprovalChoices({ options: [session, { decision: "accept", label: "Once" }] }),
    ).toMatchObject({ accept: "accept", decline: null });
    expect(homeApprovalChoices({ supportsFeedback: true })).toEqual({
      accept: "accept",
      acceptWarning: null,
      decline: "decline",
      takesFeedback: true,
    });
  });
});

it("sends one decision for a double tap, keeps a failure retryable and forgets settled ones", async () => {
  const gate = createRequestGate();
  let release = (_result: { readonly _tag: "Success" | "Failure" }) => {};
  let sends = 0;
  const send = () => {
    sends += 1;
    return new Promise<{ readonly _tag: "Success" | "Failure" }>((resolve) => {
      release = resolve;
    });
  };
  const first = gate.submit("a", () => "live", send);
  expect(await gate.submit("a", () => "live", send)).toBe("busy");
  release({ _tag: "Failure" });
  expect(await first).toBe("failed");
  expect(gate.snapshot().get("a")).toBe("failed");

  const retry = gate.submit("a", () => "live", send);
  release({ _tag: "Success" });
  expect(await retry).toBe("sent");
  expect(await gate.submit("a", () => "live", send)).toBe("sent");
  expect(await gate.submit("b", () => "offline", send)).toBe("offline");
  expect(sends).toBe(2);
  gate.retain(new Set());
  expect(gate.snapshot().size).toBe(0);
});

it("merges rooms and threads with those waiting on top, then the pins as ordered", () => {
  const asks = thread("asks", { hasPendingApprovals: true, latestUserMessageAt: at(1) });
  const recent = thread("recent", { latestUserMessageAt: at(9) });
  const old = thread("old", { latestUserMessageAt: at(2) });
  const pinnedOld = thread("pinned-old", { latestUserMessageAt: at(1) });
  const pinnedNew = thread("pinned-new", { latestUserMessageAt: at(8) });
  const merged = mergeHomeConversations(
    [room("Covers", [thread("lead")])],
    [
      { threads: [pinnedOld], pinned: true },
      { threads: [pinnedNew], pinned: true },
      // A group stays together and sorts by its latest thread.
      { threads: [old, recent], pinned: false },
      { threads: [asks], pinned: false },
    ],
    NOW,
  );
  expect(
    merged.map((entry) =>
      entry.type === "room" ? entry.card.title : entry.item.threads.map((item) => item.id).join(),
    ),
  ).toEqual(["asks", "pinned-old", "pinned-new", "old,recent", "Covers"]);
});

it("puts a room on top while a member's plan waits, until the user puts it away", () => {
  const plan = (overrides: Partial<EnvironmentThreadShell> = {}) =>
    thread("planner", {
      ...finishedRun(at(3)),
      interactionMode: "plan",
      hasActionableProposedPlan: true,
      ...overrides,
    });
  const first = (member: EnvironmentThreadShell) => {
    const recent = { threads: [thread("recent", { latestUserMessageAt: at(9) })], pinned: false };
    return mergeHomeConversations([room("Covers", [thread("lead"), member])], [recent], NOW)[0]!
      .type;
  };
  expect(first(plan())).toBe("room");
  expect(first(plan({ settledOverride: "settled" }))).toBe("threads");
  expect(first(plan({ snoozedAt: at(4), snoozedUntil: "2026-01-03T09:00:00.000Z" }))).toBe(
    "threads",
  );
});

it("keeps a member put off for later off the top until it asks something new", () => {
  const recent = thread("recent", { latestUserMessageAt: at(9) });
  const first = (asks: Partial<EnvironmentThreadShell>) => {
    const member = thread("member", {
      latestUserMessageAt: at(1),
      snoozedAt: at(5),
      snoozedUntil: "2026-01-03T09:00:00.000Z",
      ...asks,
    });
    const items = [recent, member].map((item) => ({ threads: [item], pinned: false }));
    const [top] = mergeHomeConversations([], items, NOW);
    return top?.type === "threads" ? top.item.threads[0]?.id : null;
  };
  expect(first({ hasPendingUserInput: true, pendingUserInputAt: at(3) })).toBe("recent");
  expect(first({ hasPendingUserInput: true, pendingUserInputAt: at(7) })).toBe("member");
  expect(first({ hasPendingApprovals: true })).toBe("member");
});

it("reads the first line that says something out of a message", () => {
  expect(messageHeadline("\n---\n## **Done**: see [the PR](https://x.y/1)\nmore")).toBe(
    "Done: see the PR",
  );
  expect(messageHeadline("```ts\nconst a = 1;\n```\n- `a` 写好了")).toBe("a 写好了");
  expect(messageHeadline("```\nonly code\n```")).toBe("only code");
});
