import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { SidebarListItem, SidebarSection } from "../Sidebar.logic";
import type { HybridProjectFolder } from "./SidebarHybrid.logic";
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
    hybrid: null,
    projectFolders: null,
    ...overrides,
  });
}
const ids = (rows: ReturnType<typeof build>) =>
  visibleThreadKeys(rows).map((row) => row.slice("local:".length));

describe("buildSidebarVisibleRows", () => {
  it("lists each thread once: an open folder takes it from In progress and Recent activity", () => {
    const items = [item("pin", "pinned"), item("idle"), item("busy"), item("other")];
    const folders = [folder("web", ["busy", "idle"])];
    const inProgressThreads = [thread("busy")];
    const rowsWhen = (collapsed: boolean) =>
      build({
        items,
        hybrid: { folders: folders.map((folder) => ({ folder, collapsed })), inProgressThreads },
      });
    const labels = (rows: ReturnType<typeof build>) =>
      rows.flatMap((row) => (row.kind === "label" ? [row.label] : []));

    expect(ids(rowsWhen(true))).toEqual(["busy", "pin", "idle", "other"]);
    expect(labels(rowsWhen(true))).toEqual(["folders", "in-progress", "activity"]);
    expect(ids(rowsWhen(false))).toEqual(["busy", "idle", "pin", "other"]);
    expect(labels(rowsWhen(false))).toEqual(["folders", "activity"]);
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
