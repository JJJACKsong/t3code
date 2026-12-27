import { expect, it } from "vite-plus/test";

import {
  arrangeRooms,
  arrangeWorkspaceConversations,
  type ConversationStanding,
  type WorkspaceConversation,
} from "./workspace-conversations.ts";

const NOW_MS = Date.parse("2026-01-20T12:00:00.000Z");
const HOUR = 3_600_000;

/** `app/one` belongs to the workspace `app`; `hoursAgo` says when it last moved. */
const talk = (
  key: string,
  hoursAgo: number,
  standing: Partial<ConversationStanding> & { readonly pinned?: boolean } = {},
): WorkspaceConversation => {
  const { pinned = false, ...rest } = standing;
  const whole = {
    waits: false,
    waitingSinceMs: null,
    running: false,
    unseen: false,
    activityMs: NOW_MS - hoursAgo * HOUR,
    ...rest,
  };
  return {
    key,
    workspaceKey: key.slice(0, key.indexOf("/")),
    pinned,
    standing: whole,
    members: new Map([[key, whole]]),
  };
};

const arrange = (
  conversations: ReadonlyArray<WorkspaceConversation>,
  options: Partial<Parameters<typeof arrangeWorkspaceConversations>[0]> = {},
) => {
  const { waiting, sections, order } = arrangeWorkspaceConversations({
    pinnedWorkspaceKeys: new Set(),
    kept: null,
    openByWorkspace: {},
    shownInFull: new Set(),
    nowMs: NOW_MS,
    ...options,
    conversations,
  });
  return {
    order,
    waiting: waiting.map(({ key }) => key),
    sections: sections.map((section) => [
      section.workspaceKey,
      section.shown.map(({ key }) => key.slice(key.indexOf("/") + 1)).join(),
      section.hidden,
    ]),
  };
};

it("puts what waits first, longest wait on top, and the rest under its workspace", () => {
  const { waiting, sections } = arrange([
    talk("site/a", 9),
    talk("app/asks-late", 1, { waits: true, waitingSinceMs: 20 }),
    talk("site/asks", 5, { waits: true, waitingSinceMs: 10 }),
    talk("app/asks-unknown", 1, { waits: true }),
    talk("app/quiet", 3),
    talk("app/runs", 8, { running: true }),
    talk("app/pin-b", 30, { pinned: true }),
    talk("app/pin-a", 2, { pinned: true }),
    talk("only/asks", 0, { waits: true, waitingSinceMs: 30 }),
  ]);
  expect(waiting).toEqual(["site/asks", "app/asks-late", "only/asks", "app/asks-unknown"]);
  expect(sections).toEqual([
    ["app", "pin-b,pin-a,runs,quiet", 0],
    ["site", "a", 0],
  ]);
});

it("leads with pinned workspaces, then the latest activity", () => {
  const talks = [talk("old/a", 90), talk("new/a", 1), talk("mid/a", 5)];
  expect(arrange(talks).sections.map(([key]) => key)).toEqual(["new", "mid", "old"]);
  expect(
    arrange(talks, { pinnedWorkspaceKeys: new Set(["old"]) }).sections.map(([key]) => key),
  ).toEqual(["old", "new", "mid"]);
});

it("cuts a workspace to three, never hiding what runs or was not looked at", () => {
  const talks = [1, 2, 3, 4, 5, 6].map((hour) => talk(`app/${hour}`, hour));
  expect(arrange(talks.slice(0, 4)).sections).toEqual([["app", "1,2,3,4", 0]]);
  expect(arrange(talks).sections).toEqual([["app", "1,2,3", 3]]);
  expect(arrange(talks, { shownInFull: new Set(["app"]) }).sections).toEqual([
    ["app", "1,2,3,4,5,6", 0],
  ]);
  // The kept order leaves the two at the end, where the cut would otherwise take them.
  const { order } = arrange(talks);
  const later = [
    ...talks.slice(0, 4),
    talk("app/5", 0, { unseen: true }),
    talk("app/6", 0, { running: true }),
    talk("app/7", 7),
  ];
  expect(arrange(later, { kept: { rooms: [], ...order } }).sections).toEqual([
    ["app", "7,1,2,5,6", 2],
  ]);
});

it("collapses what was quiet for a week, unless the user chose otherwise", () => {
  const week = 7 * 24;
  const talks = [talk("app/a", 1), talk("dusty/a", week), talk("dusty/b", week + 1)];
  expect(arrange(talks).sections).toEqual([
    ["app", "a", 0],
    ["dusty", "", 2],
  ]);
  expect(arrange(talks, { openByWorkspace: { app: false, dusty: true } }).sections).toEqual([
    ["app", "", 1],
    ["dusty", "a,b", 0],
  ]);
  expect(arrange([...talks, talk("dusty/c", week, { unseen: true })]).sections[1]).toEqual([
    "dusty",
    "c,a,b",
    0,
  ]);
});

it("moves nothing in a list someone looks at, and adds what is new on top", () => {
  const before = [talk("app/a", 1), talk("app/b", 2), talk("app/asks", 3), talk("site/a", 5)];
  const { order } = arrange(before);
  const after = [
    talk("app/a", 1),
    talk("app/b", 0, { running: true }),
    // It asked and was answered in between, and returns to its place.
    talk("app/asks", 0),
    talk("site/a", 0),
    talk("app/new", 0),
    talk("fresh/a", 4),
  ];
  expect(arrange(after, { kept: { rooms: [], ...order } }).sections).toEqual([
    ["fresh", "a", 0],
    ["app", "new,a,b,asks", 0],
    ["site", "a", 0],
  ]);
  expect(arrange(after).sections.map(([key]) => key)).toEqual(["app", "site", "fresh"]);
});

const rooms = (
  talks: ReadonlyArray<WorkspaceConversation>,
  options: Partial<Parameters<typeof arrangeRooms>[0]> = {},
) => {
  const section = arrangeRooms({
    kept: null,
    expanded: true,
    shownInFull: false,
    ...options,
    rooms: talks,
  });
  return { ...section, shown: section.shown.map(({ key }) => key).join() };
};

it("lists rooms that wait first, then what is new, and never hides those", () => {
  const talks = [
    talk("late", 1, { waits: true, waitingSinceMs: 20 }),
    talk("quiet-1", 1),
    talk("quiet-2", 2),
    talk("quiet-3", 3),
    talk("runs", 9, { running: true }),
    talk("unread", 8, { unseen: true }),
    talk("early", 30, { waits: true, waitingSinceMs: 10 }),
  ];
  expect(rooms(talks)).toMatchObject({
    shown: "early,late,unread,runs",
    hidden: 3,
    waiting: 2,
    running: 1,
    unseen: 1,
  });
  expect(rooms(talks, { shownInFull: true })).toMatchObject({
    shown: "early,late,unread,runs,quiet-1,quiet-2,quiet-3",
    canShowFewer: true,
  });
  expect(rooms(talks, { expanded: false })).toMatchObject({ shown: "", total: 7, waiting: 2 });
});

it("lifts a room that starts to wait and leaves the others where they are", () => {
  const { order } = rooms([talk("a", 1), talk("b", 2), talk("c", 3)]);
  const kept = { rooms: order, workspaces: [], conversations: [] };
  const later = [
    talk("a", 1),
    talk("b", 0, { waits: true, waitingSinceMs: 1 }),
    talk("c", 0, { running: true }),
  ];
  expect(rooms(later, { kept }).shown).toBe("b,a,c");
  expect(rooms(later).shown).toBe("b,c,a");
});
