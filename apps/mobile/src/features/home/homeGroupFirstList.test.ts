import { projectRoomCards } from "@t3tools/client-runtime/room-inbox";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId, RoomSeatId, type ProjectRoomSummary } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import { buildThreadListRowItems } from "@t3tools/client-runtime/state/thread-list";
import {
  buildHomeConversationItems,
  buildHomeWorkspaceFolders,
  buildHomeWorkspaceItems,
  countHomeAttention,
  partitionRoomThreads,
  searchRoomSeats,
  type HomeListRowItem,
} from "./homeGroupFirstList";

const ENV = EnvironmentId.make("env-a");
const NOW = "2026-06-02T12:00:00.000Z";
const EARLIER = "2026-06-01T12:00:00.000Z";
const TITLES = new Map([
  [`${ENV}:app`, "App"],
  [`${ENV}:docs`, "Docs"],
  [`${ENV}:empty`, "Empty"],
]);

function thread(
  id: string,
  projectId = "app",
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    environmentId: ENV,
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectId),
    title: id,
    ...overrides,
  });
}

function room(id: string, lead: string, members: ReadonlyArray<string>): ProjectRoomSummary {
  const seats = [lead, ...members].map((seat) => ThreadId.make(seat));
  return {
    room: {
      id: RoomId.make(id),
      projectId: ProjectId.make("app"),
      title: `Room ${id}`,
      leadSeatId: RoomSeatId.make(`seat:${lead}`),
      leadThreadId: ThreadId.make(lead),
      directoryVersion: 1,
      ownerLastReadSeq: 0,
      whiteboard: "",
      rules: "",
      wakePolicy: "bench_only",
      hopBudgetPerHumanTurn: 2,
      hopsUsedSinceHuman: 0,
      createdAt: EARLIER,
      updatedAt: EARLIER,
      archivedAt: null,
      pausedAt: null,
    },
    seatCount: seats.length,
    workingCount: 0,
    attentionCount: 0,
    ownerUnreadCount: 0,
    latestSeq: 1,
    leadThreadId: ThreadId.make(lead),
    seatThreadIds: seats,
  };
}

function project(id: string): EnvironmentProject {
  return {
    environmentId: ENV,
    id: ProjectId.make(id),
    title: TITLES.get(`${ENV}:${id}`) ?? id,
    workspaceRoot: `/work/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: EARLIER,
    updatedAt: EARLIER,
  };
}

const THREADS = [
  thread("lead"),
  thread("writer", "docs"),
  thread("reviewer", "app", { hasPendingApprovals: true }),
  thread("solo"),
];
const ALL = { environmentId: null, projectKeys: null };

function setup(threads: ReadonlyArray<EnvironmentThreadShell> = THREADS) {
  const cards = projectRoomCards({
    roomsByEnvironment: new Map([[ENV, [room("one", "lead", ["writer", "reviewer"])]]]),
    threads,
    projectTitleByKey: TITLES,
  });
  return { cards, ...partitionRoomThreads(cards, threads) };
}

it("keeps the threads that went into the archive with their room out of the list", () => {
  const { standaloneThreads } = partitionRoomThreads(
    [],
    THREADS,
    undefined,
    new Set([`${ENV}:solo`]),
  );
  expect(standaloneThreads.map(({ id }) => id)).toEqual(["lead", "writer", "reviewer"]);
});

function baseItems(threads: ReadonlyArray<EnvironmentThreadShell>) {
  return buildThreadListRowItems({
    pendingTasks: [],
    items: threads.map((entry, index) => ({
      thread: entry,
      variant: "card",
      snoozed: false,
      pinned: false,
      wokeAt: null,
      isLast: index === threads.length - 1,
    })),
    snoozeLabelNow: NOW,
  });
}

function conversations(
  overrides: Partial<Parameters<typeof buildHomeConversationItems>[0]> = {},
  threads = THREADS,
) {
  const { cards, standaloneThreads } = setup(threads);
  return buildHomeConversationItems({
    ...ALL,
    cards,
    standaloneThreads,
    baseItems: baseItems(standaloneThreads),
    expandedRoomKeys: new Set(),
    showRoomSeats: false,
    projectFoldersEnabled: false,
    searchQuery: "",
    seatHitKeys: new Set(),
    now: NOW,
    ...overrides,
  });
}

function outline(items: ReadonlyArray<HomeListRowItem>) {
  return items.map((item) => {
    if (item.type === "home-section") return `# ${item.section}`;
    if (item.type === "home-room") return item.card.title;
    if (item.type === "home-room-seat") return `> ${item.seat.key}`;
    if (item.type === "list-thread") {
      return item.roomTitle
        ? `${item.item.thread.id} [${item.roomTitle}]`
        : String(item.item.thread.id);
    }
    if (item.type === "hybrid-folder") return `/${item.folder.project.title}`;
    return item.type;
  });
}

