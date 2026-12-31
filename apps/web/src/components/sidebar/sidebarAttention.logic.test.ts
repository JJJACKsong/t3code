import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomId, type ProjectRoomSummary } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { SidebarSection } from "../Sidebar.logic";
import {
  holdSidebarAttention,
  projectSidebarAttention,
  type SidebarAttentionRow,
} from "./sidebarAttention.logic";
import { holdSidebarRooms, projectSidebarRooms, scopeSidebarRooms } from "./sidebarRooms.logic";

const MAC = EnvironmentId.make("mac");
const MINI = EnvironmentId.make("mini");

const row = (
  key: string,
  group: SidebarAttentionRow["group"],
  atMs: number,
): SidebarAttentionRow => ({
  key,
  group,
  request: null,
  atMs,
  failed: false,
  pastOriginFilter: false,
});

const UNFILTERED = {
  launchingThreadKeys: [],
  origin: "all",
  delegatedUnderParent: new Set<string>(),
  openPastFilterKey: null,
  roomCards: [],
  environments: [
    { environmentId: MAC, link: "live" },
    { environmentId: MINI, link: "live" },
  ],
  environmentId: null,
  scopedProjectKeys: null,
  localVisitedAtByKey: {},
  now: "2026-01-01T00:00:00.000Z",
} as const;

const RUNNING = {
  status: "running",
  activeRunId: RunId.make("run"),
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerName: "codex",
  lastError: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
} as const;

function agentThread(id: string, overrides: Parameters<typeof makeThreadFixture>[0] = {}) {
  const thread = makeThreadFixture({ environmentId: MAC, id: ThreadId.make(id), ...overrides });
  return { ...thread, source: { ...thread.source, createdBy: "agent" as const } };
}

function hold(
  previous: readonly SidebarAttentionRow[],
  next: readonly SidebarAttentionRow[],
  options: { route?: string; section?: SidebarSection; paused?: readonly string[] } = {},
) {
  return holdSidebarAttention(previous, next, {
    routeKey: options.route ?? null,
    sectionByKey: new Map(previous.map((item) => [item.key, options.section ?? "active"])),
    pausedKeys: new Set(options.paused),
  });
}

describe("holdSidebarAttention", () => {
  it("keeps the result being read in place until the user leaves or puts it away", () => {
    const [newer, opened, older] = [
      row("newer", "finished", 3),
      row("opened", "finished", 2),
      row("older", "finished", 1),
    ] as const;
    const all = [newer, opened, older];
    // Opening a result marks it as seen, so the overview stops listing it.
    expect(hold(all, [newer, older], { route: "opened" })).toBe(all);
    expect(hold(all, [newer, older], { route: "newer" })).toEqual([newer, older]);
    expect(hold(all, [newer, older], { route: "opened", section: "settled" })).toEqual([
      newer,
      older,
    ]);
    // It runs again: the overview places it.
    const again = row("opened", "running", 5);
    expect(hold(all, [again, newer, older], { route: "opened" })).toEqual([again, newer, older]);
  });

  it("keeps a run in place while it pauses, and no longer", () => {
    const run = [row("run", "running", 1)];
    expect(hold(run, [], { paused: ["run"] })).toBe(run);
    expect(hold(run, [])).toEqual([]);
  });
});

describe("under the filter for threads the user started", () => {
  const mine = { ...UNFILTERED, origin: "user" } as const;
  const rowsOf = (attention: ReturnType<typeof projectSidebarAttention>) =>
    attention.rows.map((item) => `${item.group}:${item.key}`);

  it("lists what waits whoever started it, and only the user's own runs", () => {
    const parent = agentThread("parent", { pendingSubagentRequest: "approval" });
    const attention = projectSidebarAttention({
      ...mine,
      environmentId: MAC,
      allThreads: [
        agentThread("asks", { hasPendingApprovals: true }),
        agentThread("runs", { runtime: RUNNING }),
        makeThreadFixture({ environmentId: MAC, id: ThreadId.make("own"), runtime: RUNNING }),
        parent,
        agentThread("child", {
          hasPendingApprovals: true,
          lineage: {
            rootThreadId: parent.id,
            parentThreadId: parent.id,
            relationshipToParent: "subagent",
          },
        }),
        agentThread("elsewhere", { environmentId: MINI, hasPendingUserInput: true }),
      ],
    });
    // The parent speaks for its subagent, and the machine filter still holds.
    expect(rowsOf(attention).toSorted()).toEqual([
      "running:mac:own",
      "waiting:mac:asks",
      "waiting:mac:parent",
    ]);
    expect(attention.waitingEnvironmentIds).toEqual(new Set([MAC, MINI]));
    expect([...attention.pastFilterThreadByKey.keys()]).toEqual(["mac:asks", "mac:parent"]);
  });

  it("keeps the open thread listed once it is answered, until the user leaves", () => {
    const rows = (thread: ReturnType<typeof agentThread>, openPastFilterKey: string | null) =>
      rowsOf(projectSidebarAttention({ ...mine, allThreads: [thread], openPastFilterKey }));
    const running = agentThread("asks", { runtime: RUNNING });
    expect(rows(running, "mac:asks")).toEqual(["running:mac:asks"]);
    expect(rows(running, null)).toEqual([]);
    const read = agentThread("asks", { lastVisitedAt: "2026-01-01T00:00:00.000Z" });
    expect(rows(read, "mac:asks")).toEqual(["finished:mac:asks"]);
    expect(rows({ ...read, settledOverride: "settled" }, "mac:asks")).toEqual([]);
  });
});

