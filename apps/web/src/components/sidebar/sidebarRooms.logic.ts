import {
  homeRequest,
  type HomeEnvironment,
  type HomeOverview,
  type HomeRequestKind,
} from "@t3tools/client-runtime/home-overview";
import {
  filterRoomCards,
  projectRoomCards,
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListSection } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectRoomSummary, RoomId, RoomSeatId } from "@t3tools/contracts/room";

import type { SidebarSection } from "../Sidebar.logic";

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_TITLES: ReadonlyMap<string, string> = new Map();

/** The rooms behind the sidebar's lists, before anything is known about who waits. */
export interface SidebarRoomScope {
  /** Rooms in the project scope, on every machine. */
  readonly projectCards: readonly RoomCard[];
  /** The ones with a member on the chosen machine. */
  readonly cards: readonly RoomCard[];
  /** The members' threads, which only the rooms list. */
  readonly threadByKey: ReadonlyMap<string, EnvironmentThreadShell>;
}

/** Archived rooms and rooms this client cannot read have no card, so their threads stay listed. */
export function scopeSidebarRooms(input: {
  readonly roomsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly environmentId: EnvironmentId | null;
}): SidebarRoomScope {
  const inScope = (
    cards: readonly RoomCard[],
    scope: Pick<Parameters<typeof filterRoomCards>[1], "environmentId" | "projectKeys">,
  ) => filterRoomCards(cards, { ...scope, searchQuery: "", searchHitKeys: NO_KEYS });
  const projectCards = inScope(
    projectRoomCards({
      roomsByEnvironment: input.roomsByEnvironment,
      threads: input.threads,
      projectTitleByKey: NO_TITLES,
    }),
    { environmentId: null, projectKeys: input.scopedProjectKeys },
  );
  const cards = inScope(projectCards, { environmentId: input.environmentId, projectKeys: null });
  return {
    projectCards,
    cards,
    threadByKey: new Map(
      cards.flatMap(roomCardSeats).flatMap(({ key, thread }) => (thread ? [[key, thread]] : [])),
    ),
  };
}

export type SidebarRoomSeatState =
  | { readonly kind: "waiting"; readonly request: HomeRequestKind | null }
  | {
      readonly kind: "running";
      readonly startedMs: number | null;
      readonly waitingOnChildren?: boolean;
      readonly activeSubagentCount?: number;
    }
  | { readonly kind: "failed" | "finished" | "idle" };

/** A member, the lead included. */
export interface SidebarRoomSeat {
  /** `${environmentId}:${threadId}` */
  readonly key: string;
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly threadId: ScopedThreadRef["threadId"];
  readonly seatId: RoomSeatId | null;
  readonly name: string;
  readonly state: SidebarRoomSeatState;
  readonly waitingOnChildren: boolean;
  readonly activeSubagentCount: number;
  /** How full the member's context is, once that needs a look. */
  readonly contextPercent: number | null;
}

export interface SidebarRoom {
  /** `${environmentId}:${roomId}` */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
  readonly title: string;
  /** `away` is a room whose lead the user settled or snoozed, while nothing in it waits or runs. */
  readonly standing: "waiting" | "running" | "pinned" | "idle" | "away";
  readonly paused: boolean;
  readonly unreadCount: number;
  readonly activityMs: number | null;
  readonly activeSubagentCount: number;
  readonly waitingOnChildrenCount: number;
  readonly lead: SidebarRoomSeat;
  /** In the room's own order, so faces and rows stay put while states change. */
  readonly members: readonly SidebarRoomSeat[];
}

export const sidebarRoomSeats = (room: SidebarRoom) => [room.lead, ...room.members];

/** Rooms list their members under ids of their own: one thread can sit in two rooms. */
export const sidebarRoomRowId = (roomKey: string) => `room:${roomKey}`;
export const sidebarSeatRowId = (roomKey: string, threadKey: string) =>
  `seat:${roomKey}:${threadKey}`;
export const isSidebarRoomRowId = (rowId: string) => /^(room|seat):/.test(rowId);

/**
 * What renaming a row changes. Null for a member the server gave no id for and for a room's row
 * that is gone: neither may fall back to the title of the thread behind it.
 */
export function rowRenameTarget(rooms: readonly SidebarRoom[], rowId: string) {
  if (!isSidebarRoomRowId(rowId)) return "thread";
  for (const room of rooms) {
    if (sidebarRoomRowId(room.key) === rowId) return { room, seatId: null, name: room.title };
    for (const { key, name, seatId } of sidebarRoomSeats(room)) {
      if (seatId !== null && sidebarSeatRowId(room.key, key) === rowId)
        return { room, seatId, name };
    }
  }
  return null;
}

const STANDING_ORDER: Readonly<Record<SidebarRoom["standing"], number>> = {
  waiting: 0,
  running: 1,
  pinned: 2,
  idle: 3,
  away: 4,
};

/** The section a member's thread would list in, which decides what its row and menu offer. */
export function roomThreadSection(thread: EnvironmentThreadShell, now: string): SidebarSection {
  return resolveThreadListSection({
    snoozed: effectiveSnoozed(thread, { now }),
    settled: thread.settledOverride === "settled",
    pinned: thread.pinnedAt != null,
  });
}

/**
 * The rooms to list, those that wait on the user first. A room the origin filter hides still
 * shows while somebody in it waits or the user has it open.
 */
