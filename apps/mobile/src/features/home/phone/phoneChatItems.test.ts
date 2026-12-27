import { projectRoomCards } from "@t3tools/client-runtime/room-inbox";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  buildThreadListRowItems,
  resolveThreadGroupHeadingAction,
  type ThreadListRowItem,
} from "@t3tools/client-runtime/state/thread-list";
import {
  computeThreadMoveAvailability,
  createThreadMovePlanner,
  threadStepAmong,
} from "@t3tools/client-runtime/state/thread-order";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId, RoomSeatId, type ProjectRoomSummary } from "@t3tools/contracts/room";
import { expect, it } from "vite-plus/test";

import { scopedProjectKey } from "../../../lib/scopedEntities";
import { makeThreadShellFixture } from "../../../test-fixtures";
import { threadRowOverline } from "../../threads/threadRowPlace";
import { partitionRoomThreads, type HomeListRowItem } from "../homeGroupFirstList";
import { buildPhoneChatItems, type PhoneChatInput } from "./phoneChatItems";

const ENV = EnvironmentId.make("env-a");
const OTHER = EnvironmentId.make("env-b");
const at = (minute: number) => `2026-06-02T12:0${minute}:00.000Z`;

function thread(id: string, overrides: Partial<EnvironmentThreadShell> = {}) {
  return makeThreadShellFixture({
    environmentId: ENV,
    id: ThreadId.make(id),
    projectId: ProjectId.make("app"),
    title: id,
    ...overrides,
  });
}

const ROOM: ProjectRoomSummary = {
  room: {
    id: RoomId.make("covers"),
    projectId: ProjectId.make("app"),
    title: "Covers",
    leadSeatId: RoomSeatId.make("seat:lead"),
    leadThreadId: ThreadId.make("lead"),
    directoryVersion: 1,
    ownerLastReadSeq: 0,
    whiteboard: "",
    rules: "",
    wakePolicy: "bench_only",
    hopBudgetPerHumanTurn: 2,
    hopsUsedSinceHuman: 0,
    createdAt: at(0),
    updatedAt: at(0),
    archivedAt: null,
    pausedAt: null,
  },
  seatCount: 2,
  workingCount: 0,
  attentionCount: 0,
  ownerUnreadCount: 0,
  latestSeq: 1,
  leadThreadId: ThreadId.make("lead"),
  seatThreadIds: [ThreadId.make("lead"), ThreadId.make("writer")],
};

/** `app` is checked out on both machines, every other project on one. */
const workspaces: PhoneChatInput["workspaces"] = {
  byKey: new Map([["app", { machineCount: 2 } as never]]),
  pinnedKeys: new Set(),
  keyOf: (projectKey) => projectKey.slice(projectKey.indexOf(":") + 1),
};

const pinnedMovesOf = (
  threads: ReadonlyArray<EnvironmentThreadShell>,
): PhoneChatInput["pinnedMoves"] => ({
  ordered: threads.filter((entry) => entry.pinnedAt != null),
  allThreads: threads,
  section: "pinned",
  reorderableEnvironmentIds: new Set([ENV]),
});

function build(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  input: Partial<PhoneChatInput> = {},
  summary: ProjectRoomSummary | null = ROOM,
) {
  const cards = projectRoomCards({
    roomsByEnvironment: new Map([[ENV, summary ? [summary] : []]]),
    threads,
    projectTitleByKey: new Map(),
  });
  const { standaloneThreads } = partitionRoomThreads(cards, threads);
  return buildPhoneChatItems({
    pinnedMoves: pinnedMovesOf(threads),
    environmentId: null,
    projectKeys: null,
    cards,
    standaloneThreads,
    baseItems: buildThreadListRowItems({
      pendingTasks: [],
      items: standaloneThreads.map((entry, index) => ({
        thread: entry,
        variant: "card",
        snoozed: false,
        pinned: entry.pinnedAt != null,
        wokeAt: null,
        isLast: index === standaloneThreads.length - 1,
      })),
      snoozeLabelNow: at(9),
    }),
    showRoomSeats: false,
    searchQuery: "",
    seatHitKeys: new Set(),
    now: at(9),
    awayEnvironmentIds: new Set(),
    workspaces,
    names: {
      titleOf: (key) => key.toUpperCase(),
      machineOf: (key, environmentId) => (key === "app" ? environmentId : null),
    },
    keptOrder: null,
    openByWorkspace: {},
    shownInFull: new Set(),
    ...input,
  });
}

