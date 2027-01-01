import { EnvironmentId, PlanId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import {
  activeProposedPlan,
  homeEntriesByRoom,
  homeApprovalChoices,
  homeJustCleared,
  homeOpenRequests,
  homeReplyArrived,
  homeRequestRef,
  homeRequestsWith,
  openThreadStatus,
  projectHomeOverview,
  homeAttentionEnvironmentIds,
  type HomeEnvironmentLink,
} from "./home-overview.ts";
import { createRequestGate } from "./request-gate.ts";
import type { RoomCard, RoomCardSeat } from "./room-inbox.ts";
import type { EnvironmentThreadShell } from "./state/models.ts";
import type { ThreadPendingUserInput } from "./state/threadRequests.ts";
import { roomConversationStanding, threadConversationStanding } from "./workspace-conversations.ts";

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
    unread: false,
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
  const input: Parameters<typeof projectHomeOverview>[0] = {
    threads,
    rooms: options.rooms ?? [],
    environments: [
      { environmentId: MAC, link: "live" },
      { environmentId: MINI, link: options.mini ?? "live" },
    ],
    environmentId: options.environmentId ?? null,
    now: NOW,
  };
  const result = projectHomeOverview(input);
  expect(homeAttentionEnvironmentIds(input)).toEqual(result.attentionEnvironmentIds);
  return result;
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

  it("keeps inherited work and questions visible when the new lead thread is idle", () => {
    const lead = thread("lead");
    const card = room("covers", [lead]);
    const live = {
      ...card,
      lead: { ...card.lead, hasActiveChildren: true, tone: "working" as const },
    };
    expect(ids(overview([lead], { rooms: [live] }).running)).toEqual(["lead"]);
    expect(roomConversationStanding(live, NOW)).toMatchObject({ running: true, waits: false });
    const asking = { ...live, lead: { ...live.lead, tone: "attention" as const } };
    expect(ids(overview([lead], { rooms: [asking] }).waiting)).toEqual(["lead"]);
    expect(roomConversationStanding(asking, NOW)).toMatchObject({ running: true, waits: true });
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

  it("lists a room once, for what matters most of all its members do", () => {
    const listed = (members: ReadonlyArray<EnvironmentThreadShell>) => {
      const alone = [thread("alone", finishedRun(at(15))), thread("alone-runs", working(at(4)))];
      const result = overview([...members, ...alone], { rooms: [room("covers", members)] });
      const { running, finished } = homeEntriesByRoom(result);
      return {
        waiting: ids(result.waiting),
        running: running.map(({ entries }) => ids(entries)),
        finished: finished.map(({ entries }) => ids(entries)),
      };
    };
    const lead = thread("lead", finishedRun(at(10)));
    const writer = thread("writer", finishedRun(at(20)));
    const editor = thread("editor", working(at(5)));
    const checker = thread("checker", working(at(6)));
    const asks = thread("asks", { hasPendingApprovals: true });
    expect(listed([lead, writer])).toEqual({
      waiting: [],
      running: [["alone-runs"]],
      finished: [["writer", "lead"], ["alone"]],
    });
    expect(listed([lead, writer, editor, checker])).toEqual({
      waiting: [],
      running: [["checker", "editor"], ["alone-runs"]],
      finished: [["alone"]],
    });
    expect(listed([lead, writer, editor, asks])).toEqual({
      waiting: ["asks"],
      running: [["alone-runs"]],
      finished: [["alone"]],
    });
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
describe("homeReplyArrived", () => {
  const projection = {
    runtimeRequests: [
      { id: "a", feedback: "not this one" },
      { id: "q", answers: { one: "main", many: ["main", "both of them"] } },
    ],
  } as unknown as Parameters<typeof homeReplyArrived>[2];
  it.each([
    ["a", null, " not this one", true],
    ["a", null, "not", false],
    ["q", "one", "main", true],
    ["q", "many", "both of them", true],
    ["q", "one", "both of them", false],
  ] as const)("%s %s: %s", (id, questionId, text, arrived) => {
    expect(homeReplyArrived(id, { questionId, text }, projection)).toBe(arrived);
  });
});

it("offers the newest open plan once it is written, with its text from the timeline", () => {
  const offered = (newest: "active" | "draft" | "completed" | "superseded") =>
    activeProposedPlan({
      plans: [
        { id: "z-old", kind: "proposed_plan", status: "active", markdown: "Old" },
        {
          id: "a-new",
          kind: "proposed_plan",
          status: newest,
          markdown: "",
          detailInTurnItem: true,
        },
      ],
      visibleTurnItems: [
        { item: { type: "proposed_plan", planId: "z-old", markdown: "Old" } },
        { item: { type: "proposed_plan", planId: "a-new", markdown: "New" } },
        { item: { type: "assistant_message", text: "Ready." } },
      ],
    } as never);
  expect(offered("active")).toEqual({ planId: "a-new", markdown: "New" });
  expect(offered("draft")).toBeNull();
  expect(offered("completed")).toBeNull();
  expect(offered("superseded")).toEqual({ planId: "z-old", markdown: "Old" });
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

  it("lists whoever asked first before the rest, also one on its way out", () => {
    const asks = (id: string, minute: number) => ({ ...approval(id), createdAt: at(minute) });
    const question = { ...asks("question", 1), questions: [] } as unknown as ThreadPendingUserInput;
    const requests = homeOpenRequests({
      thread: { environmentId: MAC, threadId: ThreadId.make("lead") },
      pending: { approvals: [asks("late", 4), asks("middle", 3)], userInputs: [question] },
      children: [
        {
          thread: { environmentId: MINI, threadId: ThreadId.make("subagent") },
          title: "Run the tests",
          approval: asks("theirs", 2),
        },
      ],
      plan: { planId: PlanId.make("plan"), markdown: "# Plan" },
    });
    const ids = (all: typeof requests) => all.map((request) => homeRequestRef(request).id);
    expect(ids(requests)).toEqual(["question", "theirs", "middle", "late", "plan"]);
    const middle = requests[2]!;
    const others = requests.filter((request) => request !== middle);
    expect(ids(homeRequestsWith(others, middle))).toEqual(ids(requests));
    expect(homeRequestsWith(requests, middle)).toBe(requests);
  });

  it("only ever allows once", () => {
    const always = { decision: "acceptAlways" as const, label: "Always" };
    const session = { decision: "acceptForSession" as const, label: "Session" };
    const project = { decision: "accept" as const, label: "Project", scope: "project" as const };
    const cancel = { decision: "cancel" as const, label: "Cancel" };
    expect(homeApprovalChoices({ options: [always, session, project, cancel] })).toMatchObject({
      accept: null,
      decline: "cancel",
      others: [always, session, project],
    });
    expect(
      homeApprovalChoices({ options: [session, { decision: "accept", label: "Once" }] }),
    ).toMatchObject({ accept: "accept", decline: null, others: [session] });
    expect(homeApprovalChoices({ supportsFeedback: true })).toEqual({
      accept: "accept",
      acceptWarning: null,
      decline: "decline",
      takesFeedback: true,
      others: [{ decision: "acceptForSession", label: null }],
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

it("has a room wait while a member's plan does, until the user puts it away", () => {
  const plan = (overrides: Partial<EnvironmentThreadShell> = {}) =>
    thread("planner", {
      ...finishedRun(at(3)),
      interactionMode: "plan",
      hasActionableProposedPlan: true,
      ...overrides,
    });
  const waits = (member: EnvironmentThreadShell) =>
    roomConversationStanding(room("Covers", [thread("lead"), member]), NOW);
  expect(waits(plan())).toMatchObject({ waits: true, waitingSinceMs: Date.parse(at(3)) });
  expect(waits(plan({ settledOverride: "settled" })).waits).toBe(false);
  expect(waits(plan({ snoozedAt: at(4), snoozedUntil: "2026-01-03T09:00:00.000Z" })).waits).toBe(
    false,
  );
});

it("lets a thread put off for later wait again once it asks something new", () => {
  const waits = (asks: Partial<EnvironmentThreadShell>) =>
    threadConversationStanding(
      thread("member", {
        latestUserMessageAt: at(1),
        snoozedAt: at(5),
        snoozedUntil: "2026-01-03T09:00:00.000Z",
        ...asks,
      }),
      NOW,
    ).waits;
  expect(waits({ hasPendingUserInput: true, pendingUserInputAt: at(3) })).toBe(false);
  expect(waits({ hasPendingUserInput: true, pendingUserInputAt: at(7) })).toBe(true);
  expect(waits({ hasPendingApprovals: true })).toBe(true);
});

describe("openThreadStatus", () => {
  const seen = { lastVisitedAt: at(50) };
  const planReady = {
    ...finishedRun(at(10)),
    interactionMode: "plan",
    hasActionableProposedPlan: true,
  } as Partial<EnvironmentThreadShell>;
  it.each<
    [string, Partial<EnvironmentThreadShell>, EnvironmentThreadShell["connectionPhase"], unknown]
  >([
    ["a finished run on a machine that is gone", finishedRun(at(10)), "offline", "offline"],
    ["a request on a machine that is gone", { hasPendingApprovals: true }, "error", "offline"],
    ["an approval", { hasPendingApprovals: true }, "connected", "needs-user"],
    ["a question", { hasPendingUserInput: true }, "connected", "needs-user"],
    ["a plan to confirm", planReady, "connected", "needs-user"],
    ["running work", working(at(10)), "connected", "working"],
    ["work that waits for other chats", working(at(10), true), "connected", "waiting"],
    [
      "a failure",
      {
        ...finishedRun(at(10), "failed"),
        runtime: { status: "failed" } as EnvironmentThreadShell["runtime"],
      },
      "connected",
      "failed",
    ],
    [
      "a used up limit",
      {
        ...finishedRun(at(10), "failed"),
        runtime: {
          status: "failed",
          lastErrorClass: "usage_limit",
        } as EnvironmentThreadShell["runtime"],
      },
      "connected",
      "limited",
    ],
    ["a stopped run", finishedRun(at(10), "interrupted"), "connected", null],
    ["a finished run", finishedRun(at(10)), "connected", "done"],
    ["a chat without a run", {}, "connected", null],
  ])("names %s", (id, state, phase, expected) => {
    expect(openThreadStatus(thread(id, { ...state, ...seen }), phase)).toBe(expected);
  });
});
