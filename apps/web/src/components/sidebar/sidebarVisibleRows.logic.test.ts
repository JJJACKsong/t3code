import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/room";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { SidebarListItem, SidebarSection } from "../Sidebar.logic";
import type { HybridProjectFolder } from "./SidebarHybrid.logic";
import type { SidebarAttentionGroup, SidebarAttentionRow } from "./sidebarAttention.logic";
import type { SidebarRoom, SidebarRoomSeat } from "./sidebarRooms.logic";
import { threadKeysBetweenRows } from "../../threadSelectionStore";
import {
  buildSidebarVisibleRows,
  openThreadRow,
  visibleThreadRows,
} from "./sidebarVisibleRows.logic";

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
  pastOriginFilter: false,
});
const folder = (id: string, threads: readonly string[]) =>
  ({ group: { projectKey: id }, threads: threads.map(thread) }) as unknown as HybridProjectFolder;
const seat = (id: string, kind: "waiting" | "idle" = "idle"): SidebarRoomSeat => ({
  key: key(id),
  environmentId: EnvironmentId.make("local"),
  threadId: ThreadId.make(id),
  seatId: null,
  name: id,
  state: kind === "waiting" ? { kind, request: "approval" } : { kind },
  waitingOnChildren: false,
  activeSubagentCount: 0,
  contextPercent: null,
});
const room = (
  id: string,
  members: readonly SidebarRoomSeat[] = [],
  standing: SidebarRoom["standing"] = "idle",
): SidebarRoom => ({
  key: `local:${id}`,
  environmentId: EnvironmentId.make("local"),
  roomId: RoomId.make(id),
  title: id,
  standing,
  paused: false,
  activeSubagentCount: 0,
  waitingOnChildrenCount: 0,
  unreadCount: 0,
  activityMs: 0,
  lead: seat(`${id}-lead`),
  members,
});

function build(overrides: Partial<Parameters<typeof buildSidebarVisibleRows>[0]>) {
  return buildSidebarVisibleRows({
    items: [],
    routeKey: null,
    rooms: [],
    expandedRoomKeys: new Set(),
    showsAllRooms: false,
    attention: [],
    unreachable: false,
    hybridFolders: null,
    projectFolders: null,
    ...overrides,
  });
}
const HELD = { has: () => true };
const ids = (rows: ReturnType<typeof build>) =>
  visibleThreadRows(rows, HELD).map((row) => row.rowId.replaceAll("local:", ""));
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
        return [row.room.title];
      case "seat":
        return [`- ${row.seat.name}`];
      case "rooms-more":
        return [row.showsAll ? "less" : `${row.hiddenCount} more`];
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
    expect(ids(rowsWhen(false))).toEqual([
      "attention:asks",
      "attention:runs",
      "runs",
      "idle",
      "pin",
      "other",
    ]);
  });

  it("says a machine is out of reach where an empty list would read as all clear", () => {
    expect(build({ items: [item("idle")], unreachable: true }).map((row) => row.kind)).toEqual([
      "label",
      "unreachable",
      "label",
      "thread",
    ]);
  });

  it("gives rooms a section of their own, a member that waits first in an open one", () => {
    const covers = room("covers", [seat("draw"), seat("design", "waiting")], "waiting");
    const input = {
      items: [item("idle")],
      attention: [attention("asks", "waiting"), attention("runs", "running")],
      rooms: [covers, room("picks", [seat("write")])],
    };
    expect(shown(build({ ...input, expandedRoomKeys: new Set([covers.key]) }))).toEqual([
      "waiting:",
      "asks",
      "rooms:",
      "covers",
      "- design",
      "- draw",
      "picks",
      "running:",
      "runs",
      "activity:",
      "idle",
    ]);
    // A closed room still shows the member the user has open.
    expect(shown(build({ ...input, routeKey: key("write") })).slice(2, 6)).toEqual([
      "rooms:",
      "covers",
      "picks",
      "- write",
    ]);
    expect(shown(build({ items: [item("idle")] }))).toEqual(["idle"]);
  });

  it("never keeps a room that waits, or the open one, behind Show more", () => {
    const waiting = Array.from({ length: 6 }, (_, index) => room(`w${index}`, [], "waiting"));
    const rooms = [...waiting, room("idle"), room("open"), room("settled", [], "away")];
    const listed = ["rooms:", ...waiting.map((row) => row.title), "open"];
    const input = { rooms, routeKey: key("open-lead") };
    expect(shown(build(input))).toEqual([...listed, "2 more"]);
    expect(shown(build({ ...input, showsAllRooms: true }))).toEqual([
      "rooms:",
      ...rooms.map((row) => row.title),
      "less",
    ]);
    // A room put away stays there even when there is room for it.
    expect(shown(build({ rooms: [room("a"), room("b", [], "away")] }))).toEqual([
      "rooms:",
      "a",
      "1 more",
    ]);
  });

  it("ranges from the row used when a thread has another", () => {
    const covers = room("covers", [seat("design"), seat("draw")]);
    const picks = room("picks", [seat("design")]);
    const visible = build({
      items: [
        { kind: "group", key: "group:g", section: "active" } as SidebarListItem,
        { ...item("member"), group: "g" } as SidebarListItem,
        item("last"),
      ],
      attention: [attention("asks", "waiting"), attention("member", "running")],
      rooms: [covers, picks],
      expandedRoomKeys: new Set([covers.key, picks.key]),
    });
    const rows = visibleThreadRows(visible, HELD);
    const rowIds = ids(visible);
    expect(rowIds).toEqual([
      "attention:asks",
      "room:covers",
      "seat:covers:design",
      "seat:covers:draw",
      "room:picks",
      "seat:picks:design",
      "attention:member",
      "member",
      "last",
    ]);
    const range = (from: string, to: string) =>
      threadKeysBetweenRows(rows, rows[rowIds.indexOf(from)]!.rowId, rows[rowIds.indexOf(to)]!);
    expect(range("seat:covers:design", "seat:covers:draw")).toEqual([key("design"), key("draw")]);
    expect(range("last", "member")).toEqual([key("member"), key("last")]);
    expect(range("attention:member", "seat:picks:design")).toEqual([key("design"), key("member")]);
    // A member whose thread this client does not hold has nothing to select.
    expect(
      visibleThreadRows(visible, new Set([key("draw")])).map((row) => row.threadKey),
    ).not.toContain(key("design"));

    // Opened some other way, such as from the command palette, it starts at the closest row.
    const start = (openedRow: (typeof rows)[number] | null, to: string) =>
      openThreadRow(rows, { openThreadKey: key("member"), openedRow, toRowId: key(to) })?.rowId;
    expect(start(null, "last")).toBe(key("member"));
    const top = rows[rowIds.indexOf("attention:member")]!;
    expect(start(top, "last")).toBe(top.rowId);
  });
});