/** One line per row: what it is called, after the line that names its workspace if it has one. */
const outline = ({ items }: { readonly items: ReadonlyArray<HomeListRowItem> }) =>
  items.map((item) => {
    const place = "place" in item ? threadRowOverline(item.place) : null;
    const name =
      item.type === "home-room"
        ? item.card.title
        : item.type === "list-thread"
          ? [item.item.thread.id, item.roomTitle].filter(Boolean).join(" in ")
          : item.type === "home-workspace"
            ? `# ${item.title}`
            : item.type;
    return place === null ? name : `${place} > ${name}`;
  });

const app = (id: string, overrides: Partial<EnvironmentThreadShell> = {}) => thread(id, overrides);
const site = (id: string, overrides: Partial<EnvironmentThreadShell> = {}) =>
  thread(id, { projectId: ProjectId.make("site"), ...overrides });

it("lists what waits first with its workspace, the rest under the workspace it belongs to", () => {
  const quiet = [
    app("lead", { latestUserMessageAt: at(1) }),
    app("writer"),
    app("elsewhere", { environmentId: OTHER, latestUserMessageAt: at(2) }),
    site("recent", { latestUserMessageAt: at(8) }),
  ];
  expect(outline(build(quiet))).toEqual(["# SITE", "recent", "# APP", "elsewhere", "Covers"]);
  // A member that asks lifts its room out of its workspace.
  const asking = quiet.map((entry) =>
    entry.id === "writer" ? app("writer", { hasPendingApprovals: true }) : entry,
  );
  expect(outline(build(asking))).toEqual([
    "home-waiting",
    "env-a · APP > Covers",
    "# SITE",
    "recent",
    "# APP",
    "elsewhere",
  ]);
});

const group = { id: "covers", name: "Covers", color: null } as never;
const headingOf = (
  members: ReadonlyArray<EnvironmentThreadShell>,
  section: "active" | "pinned" = "active",
): Extract<ThreadListRowItem, { type: "list-group" }> => ({
  type: "list-group",
  key: "list-group:covers",
  sharedWakeLabelText: undefined,
  heading: {
    key: "group:covers",
    group,
    section,
    count: members.length,
    partial: false,
    collapsed: true,
    active: false,
    dot: null,
    pullRequestCount: 0,
    sharedWakeAt: null,
    environmentIds: [...new Set(members.map((member) => member.environmentId))],
    threadKeys: members.map((member) => `${member.environmentId}:${member.id}`),
  },
});

it.each(["active", "pinned"] as const)(
  "acts on the %s group's threads it lists, not on the one that waits",
  (section) => {
    const pinnedAt = section === "pinned" ? at(1) : null;
    const threads = [
      site("asks", { group, pinnedAt, hasPendingApprovals: true }),
      site("one", { group, pinnedAt }),
      site("two", { group, pinnedAt, latestUserMessageAt: at(1) }),
    ];
    const built = build(threads, { baseItems: [headingOf(threads, section)] }, null);
    expect(outline(built)).toEqual(["home-waiting", "SITE > asks", "# SITE", "list-group"]);
    const listed = built.items.at(-1);
    if (listed?.type !== "list-group") throw new Error("the group is listed last");
    expect(listed.heading.count).toBe(2);
    for (const action of ["pin", "settle"] as const) {
      const plan = resolveThreadGroupHeadingAction({
        heading: listed.heading,
        action,
        threads,
        now: at(9),
      });
      expect("threads" in plan && plan.threads.map(({ id }) => id)).toEqual(["one", "two"]);
    }
  },
);

it("offers a group what fits the threads left in it, once its pinned one waits", () => {
  const threads = [
    site("asks", { group, pinnedAt: at(1), hasPendingApprovals: true }),
    site("one", { group, latestUserMessageAt: at(1) }),
  ];
  const built = build(threads, { baseItems: [headingOf(threads, "pinned")] }, null);
  const listed = built.items.at(-1);
  if (listed?.type !== "list-group") throw new Error("the group is listed last");
  const input = { heading: listed.heading, action: "pin", threads, now: at(9) } as const;
  expect(resolveThreadGroupHeadingAction(input)).toMatchObject({
    kind: "pin",
    threads: [{ id: "one" }],
  });
});