describe("project rooms", () => {
  type Seat = { id: string; on?: EnvironmentId; state?: string };
  const summary = (
    id: string,
    seats: readonly Seat[],
    room: { archivedAt?: string; updatedAt?: string } = {},
  ) =>
    ({
      room: {
        id: RoomId.make(id),
        projectId: ProjectId.make("web"),
        title: id,
        archivedAt: null,
        pausedAt: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
        ...room,
      },
      ownerUnreadCount: 0,
      leadThreadId: ThreadId.make(seats[0]!.id),
      seatThreadIds: [],
      seatThreadRefs: seats.map((seat) => ({
        environmentId: seat.on ?? MAC,
        threadId: ThreadId.make(seat.id),
      })),
      seatSummaries: seats.map((seat) => ({
        seatId: `seat-${seat.id}`,
        handle: seat.id,
        name: seat.id.toUpperCase(),
        state: seat.state ?? "idle",
      })),
    }) as unknown as ProjectRoomSummary;
  const own = (id: string, overrides: Parameters<typeof makeThreadFixture>[0] = {}) =>
    makeThreadFixture({ environmentId: MAC, id: ThreadId.make(id), ...overrides });

  type Input = Partial<Omit<Parameters<typeof projectSidebarAttention>[0], "allThreads">>;
  function project(
    summaries: readonly ProjectRoomSummary[],
    threads: Parameters<typeof projectSidebarAttention>[0]["allThreads"],
    overrides: Input & { routeKey?: string } = {},
  ) {
    const input = { ...UNFILTERED, ...overrides, allThreads: threads };
    const roomsByEnvironment = new Map([[MAC, summaries]]);
    const scope = scopeSidebarRooms({ ...input, roomsByEnvironment, threads });
    const attention = projectSidebarAttention({ ...input, roomCards: scope.projectCards });
    const rooms = projectSidebarRooms({
      ...input,
      ...attention,
      cards: scope.cards,
      roomsByEnvironment,
      routeKey: overrides.routeKey ?? null,
    });
    return {
      rooms,
      attention,
      rows: attention.rows.map((item) => item.key),
      roomThreads: [...scope.threadByKey.keys()],
    };
  }

  it("lists the room somebody waits in first and says who, and lists no member on its own", () => {
    const { attention, roomThreads, rooms, rows } = project(
      [
        summary("busy", [{ id: "b1" }, { id: "b2" }], { updatedAt: "2026-01-03T00:00:00.000Z" }),
        summary("quiet", [{ id: "q1" }], { updatedAt: "2026-01-04T00:00:00.000Z" }),
        summary("asks", [{ id: "a1" }, { id: "a2" }, { id: "a3" }]),
        summary("away", [{ id: "s1" }]),
      ],
      [
        own("b1"),
        own("b2", { runtime: RUNNING }),
        own("q1"),
        own("a1"),
        own("a2", { runtime: RUNNING }),
        own("a3", { hasPendingApprovals: true }),
        own("s1", { settledOverride: "settled" }),
        own("single", { runtime: RUNNING }),
      ],
    );
    expect(rooms.map((room) => [room.title, room.standing])).toEqual([
      ["asks", "waiting"],
      ["busy", "running"],
      ["quiet", "idle"],
      ["away", "away"],
    ]);
    expect(rooms[0]!.members).toMatchObject([
      { name: "A2", state: { kind: "running" } },
      { name: "A3", state: { kind: "waiting", request: "approval" } },
    ]);
    expect(rows).toEqual(["mac:single"]);
    expect(roomThreads).not.toContain("mac:single");
    expect(roomThreads).toHaveLength(7);
    expect(attention.waitingEnvironmentIds).toEqual(new Set([MAC]));
  });

  it("gives the threads of an archived or unreadable room back to the lists", () => {
    const threads = [own("lead"), own("asks", { hasPendingApprovals: true })];
    const seats = [{ id: "lead" }, { id: "asks" }];
    const archived = summary("old", seats, { archivedAt: "2026-01-01T00:00:00.000Z" });
    for (const summaries of [[archived], []]) {
      expect(project(summaries, threads)).toMatchObject({
        rooms: [],
        roomThreads: [],
        rows: ["mac:asks"],
      });
    }
  });

  it("shows a room an agent started while it waits, whatever the origin filter", () => {
    const seats = [{ id: "lead" }, { id: "asks" }];
    const rooms = (asks: Parameters<typeof makeThreadFixture>[0], routeKey?: string) =>
      project([summary("room", seats)], [agentThread("lead"), agentThread("asks", asks)], {
        origin: "user",
        ...(routeKey ? { routeKey } : {}),
      }).rooms.map((room) => room.standing);
    expect(rooms({ hasPendingApprovals: true })).toEqual(["waiting"]);
    expect(rooms({})).toEqual([]);
    expect(rooms({}, "mac:asks")).toEqual(["idle"]);
  });

  it("marks a filtered-out machine for a member that waits on it", () => {
    const seats = [{ id: "lead" }, { id: "away", on: MINI, state: "waiting_owner" }];
    const summaries = [summary("shared", seats), summary("local", [{ id: "other" }])];
    const threads = [own("lead"), own("other")];
    const onMac = project(summaries, threads, { environmentId: MAC });
    expect(onMac.attention.waitingEnvironmentIds).toEqual(new Set([MINI]));
    expect(onMac.rooms.map((room) => [room.title, room.standing])).toEqual([
      ["shared", "waiting"],
      ["local", "idle"],
    ]);
    const onMini = project(summaries, threads, { environmentId: MINI });
    expect(onMini.rooms.map((room) => room.title)).toEqual(["shared"]);
  });

  it("keeps a local seat running while waitingOnChildren and surfaces remote waiting_owner", () => {
    const delegatedSummary = {
      ...summary("delegated", [{ id: "lead" }, { id: "worker" }]),
      activeSubagentCount: 2,
      waitingOnChildrenCount: 1,
      seatSummaries: [
        {
          seatId: "lead",
          handle: "lead",
          name: "Lead",
          role: "lead",
          workspaceMode: "local",
          state: "idle",
          waitingOnChildren: true,
          activeSubagentCount: 2,
          contextGeneration: 1,
          contextRatio: null,
          contextLevel: "ok",
        },
        {
          seatId: "worker",
          handle: "worker",
          name: "Worker",
          role: "seat",
          workspaceMode: "local",
          state: "idle",
          waitingOnChildren: false,
          activeSubagentCount: 0,
          contextGeneration: 1,
          contextRatio: null,
          contextLevel: "ok",
        },
      ],
    } as unknown as ProjectRoomSummary;
    const remoteWaiting = summary("remote-asks", [
      { id: "rlead" },
      { id: "rseat", on: MINI, state: "waiting_owner" },
    ]);
    const projected = project([delegatedSummary, remoteWaiting], [own("lead"), own("worker")]);
    const delegated = projected.rooms.find((r) => r.title === "delegated")!;
    expect(delegated.standing).toBe("running");
    expect(delegated.activeSubagentCount).toBe(2);
    expect(delegated.lead.state).toEqual({
      kind: "running",
      startedMs: null,
      waitingOnChildren: true,
      activeSubagentCount: 2,
    });
    const remote = projected.rooms.find((r) => r.title === "remote-asks")!;
    expect(remote.standing).toBe("waiting");
    expect(remote.members[0]?.state).toEqual({ kind: "waiting", request: null });
  });

  it("keeps a room as it is drawn while an update changes nothing in it", () => {
    const summaries = [summary("one", [{ id: "a" }]), summary("two", [{ id: "b" }])];
    const before = project(summaries, [own("a"), own("b")]).rooms;
    const same = project(summaries, [own("a", { title: "Renamed" }), own("b")]).rooms;
    expect(holdSidebarRooms(before, same)).toBe(before);
    const next = project(summaries, [own("a", { hasPendingApprovals: true }), own("b")]).rooms;
    const held = holdSidebarRooms(before, next);
    expect(held[0]).not.toBe(before.find((room) => room.title === "one"));
    expect(held[1]).toBe(before.find((room) => room.title === "two"));
  });
});