export function projectSidebarRooms(input: {
  readonly cards: readonly RoomCard[];
  readonly roomsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly overview: Pick<HomeOverview, "waiting" | "running" | "finished">;
  readonly withinFilter: ReadonlySet<string>;
  readonly environments: readonly HomeEnvironment[];
  readonly routeKey: string | null;
  readonly now: string;
}): readonly SidebarRoom[] {
  const { now, overview, routeKey, withinFilter } = input;
  const linkById = new Map(input.environments.map((item) => [item.environmentId, item.link]));
  const waiting = new Map(overview.waiting.map((entry) => [entry.key, entry]));
  const running = new Map(overview.running.map((entry) => [entry.key, entry]));
  const finished = new Map(overview.finished.map((entry) => [entry.key, entry]));

  const stateOf = (
    { environmentId, key, thread, tone }: RoomCardSeat,
    waitingOnChildren: boolean,
    activeSubagentCount: number,
  ): SidebarRoomSeatState => {
    const request = waiting.get(key);
    if (request) return { kind: "waiting", request: request.request };
    if (tone === "attention" && (!thread || !effectiveSnoozed(thread, { now }))) {
      return { kind: "waiting", request: thread ? homeRequest(thread) : null };
    }
    const run = running.get(key);
    const hasChildren = waitingOnChildren || activeSubagentCount > 0;
    if (run) {
      return {
        kind: "running",
        startedMs: run.startedMs,
        waitingOnChildren,
        activeSubagentCount,
      };
    }
    if (
      (hasChildren || (!thread && tone === "working")) &&
      linkById.get(environmentId) !== "offline"
    ) {
      return {
        kind: "running",
        startedMs: null,
        waitingOnChildren,
        activeSubagentCount,
      };
    }
    if (tone === "failed") return { kind: "failed" };
    const result = finished.get(key);
    return { kind: result ? (result.outcome === "failed" ? "failed" : "finished") : "idle" };
  };

  const rooms = input.cards.flatMap((card): SidebarRoom[] => {
    const summary = input.roomsByEnvironment
      .get(card.environmentId)
      ?.find(({ room }) => room.id === card.roomId);
    if (!summary) return [];
    const seatKeys = (
      summary.seatThreadRefs ??
      summary.seatThreadIds.map((threadId) => ({ environmentId: card.environmentId, threadId }))
    ).map((ref) => `${ref.environmentId}:${ref.threadId}`);
    const toSeat = (seat: RoomCardSeat): SidebarRoomSeat => {
      const detail = summary.seatSummaries?.[seatKeys.indexOf(seat.key)];
      const waitingOnChildren = detail?.waitingOnChildren === true;
      const activeSubagentCount = detail?.activeSubagentCount ?? 0;
      return {
        key: seat.key,
        environmentId: seat.environmentId,
        threadId: seat.threadId,
        seatId: detail?.seatId ?? null,
        name: seat.name,
        state: stateOf(seat, waitingOnChildren, activeSubagentCount),
        waitingOnChildren,
        activeSubagentCount,
        contextPercent:
          detail?.contextRatio != null &&
          !detail.contextUsageUnknown &&
          (detail.contextLevel === "warn" || detail.contextLevel === "urgent")
            ? Math.round(detail.contextRatio * 100)
            : null,
      };
    };
    const lead = toSeat(card.lead);
    const members = card.members
      .toSorted((a, b) => seatKeys.indexOf(a.key) - seatKeys.indexOf(b.key))
      .map(toSeat);
    const seats = [lead, ...members];
    const states = new Set(seats.map((seat) => seat.state.kind));
    const totalSubagents =
      summary.activeSubagentCount ?? seats.reduce((sum, seat) => sum + seat.activeSubagentCount, 0);
    const totalWaitingOnChildren =
      summary.waitingOnChildrenCount ?? seats.filter((seat) => seat.waitingOnChildren).length;
    const held = roomCardSeats(card).filter((seat) => seat.thread !== null);
    if (
      held.length > 0 &&
      !states.has("waiting") &&
      !held.some((seat) => withinFilter.has(seat.key)) &&
      !seats.some((seat) => seat.key === routeKey)
    ) {
      return [];
    }
    const leadThread = card.lead.thread;
    // A connected machine leaves out only threads settled long ago.
    const leadSection = leadThread
      ? roomThreadSection(leadThread, now)
      : linkById.get(card.environmentId) === "live"
        ? "settled"
        : "active";
    return [
      {
        key: card.key,
        environmentId: card.environmentId,
        roomId: card.roomId,
        title: card.title,
        standing: states.has("waiting")
          ? "waiting"
          : states.has("running") || totalSubagents > 0 || totalWaitingOnChildren > 0
            ? "running"
            : leadSection === "settled" || leadSection === "snoozed"
              ? "away"
              : leadSection === "pinned"
                ? "pinned"
                : "idle",
        paused: summary.room.pausedAt != null,
        unreadCount: summary.ownerUnreadCount,
        activityMs: Number.isFinite(card.latestActivityMs) ? card.latestActivityMs : null,
        activeSubagentCount: totalSubagents,
        waitingOnChildrenCount: totalWaitingOnChildren,
        lead,
        members,
      },
    ];
  });
  return rooms.toSorted(
    (a, b) =>
      STANDING_ORDER[a.standing] - STANDING_ORDER[b.standing] ||
      (b.activityMs ?? 0) - (a.activityMs ?? 0) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

/** Rooms and lists that did not change keep their identity, so a streamed update draws nothing. */
export function holdSidebarRooms(
  previous: readonly SidebarRoom[],
  next: readonly SidebarRoom[],
): readonly SidebarRoom[] {
  const previousByKey = new Map(previous.map((room) => [room.key, room]));
  const steady = next.map((room) => {
    const shown = previousByKey.get(room.key);
    return shown && JSON.stringify(shown) === JSON.stringify(room) ? shown : room;
  });
  return steady.length === previous.length &&
    steady.every((room, index) => room === previous[index])
    ? previous
    : steady;
}