it("counts each member of a room as a chat, whether or not the list shows them", () => {
  const runs = {
    runtime: { status: "running", activeRunId: "run", activityStartedAt: at(0) } as never,
  };
  const ended = { status: "completed", completedAt: at(5) } as never;
  const seen = { latestRun: ended, lastVisitedAt: at(1) };
  const threads = [app("lead", runs), site("writer", runs), app("alone", seen)];
  const counts = (showRoomSeats: boolean, of = threads) =>
    build(of, { showRoomSeats }).items.flatMap((item) =>
      item.type === "home-workspace"
        ? [[item.title, item.total, item.running, item.unseen].join(" ")]
        : [],
    );
  expect(counts(false)).toEqual(["APP 3 2 1"]);
  expect(counts(true)).toEqual(["APP 3 2 1"]);
  // One that waits is listed apart, and the rest of its room still counts.
  const asking = threads.map((entry) =>
    entry.id === "writer" ? site("writer", { hasPendingApprovals: true }) : entry,
  );
  expect(counts(false, asking)).toEqual(["APP 2 1 1"]);
  expect(counts(true, asking)).toEqual(["APP 2 1 1"]);
});

it("lists a room under its workspace while only its lead asks, so the member at work is found", () => {
  const threads = [
    app("lead", { hasPendingApprovals: true }),
    app("writer", {
      runtime: { status: "running", activeRunId: "run", activityStartedAt: at(0) } as never,
    }),
  ];
  const built = build(threads);
  expect(outline(built)).toEqual(["home-waiting", "env-a · APP > Covers", "# APP", "Covers"]);
  expect(new Set(built.items.map(({ key }) => key)).size).toBe(built.items.length);
  expect(outline(build(threads, { showRoomSeats: true }))).toEqual([
    "home-waiting",
    "env-a · APP > Covers",
    "# APP",
    "writer in Covers",
  ]);
});

it("counts the same, whatever the list shows of its rooms", () => {
  // A fixed sequence of its own, so a failure comes back.
  let seed = 7;
  const chance = (part: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed / 2_147_483_647 < part;
  };
  const anyThread = (id: string, more: Partial<EnvironmentThreadShell> = {}) =>
    (chance(0.5) ? app : site)(id, {
      hasPendingApprovals: chance(0.3),
      ...(chance(0.4)
        ? {
            runtime: { status: "running", activeRunId: "run", activityStartedAt: at(0) } as never,
          }
        : {}),
      ...(chance(0.4)
        ? {
            latestRun: { status: "completed", completedAt: at(5) } as never,
            lastVisitedAt: at(1),
          }
        : {}),
      ...more,
    });
  const facts = ({ hasPendingApprovals, latestRun, projectId, runtime }: EnvironmentThreadShell) =>
    [projectId, hasPendingApprovals, runtime?.status, latestRun?.status].join();
  for (let round = 0; round < 500; round += 1) {
    const grouped = [anyThread("one", { group }), anyThread("two", { group })];
    const threads = [
      anyThread("lead"),
      ...(chance(0.8) ? [anyThread("writer")] : []),
      ...(chance(0.5) ? [anyThread("alone")] : []),
      ...(chance(0.5) ? grouped : []),
    ];
    const summary = {
      ...ROOM,
      ownerUnreadCount: chance(0.5) ? 1 : 0,
      attentionCount: chance(0.3) ? 1 : 0,
    };
    const loose = threads.filter(({ id }) => id === "alone");
    const rows = build(loose, { openByWorkspace: { app: true, site: true } }, null).items.filter(
      (item) => item.type === "list-thread",
    );
    const headings = (showRoomSeats: boolean) =>
      build(
        threads,
        {
          showRoomSeats,
          baseItems: [...(threads.includes(grouped[0]!) ? [headingOf(grouped)] : []), ...rows],
        },
        summary,
      )
        .items.flatMap((item) =>
          item.type === "home-workspace"
            ? [[item.title, item.total, item.running, item.unseen].join(" ")]
            : [],
        )
        .sort();
    const shown = headings(true);
    expect(headings(false), threads.map(facts).join(" | ")).toEqual(shown);
    const resting = threads.filter(({ hasPendingApprovals }) => !hasPendingApprovals);
    expect(
      shown.reduce((sum, line) => sum + Number(line.split(" ")[1]), 0),
      threads.map(facts).join(" | "),
    ).toBe(resting.length + (threads.some(({ id }) => id === "writer") ? 0 : 1));
  }
});

it("counts the unread messages of a room apart from what its lead runs", () => {
  const runs = {
    runtime: { status: "running", activeRunId: "run", activityStartedAt: at(0) } as never,
  };
  const [heading] = build(
    [app("lead", runs), app("writer")],
    {},
    { ...ROOM, ownerUnreadCount: 2 },
  ).items;
  expect(heading).toMatchObject({ total: 2, running: 1, unseen: 1 });
});

