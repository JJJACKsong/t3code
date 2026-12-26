import { projectRoomCards } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { buildThreadListRowItems } from "@t3tools/client-runtime/state/thread-list";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId, RoomSeatId, type ProjectRoomSummary } from "@t3tools/contracts/room";
import { expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../test-fixtures";
import { partitionRoomThreads, type HomeListRowItem } from "../homeGroupFirstList";
import { buildPhoneChatItems } from "./phoneChatItems";

const ENV = EnvironmentId.make("env-a");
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

function build(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  search: { readonly searchQuery?: string; readonly seatHitKeys?: ReadonlySet<string> } = {},
) {
  const cards = projectRoomCards({
    roomsByEnvironment: new Map([[ENV, [ROOM]]]),
    threads,
    projectTitleByKey: new Map(),
  });
  const { standaloneThreads } = partitionRoomThreads(cards, threads);
  return buildPhoneChatItems({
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
        pinned: false,
        wokeAt: null,
        isLast: index === standaloneThreads.length - 1,
      })),
      snoozeLabelNow: at(9),
    }),
    showRoomSeats: false,
    searchQuery: "",
    seatHitKeys: new Set(),
    now: at(9),
    ...search,
  });
}

const outline = (items: ReadonlyArray<HomeListRowItem>) =>
  items.map((item) =>
    item.type === "home-room"
      ? item.card.title
      : item.type === "list-thread"
        ? [item.item.thread.id, item.roomTitle].filter(Boolean).join(" in ")
        : item.type,
  );

it("lists rooms and threads together, what waits for the user on top, members inside their room", () => {
  const quiet = [
    thread("lead", { latestUserMessageAt: at(1) }),
    thread("writer"),
    thread("old", { latestUserMessageAt: at(2) }),
    thread("recent", { latestUserMessageAt: at(8) }),
  ];
  expect(outline(build(quiet))).toEqual(["recent", "old", "Covers"]);
  // A member that asks lifts its room above newer threads.
  const asking = quiet.map((entry) =>
    entry.id === "writer" ? thread("writer", { hasPendingApprovals: true }) : entry,
  );
  expect(outline(build(asking))).toEqual(["Covers", "recent", "old"]);
});

it("shows the member a search hit, not only its room", () => {
  const threads = [thread("lead"), thread("writer")];
  expect(
    outline(build(threads, { searchQuery: "writer", seatHitKeys: new Set([`${ENV}:writer`]) })),
  ).toEqual(["Covers", "writer in Covers"]);
});
