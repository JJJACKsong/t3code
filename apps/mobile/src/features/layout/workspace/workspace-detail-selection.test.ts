import type { HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import * as NodeModule from "node:module";
import { describe, expect, it } from "vite-plus/test";
import { homeEntryDetail } from "../../home/phone/homeEntryDetail";
import {
  selectWorkspaceDetail,
  setNativelyPoppingWorkspaceRoute,
  workspaceDetailIsBelow,
  workspaceDetailLinkAction,
  workspaceDetailRouter,
  type WorkspaceDetail,
} from "./workspace-detail-selection";

const require = NodeModule.createRequire(import.meta.url);
const requireFromNative = NodeModule.createRequire(
  require.resolve("@react-navigation/native/package.json"),
);
const requireFromCore = NodeModule.createRequire(
  requireFromNative.resolve("@react-navigation/core/package.json"),
);
const { StackActions, StackRouter } = requireFromCore("@react-navigation/routers") as {
  readonly StackActions: typeof import("@react-navigation/native").StackActions;
  readonly StackRouter: typeof import("@react-navigation/native").StackRouter;
};

const base = StackRouter({});
const router = { ...base, ...workspaceDetailRouter(base) };
const options = {
  routeNames: [
    "Home",
    "RoomChat",
    "Thread",
    "ThreadFiles",
    "PullRequest",
    "PullRequestReviewers",
    "Settings",
    "SettingsAppearance",
    "SettingsArchive",
    "GitOverview",
  ],
  routeParamList: {},
  routeGetIdList: {},
};
type State = ReturnType<typeof base.getInitialState>;
type RouterAction = Parameters<typeof base.getStateForAction>[1];

const threadA = { name: "Thread", params: { environmentId: "env", threadId: "a" } } as const;
const threadB = { name: "Thread", params: { environmentId: "env", threadId: "b" } } as const;
const pullRequest = {
  name: "PullRequest",
  params: { environmentId: "env", projectId: "p", repository: "o/r", number: 1, host: "h" },
} as const;

function apply(state: State, action: Parameters<typeof base.getStateForAction>[1]) {
  const next = router.getStateForAction(state, action, options);
  if (!next) throw new Error(`Router rejected ${action.type}`);
  // React Navigation rehydrates every state a router returns, as a stale RESET needs.
  return base.getRehydratedState(next as State, options);
}

function select(
  state: State,
  detail: WorkspaceDetail,
  sheet?: Parameters<typeof selectWorkspaceDetail>[1],
) {
  return apply(state, selectWorkspaceDetail(detail, sheet) as unknown as RouterAction);
}

function push(state: State, name: string, params?: object) {
  return apply(state, StackActions.push(name, params));
}

const home = () => base.getInitialState(options);
const page = (state: State) => ({
  names: state.routes.map((route) => route.name),
  index: state.index,
});

describe("selectWorkspaceDetail", () => {
  it("swaps the open thread in place instead of pushing another", () => {
    const first = select(home(), threadA);
    const second = select(first, threadB);
    expect(page(second)).toEqual({ names: ["Home", "Thread"], index: 1 });
    expect(second.routes[1]?.key).toBe(first.routes[1]?.key);
    expect(second.routes[1]?.params).toEqual(threadB.params);
  });

  it.each([
    ["a page drilled into from the thread", (state: State) => push(state, "ThreadFiles")],
    ["a sheet", (state: State) => push(state, "GitOverview")],
  ])("leaves only the selection when %s is on top", (_, drillIn) => {
    const thread = select(home(), threadA);
    const selected = select(drillIn(thread), threadA);
    expect(page(selected)).toEqual({ names: ["Home", "Thread"], index: 1 });
    expect(selected.routes[1]?.key).toBe(thread.routes[1]?.key);
  });

  it("replaces another tab's page and Settings with the selection", () => {
    const settings = push(push(select(home(), threadA), "Settings"), "SettingsAppearance");
    const selected = select(settings, pullRequest);
    expect(page(selected)).toEqual({ names: ["Home", "PullRequest"], index: 1 });
    expect(selected.routes[0]?.key).toBe(settings.routes[0]?.key);
  });

  it("puts Home under a cold-linked page and a sheet over the selection", () => {
    const cold = apply(home(), { type: "RESET", payload: { index: 0, routes: [pullRequest] } });
    const selected = select(cold, pullRequest, {
      name: "PullRequestReviewers",
      params: pullRequest.params,
    });
    expect(page(selected)).toEqual({
      names: ["Home", "PullRequest", "PullRequestReviewers"],
      index: 2,
    });
  });
});

describe("pushing a pull request", () => {
  it("updates the one already on top instead of stacking a copy", () => {
    const shown = push(select(home(), threadA), pullRequest.name, pullRequest.params);
    const target = { ...pullRequest.params, navigationUrl: "u", navigationId: 1 };
    const again = push(shown, pullRequest.name, target);
    expect(page(again)).toEqual({ names: ["Home", "Thread", "PullRequest"], index: 2 });
    expect(again.routes[2]?.key).toBe(shown.routes[2]?.key);
    expect(again.routes[2]?.params).toEqual(target);
  });

  it("opens a new page over the one native Back is popping", () => {
    const shown = push(select(home(), threadA), pullRequest.name, pullRequest.params);
    setNativelyPoppingWorkspaceRoute(shown.routes[2]?.key ?? null);
    try {
      const opened = push(shown, pullRequest.name, pullRequest.params);
      expect(page(opened)).toEqual({
        names: ["Home", "Thread", "PullRequest", "PullRequest"],
        index: 3,
      });
    } finally {
      setNativelyPoppingWorkspaceRoute(null);
    }
  });

  it("still opens over a sheet covering the same pull request", () => {
    const shown = push(select(home(), pullRequest), "GitOverview");
    const opened = push(shown, pullRequest.name, pullRequest.params);
    expect(page(opened)).toEqual({
      names: ["Home", "PullRequest", "GitOverview", "PullRequest"],
      index: 3,
    });
  });
});

describe("workspaceDetailLinkAction", () => {
  it("selects a linked thread or pull request, and leaves other links alone", () => {
    expect(workspaceDetailLinkAction({ routes: [{ name: "Home" }, threadA] })).toEqual(
      selectWorkspaceDetail(threadA),
    );
    expect(workspaceDetailLinkAction({ routes: [pullRequest] })).toEqual(
      selectWorkspaceDetail(pullRequest),
    );
    expect(
      workspaceDetailLinkAction({
        routes: [{ name: "Home" }, { name: "Settings" }, { name: "SettingsAppearance" }],
      }),
    ).toBeUndefined();
  });
});

it("selects group links as workspace details on phone and split layouts", () => {
  const room = { name: "RoomChat", params: { environmentId: "a", roomId: "r" } } as const;
  const selected = select(select(home(), threadA), room);
  expect(page(selected)).toEqual({ names: ["Home", "RoomChat"], index: 1 });
  const switched = select(selected, { ...room, params: { ...room.params, environmentId: "b" } });
  expect(switched.routes[1]?.params).toEqual({ environmentId: "b", roomId: "r" });
  expect(workspaceDetailLinkAction({ routes: [room] })).toEqual({
    type: "SELECT_WORKSPACE_DETAIL",
    payload: { detail: room },
  });
});

it("opens a room member's plan in the member's own thread, with Home behind it", () => {
  const environmentId = EnvironmentId.make("env");
  const waiting = {
    key: "env:b",
    environmentId,
    threadId: ThreadId.make("b"),
    room: {
      environmentId,
      roomId: RoomId.make("r"),
      title: "Launch",
      seatName: "Planner",
      seatCount: 3,
    },
    thread: null,
    request: "plan",
    sinceMs: null,
  } satisfies HomeWaitingEntry;
  const start = home();
  const plan = select(start, homeEntryDetail(waiting));
  expect(plan.routes[1]).toMatchObject(threadB);
  expect(apply(plan, StackActions.pop()).routes).toEqual(start.routes);
  const approval = select(start, homeEntryDetail({ ...waiting, request: "approval" }));
  expect(page(approval)).toEqual({ names: ["Home", "RoomChat"], index: 1 });
});

it("opens the room from Home for what a member runs or finished, not the member's thread", () => {
  const entry = {
    key: "env:b",
    environmentId: EnvironmentId.make("env"),
    threadId: ThreadId.make("b"),
    room: {
      environmentId: EnvironmentId.make("host"),
      roomId: RoomId.make("r"),
      title: "Launch",
      seatName: "Planner",
      seatCount: 3,
    },
    thread: {} as never,
  };
  const start = home();
  for (const detail of [
    homeEntryDetail({ ...entry, startedMs: null }),
    homeEntryDetail({ ...entry, outcome: "completed", finishedMs: 1 }),
  ]) {
    expect(select(start, detail).routes[1]).toMatchObject({
      name: "RoomChat",
      params: { environmentId: "host", roomId: "r" },
    });
  }
  const alone = select(start, homeEntryDetail({ ...entry, room: null, startedMs: null }));
  expect(alone.routes[1]).toMatchObject(threadB);
});

it("reuses the room on top for repeated pushes unless native Back is popping it", () => {
  const archive = push(home(), "SettingsArchive");
  const params = { environmentId: "env", roomId: "r" };
  const room = push(archive, "RoomChat", params);
  const repeated = push(room, "RoomChat", params);
  expect(repeated).toBe(room);
  expect(apply(repeated, StackActions.pop()).routes).toEqual(archive.routes);

  setNativelyPoppingWorkspaceRoute(room.routes[room.index]?.key ?? null);
  try {
    expect(push(room, "RoomChat", params).index).toBe(room.index + 1);
  } finally {
    setNativelyPoppingWorkspaceRoute(null);
  }
});

it("keeps the source thread on Back and reuses its room across repeated member visits", () => {
  const thread = select(home(), threadA);
  const params = { environmentId: "env", roomId: "r" };
  const room = push(thread, "RoomChat", params);
  expect(apply(room, StackActions.pop()).routes).toEqual(thread.routes);
  expect(workspaceDetailIsBelow(room, threadA)).toBe(true);
  expect(workspaceDetailIsBelow(room, threadB)).toBe(false);
  expect(
    workspaceDetailIsBelow(room, {
      name: "Thread",
      params: { ...threadA.params, environmentId: "other" },
    }),
  ).toBe(false);
  const member = push(room, "Thread", threadB.params);
  expect(
    workspaceDetailIsBelow(member, { name: "RoomChat", params: { ...params, title: "Updated" } }),
  ).toBe(true);
  expect(push(member, "RoomChat", { ...params, roomId: "other" }).index).toBe(member.index + 1);
  expect(push(member, "RoomChat", { ...params, environmentId: "other" }).index).toBe(
    member.index + 1,
  );
  const deeper = push(member, "Thread", threadA.params);
  expect(push(deeper, "RoomChat", params).index).toBe(deeper.index + 1);
  let current = room;
  for (let i = 0; i < 3; i++) {
    current = push(push(current, "Thread", threadB.params), "RoomChat", params);
    expect(current.routes).toEqual(room.routes);
  }
  const other = push(current, "RoomChat", { ...params, environmentId: "other" });
  expect(other.index).toBe(room.index + 1);
});