it("lists a group of several workspaces once, where it moved last, each row with its own", () => {
  const busy = {
    group,
    runtime: { status: "running", activeRunId: "run", activityStartedAt: at(0) } as never,
  };
  const threads = [
    app("mine", { ...busy, latestUserMessageAt: at(1) }),
    site("theirs", { ...busy, environmentId: OTHER, latestUserMessageAt: at(8) }),
    app("far", { ...busy, environmentId: OTHER, latestUserMessageAt: at(2) }),
  ];
  const rows = build(threads, {}, null).items.filter((item) => item.type === "list-thread");
  const built = build(threads, { baseItems: [headingOf(threads), ...rows] }, null);
  expect(outline(built)).toEqual([
    "# SITE",
    "list-group",
    "env-a · APP > mine",
    "SITE > theirs",
    "env-b · APP > far",
  ]);
  expect(built.items[0]).toMatchObject({ total: 3, running: 3 });
});

it("keeps a room with its lead's workspace, also while the list shows only one", () => {
  const threads = [app("lead"), site("writer")];
  const only = (project: string) => ({
    projectKeys: new Set([scopedProjectKey(ENV, ProjectId.make(project))]),
  });
  expect(outline(build(threads))).toEqual(["# APP", "Covers"]);
  expect(outline(build(threads, only("app")))).toEqual(["# APP", "Covers"]);
  expect(outline(build(threads, only("site")))).toEqual([]);
  // Nobody knows where the lead works, whatever its member does.
  const [heading] = build([site("writer")]).items;
  expect(heading).toMatchObject({ workspaceKey: SCRATCH_PROJECT_SCOPE_KEY });
});

it("keeps the one workspace of a project filter open and whole", () => {
  const threads = [1, 2, 3, 4, 5, 6].map((minute) =>
    site(`talk-${minute}`, { latestUserMessageAt: at(minute) }),
  );
  expect(outline(build(threads, {}, null))).toEqual([
    "# SITE",
    "talk-6",
    "talk-5",
    "talk-4",
    "home-workspace-more",
  ]);
  const only = {
    projectKeys: new Set([scopedProjectKey(ENV, ProjectId.make("site"))]),
    openByWorkspace: { site: false },
  };
  expect(outline(build(threads, only, null))).toHaveLength(7);
});

it("shows the member a search hit, not only its room, each with its workspace", () => {
  const threads = [app("lead"), app("writer")];
  expect(
    outline(build(threads, { searchQuery: "writer", seatHitKeys: new Set([`${ENV}:writer`]) })),
  ).toEqual(["env-a · APP > Covers", "env-a · APP > writer in Covers"]);
});

it("leaves a room's members on another machine out of a search on this one", () => {
  const threads = [app("lead"), app("writer", { environmentId: OTHER })];
  const [lead, writer] = threads.map((item) => ({
    environmentId: item.environmentId,
    threadId: item.id,
  }));
  const spread = { ...ROOM, seatThreadRefs: [lead!, writer!] };
  const search = {
    searchQuery: "e",
    seatHitKeys: new Set([`${ENV}:lead`, `${OTHER}:writer`]),
  };
  expect(outline(build(threads, search, spread))).toEqual([
    "env-a · APP > Covers",
    "env-a · APP > lead in Covers",
    "env-b · APP > writer in Covers",
  ]);
  expect(outline(build(threads, { ...search, environmentId: ENV }, spread))).toHaveLength(2);
});

