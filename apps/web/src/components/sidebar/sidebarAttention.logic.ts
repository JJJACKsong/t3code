import {
  homeRequest,
  projectHomeOverview,
  type HomeEnvironment,
  type HomeRequestKind,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import { projectRoomCards, roomCardSeats } from "@t3tools/client-runtime/room-inbox";
import {
  filterThreadOrigin,
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { asLaunchingThread, isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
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
  /** The origin filter hides this thread from every other list. */
  readonly pastOriginFilter: boolean;
}

/** An open folder can list the thread again under its own key, so this row has an id of its own. */
export function sidebarAttentionRowId(threadKey: string) {
  return `attention:${threadKey}`;
}

export interface SidebarAttention {
  /** Waiting, then running, then finished. */
  readonly rows: readonly SidebarAttentionRow[];
  readonly unreachableEnvironmentIds: readonly EnvironmentId[];
  /** Machines with something waiting, whatever the machine filter. */
  readonly waitingEnvironmentIds: ReadonlySet<EnvironmentId>;
  /** Threads of the rows past the origin filter, which the sidebar's own lists do not hold. */
  readonly pastFilterThreadByKey: ReadonlyMap<string, EnvironmentThreadShell>;
}

const isoToMs = (iso: string | null) => (iso === null ? null : Date.parse(iso));

/**
 * The shared overview, as the rows above the sidebar's lists. What waits on the user is listed
 * whoever started it; the origin filter covers the rest.
 */
export function projectSidebarAttention(input: {
  readonly allThreads: readonly EnvironmentThreadShell[];
  readonly launchingThreadKeys: readonly string[];
  readonly origin: Parameters<typeof filterThreadOrigin>[1];
  readonly delegatedUnderParent: ReadonlySet<string>;
  /** The open thread, once listed past the origin filter: it keeps a row until the user leaves. */
  readonly openPastFilterKey: string | null;
  readonly roomsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly environments: readonly HomeEnvironment[];
  readonly environmentId: EnvironmentId | null;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  /** Visits this client keeps for servers that do not record them. */
  readonly localVisitedAtByKey: Readonly<Record<string, string>>;
  readonly now: string;
}): SidebarAttention {
  const { scopedProjectKeys, openPastFilterKey } = input;
  const withinFilter = new Set(
    filterThreadOrigin(input.allThreads, input.origin).map(threadShellKey),
  );
  const threads = filterVisibleThreadListThreads(
    input.allThreads.filter((thread) => {
      const key = threadShellKey(thread);
      return withinFilter.has(key) || key === openPastFilterKey || homeRequest(thread) !== null;
    }),
    { scopedProjectKeys, delegatedUnderParent: input.delegatedUnderParent },
  ).map((thread) =>
    input.launchingThreadKeys.includes(threadShellKey(thread)) ? asLaunchingThread(thread) : thread,
  );
  const rooms = projectRoomCards({
    roomsByEnvironment: input.roomsByEnvironment,
    threads: input.allThreads,
    projectTitleByKey: new Map(),
  }).filter(
    (card) =>
      scopedProjectKeys === null || [...card.projectKeys].some((key) => scopedProjectKeys.has(key)),
  );
  const overview = projectHomeOverview({
    threads: threads.map((thread) => {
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
    entry: Pick<HomeWaitingEntry, "key" | "thread" | "room">,
  ): Pick<SidebarAttentionRow, "key" | "roomTitle" | "roomChat" | "pastOriginFilter"> => {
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
      pastOriginFilter: entry.thread !== null && !withinFilter.has(entry.key),
    };
  };
  const rows: SidebarAttentionRow[] = [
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
  ];
  const open = threads.find((thread) => threadShellKey(thread) === openPastFilterKey);
  if (
    open !== undefined &&
    openPastFilterKey !== null &&
    !withinFilter.has(openPastFilterKey) &&
    (input.environmentId === null || open.environmentId === input.environmentId) &&
    !rows.some((row) => row.key === openPastFilterKey) &&
    open.settledOverride !== "settled" &&
    !effectiveSnoozed(open, { now: input.now })
  ) {
    // Read already, so the overview is done with it, but no list below would show it either.
    const working = isThreadWorking(open);
    const room = rooms.flatMap((card) => {
      const seat = roomCardSeats(card).find((member) => member.key === openPastFilterKey);
      return seat ? [{ ...card, seatName: seat.name }] : [];
    })[0];
    rows.push({
      ...rowOf({ key: openPastFilterKey, thread: open, room: room ?? null }),
      group: working ? "running" : "finished",
      request: null,
      atMs: isoToMs(
        working ? resolveThreadWorkingStartedAt(open) : resolveThreadActivityTimestamp(open),
      ),
      failed: !working && open.latestRun?.status === "failed",
    });
    rows.sort(byGroupThenRecency);
  }
  const pastFilterKeys = new Set(rows.flatMap((row) => (row.pastOriginFilter ? [row.key] : [])));
  return {
    rows,
    pastFilterThreadByKey: new Map(
      threads.flatMap((thread) => {
        const key = threadShellKey(thread);
        return pastFilterKeys.has(key) ? [[key, thread] as const] : [];
      }),
    ),
    unreachableEnvironmentIds: overview.unreachableEnvironmentIds,
    waitingEnvironmentIds: overview.attentionEnvironmentIds,
  };
}

const GROUP_ORDER: Readonly<Record<SidebarAttentionGroup, number>> = {
  waiting: 0,
  running: 1,
  finished: 2,
};

/** Rows that wait keep the overview's order. */
const byGroupThenRecency = (a: SidebarAttentionRow, b: SidebarAttentionRow) =>
  GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
  (a.group === "waiting"
    ? 0
    : (b.atMs ?? 0) - (a.atMs ?? 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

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
  const rows = held.length === 0 ? next : [...next, ...held].toSorted(byGroupThenRecency);
  const previousByKey = new Map(previous.map((row) => [row.key, row]));
  const steady = rows.map((row) => {
    const shown = previousByKey.get(row.key);
    return shown && JSON.stringify(shown) === JSON.stringify(row) ? shown : row;
  });
  return steady.length === previous.length && steady.every((row, index) => row === previous[index])
    ? previous
    : steady;
}
