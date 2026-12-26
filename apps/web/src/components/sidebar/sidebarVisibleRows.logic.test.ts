import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { SidebarListItem, SidebarSection } from "../Sidebar.logic";
import type { HybridProjectFolder } from "./SidebarHybrid.logic";
import type { SidebarAttentionGroup, SidebarAttentionRow } from "./sidebarAttention.logic";
import { buildSidebarVisibleRows, visibleThreadKeys } from "./sidebarVisibleRows.logic";

const thread = (id: string) =>
  makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(id),
    projectId: ProjectId.make("web"),
  });
const key = (id: string) => `local:${id}`;
const item = (id: string, section: SidebarSection = "active"): SidebarListItem => ({
  kind: "thread",
  key: key(id),
  section,
});
/** A thread the attention groups list, which keeps its place in the order below. */
const above = (id: string, section: SidebarSection = "active"): SidebarListItem => ({
  kind: "thread",
  key: key(id),
  section,
  hidden: true,
});
const attention = (id: string, group: SidebarAttentionGroup): SidebarAttentionRow => ({
  key: key(id),
  group,
  request: group === "waiting" ? "approval" : null,
  atMs: 0,
  failed: false,
  roomTitle: null,
  roomChat: null,
  pastOriginFilter: false,
});
const folder = (id: string, threads: readonly string[]) =>
  ({ group: { projectKey: id }, threads: threads.map(thread) }) as unknown as HybridProjectFolder;
const room = (lead: string, seats: readonly string[], expanded = false) => ({
  roomId: RoomId.make(`room:${lead}`),
  leadKey: key(lead),
  seatKeys: seats.map(key),
  expanded,
});

function build(overrides: Partial<Parameters<typeof buildSidebarVisibleRows>[0]>) {
  const items = overrides.items ?? [];
  const threads = items.flatMap((row) => (row.kind === "thread" ? [row] : []));
  return buildSidebarVisibleRows({
    items,
    listedKeys: new Set(threads.map((row) => row.key)),
    sectionByKey: new Map(threads.map((row) => [row.key, row.section])),
    routeKey: null,
    rooms: [],
    attention: [],
    unreachable: false,
    hybridFolders: null,
    projectFolders: null,
    ...overrides,
  });
}
const ids = (rows: ReturnType<typeof build>) =>
  visibleThreadKeys(rows).map((row) => row.slice("local:".length));
const shown = (rows: ReturnType<typeof build>) =>
  rows.flatMap((row) => {
    switch (row.kind) {
      case "label":
        return [`${row.label}:`];
      case "attention":
        return [row.row.key.slice("local:".length)];
      case "thread":
        return [row.key.slice("local:".length)];
      case "room":
        return ["room"];
      default:
        return [];
    }
  });

describe("buildSidebarVisibleRows", () => {
  it("lists what needs the user first, and again only in a folder the user opened", () => {
    const items = [
      item("pin", "pinned"),
      item("idle"),
      above("asks"),
      item("other"),
      above("runs", "working"),
    ];
    const rowsWhen = (collapsed: boolean) =>
      build({
        items,
        attention: [attention("asks", "waiting"), attention("runs", "running")],
        hybridFolders: [{ folder: folder("web", ["runs", "idle"]), collapsed }],
      });

    expect(shown(rowsWhen(true))).toEqual([
      "waiting:",
      "asks",
      "running:",
      "runs",
      "folders:",
      "activity:",
      "pin",
      "idle",
      "other",
    ]);
    expect(shown(rowsWhen(false)).slice(4)).toEqual([
      "folders:",
      "runs",
      "idle",
      "activity:",
      "pin",
      "other",
    ]);
    // The shortcuts stop at each thread once.
    expect(ids(rowsWhen(false))).toEqual(["asks", "runs", "idle", "pin", "other"]);
  });

  it("says a machine is out of reach where an empty list would read as all clear", () => {
    expect(build({ items: [item("idle")], unreachable: true }).map((row) => row.kind)).toEqual([
      "label",
      "unreachable",
      "label",
      "thread",
    ]);
  });

  it("carries a room up with its lead unless a folder still lists the lead", () => {
    const input = {
      items: [above("lead"), item("seat"), item("other")],
      attention: [attention("lead", "running")],
      rooms: [room("lead", ["lead", "seat"], true)],
    };
    expect(shown(build(input))).toEqual(["running:", "lead", "room", "seat", "activity:", "other"]);
    const hybridFolders = [{ folder: folder("web", ["lead"]), collapsed: false }];
    expect(shown(build({ ...input, hybridFolders }))).toEqual([
      "running:",
      "lead",
      "folders:",
      "lead",
      "room",
      "seat",
      "activity:",
      "other",
    ]);
  });

  it("folds seats under their lead and keeps the open seat there while the room is closed", () => {
    const items = [item("coder"), item("lead"), item("other"), item("reviewer")];
    const rooms = (expanded: boolean) => [room("lead", ["lead", "reviewer", "coder"], expanded)];
    expect(ids(build({ items, rooms: rooms(false) }))).toEqual(["lead", "other"]);
    expect(ids(build({ items, rooms: rooms(false), routeKey: key("coder") }))).toEqual([
      "lead",
      "coder",
      "other",
    ]);
    expect(ids(build({ items, rooms: rooms(true) }))).toEqual([
      "lead",
      "reviewer",
      "coder",
      "other",
    ]);
  });

  it("never loses a seat whose lead has no row", () => {
    const hiddenLead: SidebarListItem = {
      kind: "thread",
      key: key("lead"),
      section: "active",
      group: "g",
      hidden: true,
    };
    const items = [hiddenLead, item("seat")];
    const rooms = [room("lead", ["seat"], true)];
    // The lead is in a shelf that is closed.
    expect(ids(build({ items: [item("seat")], rooms }))).toEqual(["seat"]);
    // The lead is in a closed thread group: only the open seat needs a row.
    expect(ids(build({ items, rooms }))).toEqual([]);
    expect(ids(build({ items, rooms, routeKey: key("seat") }))).toEqual(["seat"]);
    // A lead that sits in another listed room keeps its own seats flat.
    expect(
      ids(
        build({
          items: [item("lead"), item("seat"), item("nested")],
          rooms: [room("lead", ["seat"], true), room("seat", ["nested"], true)],
        }),
      ),
    ).toEqual(["lead", "seat", "nested"]);
  });
});
