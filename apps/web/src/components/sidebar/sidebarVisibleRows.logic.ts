import type { RoomId } from "@t3tools/contracts/room";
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
  /** The room the row is a seat of. Its lead heads the room and is never one of its seats. */
  readonly seatOf?: RoomId;
}

/** One line of the sidebar. The list draws these in order and the keyboard walks the same list. */
export type SidebarVisibleRow =
  | SidebarVisibleThreadRow
  | { readonly kind: "label"; readonly label: SidebarAttentionGroup | "folders" | "activity" }
  /** A thread among those that wait, run or just finished. An open folder can list it again. */
  | { readonly kind: "attention"; readonly row: SidebarAttentionRow }
  /** Names the machines whose threads may be waiting unseen. */
  | { readonly kind: "unreachable" }
  | { readonly kind: "hybrid-folder"; readonly folder: HybridProjectFolder; collapsed: boolean }
  | { readonly kind: "project-folder"; readonly folder: SidebarProjectFolderRows }
  | { readonly kind: "project-folder-more"; readonly folder: SidebarProjectFolderRows }
  | { readonly kind: "group"; readonly key: string; readonly section: SidebarSection }
  | {
      readonly kind: "room";
      readonly roomId: RoomId;
      readonly leadKey: string;
      /** The lead's row the room hangs under. */
      readonly parentRowId: string;
      readonly expanded: boolean;
    }
  | { readonly kind: "marker"; readonly marker: SidebarListMarker };

export interface SidebarVisibleRoom {
  readonly roomId: RoomId;
  readonly leadKey: string;
  readonly seatKeys: readonly string[];
  readonly expanded: boolean;
}

interface SidebarVisibleRowsInput {
  /** What waits, runs or just finished. `items` hides these threads from the lists below. */
  readonly attention: readonly SidebarAttentionRow[];
  /** Some machine cannot say whether something waits there. */
  readonly unreachable: boolean;
  /** Pinned, active and shelf rows, in drag order. */
  readonly items: readonly SidebarListItem[];
  /** Threads the open sections list. A room folds its seats only under a listed lead. */
  readonly listedKeys: Pick<ReadonlySet<string>, "has">;
  readonly sectionByKey: ReadonlyMap<string, SidebarSection>;
  readonly routeKey: string | null;
  readonly rooms: readonly SidebarVisibleRoom[];
  /** Set in the default sidebar, which lists project folders above the rest. */
  readonly hybridFolders:
    | readonly { readonly folder: HybridProjectFolder; collapsed: boolean }[]
    | null;
  /** Set in the project-folder sidebar, where folders replace the active list. */
  readonly projectFolders: readonly SidebarProjectFolderRows[] | null;
}

function attentionRows(input: SidebarVisibleRowsInput): SidebarVisibleRow[] {
  return (["waiting", "running", "finished"] as const).flatMap((group): SidebarVisibleRow[] => {
    const rows = input.attention.filter((row) => row.group === group);
    const unreachable = group === "waiting" && input.unreachable;
    if (rows.length === 0 && !unreachable) return [];
    return [
      { kind: "label", label: group },
      ...rows.map((row) => ({ kind: "attention" as const, row })),
      ...(unreachable ? [{ kind: "unreachable" as const }] : []),
    ];
  });
}

function listRows(input: SidebarVisibleRowsInput): SidebarVisibleRow[] {
  const { hybridFolders, items, projectFolders } = input;
  const rows = attentionRows(input);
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

/** Moves every room's seats under its lead's row, wherever the list would have put them. */
function foldRoomSeats(
  rows: readonly SidebarVisibleRow[],
  input: SidebarVisibleRowsInput,
): readonly SidebarVisibleRow[] {
  const listed = input.rooms.filter((room) => input.listedKeys.has(room.leadKey));
  if (listed.length === 0) return rows;
  const seatKeys = new Set(
    listed.flatMap((room) => room.seatKeys.filter((key) => key !== room.leadKey)),
  );
  // A room whose lead sits in another room stays flat, so its seats keep a row.
  const roomByLeadKey = new Map(
    listed.filter((room) => !seatKeys.has(room.leadKey)).map((room) => [room.leadKey, room]),
  );
  const drawn = new Set(rows.flatMap((row) => (row.kind === "thread" ? [row.key] : [])));
  const attentionKeys = new Set(input.attention.map((row) => row.key));
  const hasRow = (key: string) => drawn.has(key) || attentionKeys.has(key);
  const folded = new Set<string>();
  for (const room of roomByLeadKey.values()) {
    for (const key of room.seatKeys) {
      // The open seat of a lead with no row, such as one in a closed group, keeps its own.
      if (key !== room.leadKey && (hasRow(room.leadKey) || key !== input.routeKey)) {
        folded.add(key);
      }
    }
  }
  const seated = new Set<string>();
  return rows.flatMap((row): readonly SidebarVisibleRow[] => {
    if (row.kind !== "thread" && row.kind !== "attention") return [row];
    const key = row.kind === "thread" ? row.key : row.row.key;
    if (row.kind === "thread" && folded.has(key)) return [];
    const room = roomByLeadKey.get(key);
    // A lead that asks or runs carries its room up with it, unless a list below still has its row.
    if (room === undefined || (row.kind === "attention" && drawn.has(key))) return [row];
    return [
      row,
      {
        kind: "room",
        roomId: room.roomId,
        leadKey: room.leadKey,
        parentRowId: row.kind === "attention" ? sidebarAttentionRowId(key) : key,
        expanded: room.expanded,
      },
      ...room.seatKeys.flatMap((key): readonly SidebarVisibleRow[] => {
        const section = input.sectionByKey.get(key);
        // A closed room still lists the open seat, so the user can see where they are.
        const shown = room.expanded || (key === input.routeKey && !attentionKeys.has(key));
        if (section === undefined || !shown || !folded.has(key) || seated.has(key)) return [];
        seated.add(key);
        return [{ kind: "thread", key, section, seatOf: room.roomId }];
      }),
    ];
  });
}

export function buildSidebarVisibleRows(
  input: SidebarVisibleRowsInput,
): readonly SidebarVisibleRow[] {
  return foldRoomSeats(listRows(input), input);
}

/**
 * Every row that opens a thread, top to bottom. A thread at the top can have a second row in an
 * open folder, group or room, so ranges go by row; what has one place per thread drops repeats.
 */
export function visibleThreadRows(rows: readonly SidebarVisibleRow[]): readonly ThreadRow[] {
  return rows.flatMap((row) => {
    if (row.kind === "thread") return [{ rowId: row.key, threadKey: row.key }];
    if (row.kind !== "attention" || row.row.roomChat !== null) return [];
    return [{ rowId: sidebarAttentionRowId(row.row.key), threadKey: row.row.key }];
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
          return `${row.section}:${row.key}:${row.folderKey ?? row.seatOf ?? ""}`;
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
          return `room:${row.leadKey}`;
        case "marker":
          return row.marker;
      }
    })
    .join("\n");
}
