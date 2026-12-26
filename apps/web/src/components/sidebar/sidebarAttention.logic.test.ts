import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId, type ProjectRoomSummary } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { SidebarSection } from "../Sidebar.logic";
import {
  holdSidebarAttention,
  projectSidebarAttention,
  type SidebarAttentionRow,
} from "./sidebarAttention.logic";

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
  roomTitle: null,
  roomChat: null,
});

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

it("opens the room for a member whose machine this client has no threads from", () => {
  const lead = makeThreadFixture({ environmentId: MAC, id: ThreadId.make("lead") });
  const summary = {
    room: {
      id: RoomId.make("room"),
      projectId: ProjectId.make("web"),
      title: "Covers",
      archivedAt: null,
      pausedAt: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    leadThreadId: lead.id,
    seatThreadIds: [],
    seatThreadRefs: [
      { environmentId: MAC, threadId: lead.id },
      { environmentId: MINI, threadId: ThreadId.make("seat") },
    ],
    seatSummaries: [
      { handle: "lead", name: "Lead", state: "idle" },
      { handle: "editor", name: "Editor", state: "waiting_owner" },
    ],
  } as unknown as ProjectRoomSummary;
  const attention = projectSidebarAttention({
    threads: [lead],
    allThreads: [lead],
    roomsByEnvironment: new Map([[MAC, [summary]]]),
    environments: [{ environmentId: MAC, link: "live" }],
    environmentId: null,
    scopedProjectKeys: null,
    localVisitedAtByKey: {},
    now: "2026-01-01T00:00:00.000Z",
  });
  expect(attention.rows).toMatchObject([
    {
      key: "mini:seat",
      group: "waiting",
      roomTitle: "Covers · Editor",
      roomChat: { environmentId: MAC, threadId: lead.id },
    },
  ]);
});
