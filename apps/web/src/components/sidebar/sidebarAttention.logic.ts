import {
  projectHomeOverview,
  type HomeEnvironment,
  type HomeRequestKind,
} from "@t3tools/client-runtime/home-overview";
import { projectRoomCards } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";

import { resolveThreadLastVisitedAt, threadShellKey, type SidebarSection } from "../Sidebar.logic";

export type SidebarAttentionGroup = "waiting" | "running" | "finished";

export interface SidebarAttentionRow {
  readonly group: SidebarAttentionGroup;
  readonly key: string;
  readonly request: HomeRequestKind | null;
  /** When it started asking, running, or finished. */
  readonly atMs: number | null;
  readonly failed: boolean;
  /** The room and seat a member's row is named after. */
  readonly roomTitle: string | null;
  /** The room chat to open for a seat whose thread this client does not hold. */
  readonly roomChat: ScopedThreadRef | null;
}

export interface SidebarAttention {
  /** Waiting, then running, then finished. */
  readonly rows: readonly SidebarAttentionRow[];
  readonly unreachableEnvironmentIds: readonly EnvironmentId[];
  /** Machines with something waiting, whatever the machine filter. */
  readonly waitingEnvironmentIds: ReadonlySet<EnvironmentId>;
}

/** The shared overview, as the rows above the sidebar's lists. */
export function projectSidebarAttention(input: {
  /** Threads the project and origin filters leave, on every machine. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly allThreads: readonly EnvironmentThreadShell[];
  readonly roomsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly environments: readonly HomeEnvironment[];
  readonly environmentId: EnvironmentId | null;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  /** Visits this client keeps for servers that do not record them. */
  readonly localVisitedAtByKey: Readonly<Record<string, string>>;
  readonly now: string;
}): SidebarAttention {
  const { scopedProjectKeys } = input;
  const rooms = projectRoomCards({
    roomsByEnvironment: input.roomsByEnvironment,
    threads: input.allThreads,
    projectTitleByKey: new Map(),
  }).filter(
    (card) =>
      scopedProjectKeys === null || [...card.projectKeys].some((key) => scopedProjectKeys.has(key)),
  );
  const overview = projectHomeOverview({
    threads: input.threads.map((thread) => {
      const local = input.localVisitedAtByKey[threadShellKey(thread)];
      if (local === undefined) return thread;
      const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, local);
      return lastVisitedAt === thread.lastVisitedAt
        ? thread
        : { ...thread, lastVisitedAt: lastVisitedAt ?? null };
    }),
    rooms,
    environments: input.environments,
    environmentId: input.environmentId,
    now: input.now,
  });
  const roomByKey = new Map(rooms.map((card) => [card.key, card]));
  const rowOf = (
    entry: (typeof overview)["waiting" | "running" | "finished"][number],
  ): Pick<SidebarAttentionRow, "key" | "roomTitle" | "roomChat"> => {
    const card = entry.room
      ? roomByKey.get(`${entry.room.environmentId}:${entry.room.roomId}`)
      : undefined;
    return {
      key: entry.key,
      roomTitle: !entry.room
        ? null
        : card?.lead.key === entry.key || !entry.room.seatName
          ? entry.room.title
          : `${entry.room.title} · ${entry.room.seatName}`,
      roomChat:
        entry.thread === null && card
          ? { environmentId: card.lead.environmentId, threadId: card.lead.threadId }
          : null,
    };
  };
  return {
    rows: [
      ...overview.waiting.map((entry) => ({
        ...rowOf(entry),
        group: "waiting" as const,
        request: entry.request,
        atMs: entry.sinceMs,
        failed: false,
      })),
      ...overview.running.map((entry) => ({
        ...rowOf(entry),
        group: "running" as const,
        request: null,
        atMs: entry.startedMs,
        failed: false,
      })),
      ...overview.finished.map((entry) => ({
        ...rowOf(entry),
        group: "finished" as const,
        request: null,
        atMs: entry.finishedMs,
        failed: entry.outcome === "failed",
      })),
    ],
    unreachableEnvironmentIds: overview.unreachableEnvironmentIds,
    waitingEnvironmentIds: overview.attentionEnvironmentIds,
  };
}

const GROUP_ORDER: Readonly<Record<SidebarAttentionGroup, number>> = {
  waiting: 0,
  running: 1,
  finished: 2,
};

/**
 * Keeps a row that would leave under the user's hands: the result they are reading, which opening
 * it marks as seen, and a run in the pause before its next one starts. Rows and lists that did not
 * change keep their identity, so a streamed update draws nothing.
 */
export function holdSidebarAttention(
  previous: readonly SidebarAttentionRow[],
  next: readonly SidebarAttentionRow[],
  input: {
    readonly routeKey: string | null;
    readonly sectionByKey: ReadonlyMap<string, SidebarSection>;
    /** Threads the Working shelf still holds although their run has ended. */
    readonly pausedKeys: ReadonlySet<string>;
  },
): readonly SidebarAttentionRow[] {
  const listed = new Set(next.map((row) => row.key));
  const held = previous.filter((row) => {
    if (listed.has(row.key)) return false;
    if (row.group === "running") return input.pausedKeys.has(row.key);
    const section = input.sectionByKey.get(row.key);
    return (
      row.group === "finished" &&
      row.key === input.routeKey &&
      (section === "active" || section === "pinned")
    );
  });
  const rows =
    held.length === 0
      ? next
      : [...next, ...held].toSorted(
          (a, b) =>
            GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
            (a.group === "waiting" ? 0 : (b.atMs ?? 0) - (a.atMs ?? 0)) ||
            (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
        );
  const previousByKey = new Map(previous.map((row) => [row.key, row]));
  const steady = rows.map((row) => {
    const shown = previousByKey.get(row.key);
    return shown && JSON.stringify(shown) === JSON.stringify(row) ? shown : row;
  });
  return steady.length === previous.length && steady.every((row, index) => row === previous[index])
    ? previous
    : steady;
}
