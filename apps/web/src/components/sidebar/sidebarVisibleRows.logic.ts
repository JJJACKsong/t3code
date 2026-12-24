import type { RoomId } from "@t3tools/contracts/room";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  threadShellKey,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "../Sidebar.logic";
import type { HybridProjectFolder } from "./SidebarHybrid.logic";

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
  | { readonly kind: "label"; readonly label: "folders" | "in-progress" | "activity" }
  | { readonly kind: "hybrid-folder"; readonly folder: HybridProjectFolder; collapsed: boolean }
  | { readonly kind: "project-folder"; readonly folder: SidebarProjectFolderRows }
  | { readonly kind: "project-folder-more"; readonly folder: SidebarProjectFolderRows }
  | { readonly kind: "group"; readonly key: string; readonly section: SidebarSection }
  | {
      readonly kind: "room";
      readonly roomId: RoomId;
      readonly leadKey: string;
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
  /** Pinned, active and shelf rows, in drag order. */
  readonly items: readonly SidebarListItem[];
  /** Threads the open sections list. A room folds its seats only under a listed lead. */
  readonly listedKeys: Pick<ReadonlySet<string>, "has">;
  readonly sectionByKey: ReadonlyMap<string, SidebarSection>;
  readonly routeKey: string | null;
  readonly rooms: readonly SidebarVisibleRoom[];
  /** Set in the default sidebar, which lists folders and running work above the rest. */
  readonly hybrid: {
    readonly folders: readonly { readonly folder: HybridProjectFolder; collapsed: boolean }[];
    readonly inProgressThreads: readonly EnvironmentThreadShell[];
  } | null;
  /** Set in the project-folder sidebar, where folders replace the active list. */
  readonly projectFolders: readonly SidebarProjectFolderRows[] | null;
}

function listRows(input: SidebarVisibleRowsInput): SidebarVisibleRow[] {
  const { hybrid, items, projectFolders } = input;
  const rows: SidebarVisibleRow[] = [];
  const placed = new Set<string>();
  if (hybrid !== null) {
    if (hybrid.folders.length > 0) rows.push({ kind: "label", label: "folders" });
    for (const { folder, collapsed } of hybrid.folders) {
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
    const inProgress = hybrid.inProgressThreads.filter(
      (thread) => !placed.has(threadShellKey(thread)),
    );
    if (inProgress.length > 0) rows.push({ kind: "label", label: "in-progress" });
    for (const thread of inProgress) {
      const key = threadShellKey(thread);
      placed.add(key);
      rows.push({ kind: "thread", key, section: "working" });
    }
  }
  // Outside a thread group, running work is already listed under "In progress".
  const drawsWorkingShelf =
    hybrid === null ||
    items.some((item) => item.kind === "thread" && item.section === "working" && item.group);
  let listsActivity = false;
  const rest: SidebarVisibleRow[] = [];
  for (const item of items) {
    if (item.kind === "group") {
      rest.push({ kind: "group", key: item.key, section: item.section });
      listsActivity ||= item.section === "pinned" || item.section === "active";
      continue;
    }
    if (item.kind === "marker") {
      if (item.marker === "working-header" && !drawsWorkingShelf) continue;
      if (item.marker !== "active-placeholder" || projectFolders === null) {
        rest.push({ kind: "marker", marker: item.marker });
        continue;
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
    if (hybrid !== null && item.section === "working" && !item.group) continue;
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
  const folded = new Set<string>();
  for (const room of roomByLeadKey.values()) {
    for (const key of room.seatKeys) {
      // The open seat of a lead with no row, such as one in a closed group, keeps its own.
      if (key !== room.leadKey && (drawn.has(room.leadKey) || key !== input.routeKey)) {
        folded.add(key);
      }
    }
  }
  const seated = new Set<string>();
  return rows.flatMap((row): readonly SidebarVisibleRow[] => {
    if (row.kind !== "thread") return [row];
    if (folded.has(row.key)) return [];
    const room = roomByLeadKey.get(row.key);
    if (room === undefined) return [row];
    return [
      row,
      { kind: "room", roomId: room.roomId, leadKey: room.leadKey, expanded: room.expanded },
      ...room.seatKeys.flatMap((key): readonly SidebarVisibleRow[] => {
        const section = input.sectionByKey.get(key);
        // A closed room still lists the open seat, so the user can see where they are.
        const shown = room.expanded || key === input.routeKey;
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

/** What the arrow, jump and range shortcuts walk: every drawn thread once, top to bottom. */
export function visibleThreadKeys(rows: readonly SidebarVisibleRow[]): readonly string[] {
  return rows.flatMap((row) => (row.kind === "thread" ? [row.key] : []));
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