it("moves a pinned thread among those its workspace shows, past pins of other workspaces", () => {
  const pin = (entry: EnvironmentThreadShell, pinOrderKey: string) => ({
    ...entry,
    pinnedAt: at(1),
    pinOrderKey,
  });
  const threads = [
    pin(app("app-1", { latestUserMessageAt: at(8) }), "b"),
    pin(site("site-1"), "d"),
    pin(site("site-asks", { hasPendingApprovals: true }), "f"),
    pin(site("site-2"), "h"),
    pin(app("app-2"), "k"),
    pin(site("site-3"), "p"),
  ];
  const built = build(threads, {}, null);
  const offered = built.items.flatMap((item) =>
    item.type === "list-thread"
      ? [`${item.item.thread.id}${item.canMoveUp ? " up" : ""}${item.canMoveDown ? " down" : ""}`]
      : [],
  );
  expect(offered).toEqual([
    "site-asks",
    "app-1 down",
    "app-2 up",
    "site-1 down",
    "site-2 up down",
    "site-3 up",
  ]);

  const moved = (id: string, direction: "up" | "down") => {
    const movedId = `${ENV}:${id}`;
    const among = built.pinnedAmong.find((keys) => keys.has(movedId))!;
    const listed = threads.filter((entry) => among.has(`${ENV}:${entry.id}`));
    const step = threadStepAmong(threads, listed, movedId, direction)!;
    const keys = new Map(
      createThreadMovePlanner(pinnedMovesOf(threads))(step.movedId, step.destination)!.map(
        (assignment) => [assignment.id, assignment.orderKey],
      ),
    );
    const keyOf = (entry: (typeof threads)[number]) =>
      keys.get(`${ENV}:${entry.id}`) ?? entry.pinOrderKey;
    const saved = threads.toSorted((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
    return outline(build(saved, {}, null)).filter((line) => !line.startsWith("home"));
  };
  const others = ["# SITE", "site-1", "site-2", "site-3"];
  expect(moved("app-2", "up")).toEqual(["SITE > site-asks", "# APP", "app-2", "app-1", ...others]);
  expect(moved("app-1", "down")).toEqual(moved("app-2", "up"));
  // The one that waits is listed elsewhere, so a step does not stop at its place.
  expect(moved("site-2", "up")).toEqual([
    "SITE > site-asks",
    "# APP",
    "app-1",
    "app-2",
    "# SITE",
    "site-2",
    "site-1",
    "site-3",
  ]);
});

it("steps past the next pinned row on screen, over the rest of a group that is not pinned", () => {
  const pin = (id: string, pinOrderKey: string, more: Partial<EnvironmentThreadShell> = {}) =>
    site(id, { pinnedAt: at(1), pinOrderKey, ...more });
  const threads = [
    pin("first", "b"),
    pin("asks", "d", { group, hasPendingApprovals: true }),
    site("one", { group }),
    pin("last", "h"),
  ];
  const rows = build(threads, {}, null).items.filter((item) => item.type === "list-thread");
  const rowOf = (id: string) => rows.find((row) => row.item.thread.id === id)!;
  const heading = headingOf(threads.slice(1, 3), "pinned");
  const built = build(threads, { baseItems: [rowOf("first"), heading, rowOf("last")] }, null);
  expect(outline(built)).toEqual([
    "home-waiting",
    "SITE > asks",
    "# SITE",
    "first",
    "last",
    "list-group",
  ]);
  expect(built.pinnedAmong).toEqual([new Set([`${ENV}:first`, `${ENV}:last`])]);
});

it("steps past a whole group, also when its first member is listed elsewhere", () => {
  const group = { id: "covers", name: "Covers" };
  const row = (id: string, pinOrderKey: string, member = false) => ({
    ...site(id, { pinnedAt: at(1), pinOrderKey }),
    ...(member ? { group } : {}),
  });
  const ordered = [
    row("asks", "b", true),
    row("one", "d", true),
    row("two", "f", true),
    row("last", "h"),
  ];
  const listed = ordered.slice(1);
  expect(threadStepAmong(ordered, listed, `${ENV}:last`, "up")).toEqual({
    movedId: `${ENV}:last`,
    destination: { targetId: `${ENV}:asks`, placement: "before" },
  });
  const among = new Set(listed.map((entry) => `${ENV}:${entry.id}`));
  const moves = computeThreadMoveAvailability({ ...pinnedMovesOf(ordered), listed: [among] });
  expect(Object.fromEntries(moves)).toEqual({
    [`${ENV}:one`]: { canMoveUp: false, canMoveDown: true },
    [`${ENV}:two`]: { canMoveUp: true, canMoveDown: true },
    [`${ENV}:last`]: { canMoveUp: true, canMoveDown: false },
  });
});

it("tells what waits on a machine that is away from what can be answered now", () => {
  const asking = { hasPendingApprovals: true } as const;
  const threads = [
    thread("here", asking),
    thread("there", { ...asking, environmentId: OTHER }),
    thread("idle", { environmentId: OTHER }),
    thread("lead"),
    thread("writer", asking),
  ];
  const away = (environmentId: EnvironmentId) =>
    build(threads, { awayEnvironmentIds: new Set([environmentId]) }).items.flatMap((item) =>
      "place" in item && item.place?.away ? [item.key] : [],
    );
  expect(away(OTHER)).toEqual([expect.stringContaining("there")]);
  expect(away(ENV)).toEqual(
    expect.arrayContaining([expect.stringContaining("here"), expect.stringContaining("covers")]),
  );
});
