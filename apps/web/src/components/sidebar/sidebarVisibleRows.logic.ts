import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { ThreadRow } from "../../threadSelectionStore";
import {
  threadShellKey,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "../Sidebar.logic";
import type { HybridProjectFolder } from "./SidebarHybrid.logic";
import {
  sidebarAttentionRowId,
  type SidebarAttentionGroup,
  type SidebarAttentionRow,
} from "./sidebarAttention.logic";
import {
  sidebarRoomRowId,
  sidebarRoomSeats,
  sidebarSeatRowId,
  type SidebarRoom,
  type SidebarRoomSeat,
} from "./sidebarRooms.logic";

/** Rooms listed before the rest wait behind "Show more". */
const ROOM_PREVIEW_COUNT = 5;

export interface SidebarProjectFolderRows {
  readonly group: SidebarProjectSnapshot;
  readonly collapsed: boolean;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly hiddenThreads: readonly EnvironmentThreadShell[];
  readonly canShowLess: boolean;
}

export interface SidebarVisibleThreadRow {
  readonly kind: "thread";
  readonly key: string;
  readonly section: SidebarSection;
  /** The project folder the row sits in. */
  readonly folderKey?: string;
  /** A default-sidebar folder row, which a drag cannot move. */
  readonly pinnedInFolder?: true;
}

/** One line of the sidebar. The list draws these in order and the keyboard walks the same list. */
export type SidebarVisibleRow =
  | SidebarVisibleThreadRow
  | {
      readonly kind: "label";
      readonly label: SidebarAttentionGroup | "rooms" | "folders" | "activity";
    }
  /** A thread among those that wait, run or just finished. An open folder can list it again. */
  | { readonly kind: "attention"; readonly row: SidebarAttentionRow }
  /** Names the machines whose threads may be waiting unseen. */
  | { readonly kind: "unreachable" }
  /** A room, which stands for its lead. */
  | { readonly kind: "room"; readonly room: SidebarRoom; readonly expanded: boolean }
  /** A member under its room. */
  | { readonly kind: "seat"; readonly room: SidebarRoom; readonly seat: SidebarRoomSeat }
  | { readonly kind: "rooms-more"; readonly hiddenCount: number; readonly showsAll: boolean }
  | { readonly kind: "hybrid-folder"; readonly folder: HybridProjectFolder; collapsed: boolean }
  | { readonly kind: "project-folder"; readonly folder: SidebarProjectFolderRows }
  | { readonly kind: "project-folder-more"; readonly folder: SidebarProjectFolderRows }
  | { readonly kind: "group"; readonly key: string; readonly section: SidebarSection }
  | { readonly kind: "marker"; readonly marker: SidebarListMarker };

interface SidebarVisibleRowsInput {
  /** What waits, runs or just finished. `items` hides these threads from the lists below. */
  readonly attention: readonly SidebarAttentionRow[];
  /** Some machine cannot say whether something waits there. */
  readonly unreachable: boolean;
  /** Pinned, active and shelf rows, in drag order. */
  readonly items: readonly SidebarListItem[];
  readonly routeKey: string | null;
  /** In list order. */
  readonly rooms: readonly SidebarRoom[];
  readonly expandedRoomKeys: ReadonlySet<string>;
  readonly showsAllRooms: boolean;
  /** Set in the default sidebar, which lists project folders above the rest. */
  readonly hybridFolders:
    | readonly { readonly folder: HybridProjectFolder; collapsed: boolean }[]
    | null;
  /** Set in the project-folder sidebar, where folders replace the active list. */
  readonly projectFolders: readonly SidebarProjectFolderRows[] | null;
}

function attentionRows(
  input: SidebarVisibleRowsInput,
  group: SidebarAttentionGroup,
): SidebarVisibleRow[] {
  const rows = input.attention.filter((row) => row.group === group);
  const unreachable = group === "waiting" && input.unreachable;
  if (rows.length === 0 && !unreachable) return [];
  return [
    { kind: "label", label: group },
    ...rows.map((row) => ({ kind: "attention" as const, row })),
    ...(unreachable ? [{ kind: "unreachable" as const }] : []),
  ];
}

function roomRows(input: SidebarVisibleRowsInput): SidebarVisibleRow[] {
  const { expandedRoomKeys, rooms, routeKey, showsAllRooms } = input;
  if (rooms.length === 0) return [];
  // Who waits and where the user is must never sit behind "Show more".
  const previewed = rooms.filter(
    (room, index) =>
      room.standing === "waiting" ||
      sidebarRoomSeats(room).some((seat) => seat.key === routeKey) ||
      (index < ROOM_PREVIEW_COUNT && room.standing !== "away"),
  );
  const hiddenCount = rooms.length - previewed.length;
  return [
    { kind: "label", label: "rooms" },
    ...(showsAllRooms ? rooms : previewed).flatMap((room): SidebarVisibleRow[] => {
      const expanded = expandedRoomKeys.has(room.key);
      const waits = (seat: SidebarRoomSeat) => seat.state.kind === "waiting";
      return [
        { kind: "room", room, expanded },
        ...[...room.members.filter(waits), ...room.members.filter((seat) => !waits(seat))]
          // A closed room still lists the open member, so the user can see where they are.
          .filter((seat) => expanded || seat.key === routeKey)
          .map((seat) => ({ kind: "seat" as const, room, seat })),
      ];
    }),
    ...(hiddenCount > 0
      ? [{ kind: "rooms-more" as const, hiddenCount, showsAll: showsAllRooms }]
      : []),
  ];
}

export function buildSidebarVisibleRows(
  input: SidebarVisibleRowsInput,
): readonly SidebarVisibleRow[] {
  const { hybridFolders, items, projectFolders } = input;
  const rows = [
    ...attentionRows(input, "waiting"),
    ...roomRows(input),
    ...attentionRows(input, "running"),
    ...attentionRows(input, "finished"),
  ];
  const placed = new Set<string>();
  if (hybridFolders !== null) {
    if (hybridFolders.length > 0) rows.push({ kind: "label", label: "folders" });
    for (const { folder, collapsed } of hybridFolders) {
      rows.push({ kind: "hybrid-folder", folder, collapsed });
      if (collapsed) continue;
      for (const thread of folder.threads) {
        const key = threadShellKey(thread);
        placed.add(key);
        rows.push({
          kind: "thread",
          key,
          section: "active",
          folderKey: folder.group.projectKey,
          pinnedInFolder: true,
        });
      }
    }
  }
  let listsActivity = false;
  const rest: SidebarVisibleRow[] = [];
  for (const item of items) {
    if (item.kind === "group") {
      rest.push({ kind: "group", key: item.key, section: item.section });
      listsActivity ||= item.section === "pinned" || item.section === "active";
      continue;
    }
    if (item.kind === "marker") {
      if (item.marker !== "active-placeholder" || projectFolders === null) {
        rest.push({ kind: "marker", marker: item.marker });
        continue;
      }
      if (rows.length > 0 && projectFolders.length > 0) {
        rest.push({ kind: "label", label: "folders" });
      }
      for (const folder of projectFolders) {
        rest.push({ kind: "project-folder", folder });
        for (const thread of folder.threads) {
          rest.push({
            kind: "thread",
            key: threadShellKey(thread),
            section: "active",
            folderKey: folder.group.projectKey,
          });
        }
        if ((!folder.collapsed && folder.hiddenThreads.length > 0) || folder.canShowLess) {
          rest.push({ kind: "project-folder-more", folder });
        }
      }
      continue;
    }
    if (item.hidden || placed.has(item.key)) continue;
    if (projectFolders !== null && item.section === "active") continue;
    rest.push({ kind: "thread", key: item.key, section: item.section });
    listsActivity ||= item.section === "pinned" || item.section === "active";
  }
  if (rows.length > 0 && listsActivity) rows.push({ kind: "label", label: "activity" });
  return [...rows, ...rest];
}

/**
 * Every row that acts on a thread this client holds, top to bottom. A thread at the top can have a
 * second row in an open folder or group, and a member one per room, so ranges go by row; what has
 * one place per thread drops repeats.
 */
export function visibleThreadRows(
  rows: readonly SidebarVisibleRow[],
  roomThreads: Pick<ReadonlyMap<string, unknown>, "has">,
): readonly ThreadRow[] {
  return rows.flatMap((row): ThreadRow[] => {
    switch (row.kind) {
      case "thread":
        return [{ rowId: row.key, threadKey: row.key }];
      case "attention":
        return [{ rowId: sidebarAttentionRowId(row.row.key), threadKey: row.row.key }];
      case "room": {
        const threadKey = row.room.lead.key;
        return roomThreads.has(threadKey)
          ? [{ rowId: sidebarRoomRowId(row.room.key), threadKey }]
          : [];
      }
      case "seat": {
        const threadKey = row.seat.key;
        return roomThreads.has(threadKey)
          ? [{ rowId: sidebarSeatRowId(row.room.key, threadKey), threadKey }]
          : [];
      }
      default:
        return [];
    }
  });
}

/**
 * Which of the open thread's rows a range starts from: the one the user opened it with, even when
 * it is gone, so the range does not jump to another. A thread opened elsewhere, such as from the
 * command palette, starts at its row closest to where the range ends.
 */
export function openThreadRow(
  rows: readonly ThreadRow[],
  input: {
    readonly openThreadKey: string | null;
    readonly openedRow: ThreadRow | null;
    readonly toRowId: string;
  },
): ThreadRow | null {
  const own = rows.filter((row) => row.threadKey === input.openThreadKey);
  if (own.length > 0 && input.openedRow?.threadKey === input.openThreadKey) return input.openedRow;
  const to = rows.findIndex((row) => row.rowId === input.toRowId);
  const distance = (row: ThreadRow) => Math.abs(rows.indexOf(row) - to);
  return own.toSorted((left, right) => distance(left) - distance(right))[0] ?? null;
}

/** Changes only when a row appears, leaves or moves. */
export function visibleRowsLayoutKey(rows: readonly SidebarVisibleRow[]): string {
  return rows
    .map((row) => {
      switch (row.kind) {
        case "thread":
          return `${row.section}:${row.key}:${row.folderKey ?? ""}`;
        case "label":
          return row.label;
        case "attention":
          return `${row.row.group}:${row.row.key}`;
        case "unreachable":
          return row.kind;
        case "hybrid-folder":
        case "project-folder":
          return `folder:${row.folder.group.projectKey}`;
        case "project-folder-more":
          return `more:${row.folder.group.projectKey}:${row.folder.canShowLess}`;
        case "group":
          return row.key;
        case "room":
          return sidebarRoomRowId(row.room.key);
        case "seat":
          return sidebarSeatRowId(row.room.key, row.seat.key);
        case "rooms-more":
          return `${row.kind}:${row.showsAll}`;
        case "marker":
          return row.marker;
      }
    })
    .join("\n");
}