describe("buildHomeConversationItems", () => {
  it("puts rooms first and keeps their members out of the list", () => {
    expect(outline(conversations())).toEqual(["# rooms", "Room one", "# standalone", "solo"]);
  });

  it("expands every seat the card counts, the lead first, then those that need the user", () => {
    const items = conversations({ expandedRoomKeys: new Set([`${ENV}:one`]) });
    expect(outline(items).slice(0, 5)).toEqual([
      "# rooms",
      "Room one",
      `> ${ENV}:lead`,
      `> ${ENV}:reviewer`,
      `> ${ENV}:writer`,
    ]);
  });

  it("frames idle threads like in-progress ones, so a run starting never restyles the list", () => {
    const frames = (threads: EnvironmentThreadShell[]) =>
      conversations({}, threads).flatMap((item) =>
        item.type === "list-thread" ? [item.cardGroupPosition] : [],
      );
    expect(frames(THREADS)).toEqual(["solo"]);
    expect(frames([...THREADS, thread("urgent", "docs", { hasPendingApprovals: true })])).toEqual([
      "solo",
      "solo",
    ]);
  });

  it("lists every member with its room's title when asked to", () => {
    expect(outline(conversations({ showRoomSeats: true }))).toEqual([
      "# rooms",
      "Room one",
      "# standalone",
      "solo",
      "# room-seats",
      "reviewer [Room one]",
      "writer [Room one]",
    ]);
  });

  it("limits listed members to the filtered project", () => {
    const items = conversations({
      showRoomSeats: true,
      projectKeys: new Set([`${ENV}:docs`]),
      baseItems: [],
    });
    expect(outline(items)).toEqual(["# rooms", "Room one", "# room-seats", "writer [Room one]"]);
  });

  it("lifts in-progress standalone threads above the others", () => {
    const urgent = thread("urgent", "docs", { hasPendingApprovals: true });
    const items = conversations({}, [...THREADS, urgent]);
    expect(outline(items).slice(2)).toEqual(["# standalone", "urgent", "solo"]);
  });

  it("shows the member a search matched under its room", () => {
    const { cards } = setup();
    const { hitKeys } = searchRoomSeats({
      cards,
      searchQuery: "writer",
      messageMatches: new Map(),
      projectTitleByKey: TITLES,
      now: NOW,
    });
    expect([...hitKeys]).toEqual([`${ENV}:writer`]);
    const items = conversations({ searchQuery: "writer", seatHitKeys: hitKeys, baseItems: [] });
    expect(outline(items)).toEqual(["# rooms", "Room one", `> ${ENV}:writer`]);
  });

  it("drops rooms that a search or filter leaves out", () => {
    expect(conversations({ searchQuery: "nothing", baseItems: [] })).toEqual([]);
    expect(conversations({ environmentId: EnvironmentId.make("env-b"), baseItems: [] })).toEqual(
      [],
    );
  });
});

describe("countHomeAttention", () => {
  it("counts a room once and adds standalone threads that wait on the user", () => {
    const { cards, standaloneThreads } = setup([
      thread("lead", "app", { hasPendingApprovals: true }),
      thread("writer", "docs"),
      thread("reviewer", "app", { hasPendingApprovals: true }),
      thread("solo", "docs", { hasPendingUserInput: true }),
      thread("quiet"),
    ]);
    expect(countHomeAttention({ ...ALL, cards, standaloneThreads })).toBe(2);
    expect(
      countHomeAttention({
        environmentId: EnvironmentId.make("env-b"),
        projectKeys: null,
        cards,
        standaloneThreads,
      }),
    ).toBe(0);
  });
});

describe("workspaces", () => {
  const folders = (expandedByKey: Readonly<Record<string, boolean>> = {}) => {
    const { cards, standaloneThreads } = setup();
    return buildHomeWorkspaceFolders({
      ...ALL,
      cards,
      standaloneThreads,
      projects: [project("app"), project("docs"), project("empty")],
      environmentsCount: 1,
      environmentLabelsById: new Map([[ENV, "Mac"]]),
      expandedByKey,
      now: NOW,
    });
  };
  const items = (searchQuery: string, seatHitKeys: ReadonlySet<string> = new Set()) =>
    buildHomeWorkspaceItems({
      folders: folders(),
      baseItems: [],
      roomTitleByThreadKey: setup().roomTitleByThreadKey,
      disabled: false,
      searchQuery,
      seatHitKeys,
      now: NOW,
    });

  it("lists idle workspaces and counts seats apart, without lighting the dot", () => {
    const byTitle = new Map(folders().map((folder) => [folder.project.title, folder]));
    expect([...byTitle.keys()].sort()).toEqual(["App", "Docs", "Empty"]);
    expect(byTitle.get("App")).toMatchObject({
      activeCount: 1,
      roomSeatCount: 2,
      statusDot: null,
    });
    expect(byTitle.get("Docs")).toMatchObject({ activeCount: 0, roomSeatCount: 1 });
    expect(byTitle.get("Empty")).toMatchObject({ activeCount: 0, roomSeatCount: 0 });
  });

  it("finds a workspace by its title or by a thread inside it", () => {
    expect(outline(items("empty"))).toEqual(["/Empty"]);
    expect(outline(items("writer", new Set([`${ENV}:writer`])))).toEqual([
      "/Docs",
      "writer [Room one]",
    ]);
    expect(items("nothing")).toEqual([]);
  });
});
