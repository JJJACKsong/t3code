import {
  filterRoomCards,
  roomCardsAreEqual,
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
} from "@t3tools/client-runtime/room-inbox";
import {
  formatCompactRelativeElapsed,
  relativeTimeElapsedMs,
} from "@t3tools/client-runtime/relative-time";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  type ThreadListMessageMatches,
  type ThreadListThreadRow,
  createThreadListTimeLabelResolver,
  searchThreadList,
} from "@t3tools/client-runtime/state/thread-list";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { foldSearchText } from "@t3tools/shared/path";
import { mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { ThreadListCardGroupPosition } from "../threads/thread-list-row-appearance";
import { threadRowPlacesAreEqual, type ThreadRowPlace } from "../threads/threadRowPlace";
import {
  buildHybridFolderRows,
  buildHybridInProgressRows,
  buildMobileHybridProjectFolders,
  hybridThreadListRowsAreEqual,
  hybridThreadRow,
  partitionMobileHybridActiveThreads,
  withoutInProgressRows,
  type HybridThreadListRowItem,
  type MobileHybridProjectFolder,
} from "../threads/mobileHybridFolders";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { type ThreadListRowItem } from "../threads/threadList";

import { sameActivity } from "./homeRoomActivity";
export type HomeView = "conversations" | "workspaces";
export type HomeSection = "rooms" | "standalone" | "room-seats";

export interface HomeSectionHeaderItem {
  readonly type: "home-section";
  readonly key: string;
  readonly section: HomeSection;
  /** Null where the rows below are grouped, so their number would not be the threads'. */
  readonly count: number | null;
}

interface Placed {
  readonly place?: ThreadRowPlace;
}

interface RoomPlaced extends Placed {
  /** Its machine cannot be reached, so the row shows how it was last known. */
  readonly offline?: boolean;
}

export interface HomeRoomCardItem extends RoomPlaced {
  readonly type: "home-room";
  readonly key: string;
  readonly card: RoomCard;
  readonly expanded: boolean;
  readonly timeLabel: string;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
}

export interface HomeRoomSeatItem extends RoomPlaced {
  readonly type: "home-room-seat";
  readonly key: string;
  readonly seat: RoomCardSeat;
  /** Set where the seat is listed away from its room's card. */
  readonly roomTitle: string | null;
  /** The room waits on the user, which tints the outline its seats share. */
  readonly roomNeedsUser: boolean;
  readonly timeLabel: string;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
}

/** Stands over the rooms, which no workspace lists. */
export interface HomeRoomsHeadingItem {
  readonly type: "home-rooms";
  readonly key: "home-rooms";
  /** Null where the list shows one workspace, so it stays open. */
  readonly expanded: boolean | null;
  readonly total: number;
  readonly waiting: number;
  readonly running: number;
  readonly unseen: number;
}

/** Stands over the conversations of every workspace that wait for the user. */
export interface HomeWaitingHeadingItem {
  readonly type: "home-waiting";
  readonly key: "home-waiting";
  readonly first: boolean;
}

export interface HomeWorkspaceHeadingItem {
  readonly type: "home-workspace";
  readonly key: string;
  readonly workspaceKey: string;
  readonly title: string;
  readonly first: boolean;
  /** Null where the workspace is all the list shows, so it stays open. */
  readonly expanded: boolean | null;
  readonly total: number;
  readonly running: number;
  readonly unseen: number;
}

export interface HomeWorkspaceMoreItem {
  readonly type: "home-workspace-more";
  readonly key: string;
  readonly workspaceKey: string;
  /** 0 where every conversation is shown and the row hides some again. */
  readonly hidden: number;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
}

/** Stands for the threads of a machine that never named its rooms to this device. */
export interface HomeUnreadRoomsItem {
  readonly type: "home-unread-rooms";
  readonly key: string;
  readonly machine: string;
}

/** Rows only a home list has. */
export type HomeGroupItem =
  | HomeSectionHeaderItem
  | HomeRoomCardItem
  | HomeRoomSeatItem
  | HomeRoomsHeadingItem
  | HomeWaitingHeadingItem
  | HomeWorkspaceHeadingItem
  | HomeWorkspaceMoreItem
  | HomeUnreadRoomsItem;

export type HomeThreadRowItem = ThreadListThreadRow & Placed;
type HomePendingRowItem = Extract<HybridThreadListRowItem, { type: "list-pending" }> & Placed;

export type HomeListRowItem =
  | Exclude<HybridThreadListRowItem, { type: "list-thread" | "list-pending" }>
  | HomeThreadRowItem
  | HomePendingRowItem
  | HomeGroupItem;

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_ENVIRONMENTS: ReadonlySet<EnvironmentId> = new Set();
const NO_THREADS: ReadonlySet<string> = new Set();
const threadKey = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;

const HOME_GROUP_TYPES: ReadonlySet<string> = new Set<HomeGroupItem["type"]>([
  "home-section",
  "home-room",
  "home-room-seat",
  "home-rooms",
  "home-waiting",
  "home-workspace",
  "home-workspace-more",
  "home-unread-rooms",
]);

export function isHomeGroupItem(item: HomeListRowItem): item is HomeGroupItem {
  return HOME_GROUP_TYPES.has(item.type);
}

const placeOf = (item: HomeListRowItem) => ("place" in item ? item.place : undefined);

export function homeListRowsAreEqual(previous: HomeListRowItem, item: HomeListRowItem): boolean {
  if (!threadRowPlacesAreEqual(placeOf(previous), placeOf(item))) return false;
  if (!isHomeGroupItem(previous) && !isHomeGroupItem(item)) {
    return hybridThreadListRowsAreEqual(previous, item);
  }
  if (previous.key !== item.key) return false;
  if (previous.type === "home-room" && item.type === "home-room") {
    return (
      previous.expanded === item.expanded &&
      previous.offline === item.offline &&
      previous.timeLabel === item.timeLabel &&
      previous.cardGroupPosition === item.cardGroupPosition &&
      roomCardsAreEqual(previous.card, item.card) &&
      sameActivity(previous.card.lead, item.card.lead) &&
      previous.card.members.every((seat, i) => sameActivity(seat, item.card.members[i]!))
    );
  }
  if (previous.type === "home-room-seat" && item.type === "home-room-seat") {
    return (
      previous.roomTitle === item.roomTitle &&
      previous.offline === item.offline &&
      previous.roomNeedsUser === item.roomNeedsUser &&
      previous.timeLabel === item.timeLabel &&
      previous.cardGroupPosition === item.cardGroupPosition &&
      sameActivity(previous.seat, item.seat) &&
      previous.seat.name === item.seat.name &&
      previous.seat.tone === item.seat.tone &&
      previous.seat.thread === item.seat.thread &&
      previous.seat.projectTitle === item.seat.projectTitle
    );
  }
  if (previous.type === "home-rooms" && item.type === "home-rooms") {
    return (
      previous.expanded === item.expanded &&
      previous.total === item.total &&
      previous.waiting === item.waiting &&
      previous.running === item.running &&
      previous.unseen === item.unseen
    );
  }
  if (previous.type === "home-workspace" && item.type === "home-workspace") {
    return (
      previous.title === item.title &&
      previous.first === item.first &&
      previous.expanded === item.expanded &&
      previous.total === item.total &&
      previous.running === item.running &&
      previous.unseen === item.unseen
    );
  }
  if (previous.type === "home-workspace-more" && item.type === "home-workspace-more") {
    return previous.hidden === item.hidden && previous.cardGroupPosition === item.cardGroupPosition;
  }
  if (previous.type === "home-waiting") {
    return item.type === "home-waiting" && previous.first === item.first;
  }
  if (previous.type === "home-unread-rooms") {
    return item.type === "home-unread-rooms" && previous.machine === item.machine;
  }
  return (
    previous.type === "home-section" &&
    item.type === "home-section" &&
    previous.count === item.count
  );
}

/**
 * Splits rooms' threads from the rest: a lead shows as its room's card, a member inside it. A
 * machine that has not named its rooms yet has its threads held back, or members would show as
 * threads of their own until it does.
 */
export function partitionRoomThreads(
  cards: ReadonlyArray<RoomCard>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  unreadEnvironmentIds: ReadonlySet<EnvironmentId> = NO_ENVIRONMENTS,
  /** Threads that went into the archive with their room. */
  archivedRoomKeys: ReadonlySet<string> = NO_THREADS,
): {
  readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly heldEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly roomTitleByThreadKey: ReadonlyMap<string, string>;
} {
  const roomTitleByThreadKey = new Map(
    cards.flatMap((card) => roomCardSeats(card).map((seat) => [seat.key, card.title] as const)),
  );
  const outsideRooms =
    roomTitleByThreadKey.size === 0 && archivedRoomKeys.size === 0
      ? threads
      : threads.filter((thread) => {
          const key = threadKey(thread);
          return !roomTitleByThreadKey.has(key) && !archivedRoomKeys.has(key);
        });
  if (unreadEnvironmentIds.size === 0) {
    return { standaloneThreads: outsideRooms, heldEnvironmentIds: [], roomTitleByThreadKey };
  }
  const held = outsideRooms.filter((thread) => unreadEnvironmentIds.has(thread.environmentId));
  return {
    standaloneThreads: outsideRooms.filter(
      (thread) => !unreadEnvironmentIds.has(thread.environmentId),
    ),
    heldEnvironmentIds: [
      ...new Set(
        held.flatMap((thread) => (thread.archivedAt === null ? [thread.environmentId] : [])),
      ),
    ],
    roomTitleByThreadKey,
  };
}

/** Room seats matching a search, which the list's own search never sees. */
export function searchRoomSeats(input: {
  readonly cards: ReadonlyArray<RoomCard>;
  readonly searchQuery: string;
  readonly messageMatches: ThreadListMessageMatches;
  readonly projectTitleByKey: ReadonlyMap<string, string>;
  readonly now: string;
}): { readonly hitKeys: ReadonlySet<string>; readonly messageOnlyKeys: ReadonlySet<string> } {
  if (input.searchQuery.trim().length === 0) {
    return { hitKeys: NO_KEYS, messageOnlyKeys: NO_KEYS };
  }
  const threads = input.cards.flatMap((card) =>
    roomCardSeats(card).flatMap((seat) =>
      seat.thread === null || seat.thread.archivedAt !== null ? [] : [seat.thread],
    ),
  );
  const { results, contentMatches } = searchThreadList(
    threads,
    input.searchQuery,
    input.messageMatches,
    Date.parse(input.now),
    {
      projectTitleOf: (thread) =>
        input.projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
    },
  );
  return {
    hitKeys: new Set(results.map(threadKey)),
    messageOnlyKeys: new Set(
      contentMatches.map((thread) =>
        threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ),
    ),
  };
}

export interface HomeScope {
  readonly environmentId: EnvironmentId | null;
  readonly projectKeys: ReadonlySet<string> | null;
}

export function roomTimeLabel(card: RoomCard, resolve: MessageResolver): string {
  const elapsedMs = Number.isFinite(card.latestActivityMs)
    ? relativeTimeElapsedMs(card.latestActivityMs)
    : null;
  return elapsedMs === null ? "" : formatCompactRelativeElapsed(elapsedMs, resolve);
}

function threadInScope(thread: EnvironmentThreadShell, scope: HomeScope): boolean {
  return (
    (scope.environmentId === null || thread.environmentId === scope.environmentId) &&
    (scope.projectKeys === null ||
      scope.projectKeys.has(`${thread.environmentId}:${thread.projectId}`))
  );
}

function threadNeedsUser(thread: EnvironmentThreadShell): boolean {
  const status = resolveThreadListStatus(thread);
  return status === "approval" || status === "input" || status === "action" || status === "request";
}

/** Rooms and standalone threads in scope that wait on the user; a room counts once. */
export function countHomeAttention(
  input: HomeScope & {
    readonly cards: ReadonlyArray<RoomCard>;
    readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
  },
): number {
  const rooms = filterRoomCards(input.cards, {
    environmentId: input.environmentId,
    projectKeys: input.projectKeys,
    searchQuery: "",
    searchHitKeys: NO_KEYS,
  }).filter((card) => card.status === "attention");
  const threads = input.standaloneThreads.filter(
    (thread) =>
      thread.archivedAt === null &&
      thread.settledOverride !== "settled" &&
      isListedThreadLineage(thread.lineage) &&
      threadInScope(thread, input) &&
      threadNeedsUser(thread),
  );
  return rooms.length + threads.length;
}

export interface HomeListContext extends HomeScope {
  readonly searchQuery: string;
  /** Room seats the search matched (see `searchRoomSeats`). */
  readonly seatHitKeys: ReadonlySet<string>;
  readonly now: string;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}

/** The room seats in scope a list shows apart from their cards: the members, unless told others. */
export function listedRoomSeats(
  cards: ReadonlyArray<RoomCard>,
  input: HomeScope & Pick<HomeListContext, "searchQuery" | "seatHitKeys">,
  seatsOf: (card: RoomCard) => ReadonlyArray<RoomCardSeat> = (card) => card.members,
): ReadonlyArray<{ readonly card: RoomCard; readonly seat: RoomCardSeat }> {
  const searching = input.searchQuery.trim().length > 0;
  return cards.flatMap((card) =>
    seatsOf(card)
      .filter(
        (seat) =>
          seat.thread?.archivedAt == null &&
          (seat.thread === null
            ? input.environmentId === null || seat.environmentId === input.environmentId
            : threadInScope(seat.thread, input)) &&
          (!searching || input.seatHitKeys.has(seat.key)),
      )
      .map((seat) => ({ card, seat })),
  );
}

/** Frames every thread as a card, as in-progress rows are, so the list never mixes two styles. */
function withCardFrames(items: ReadonlyArray<ThreadListRowItem>): ReadonlyArray<ThreadListRowItem> {
  return items.map((item) =>
    item.type === "list-thread" || item.type === "list-pending"
      ? { ...item, cardGroupPosition: "solo" }
      : item,
  );
}

/**
 * The Conversations view: rooms first, then threads outside any room, with in-progress ones on top.
 * Room seats stay inside their card unless `showRoomSeats` lists them all.
 */
export function buildHomeConversationItems(
  input: HomeListContext & {
    readonly cards: ReadonlyArray<RoomCard>;
    readonly expandedRoomKeys: ReadonlySet<string>;
    readonly showRoomSeats: boolean;
    /** The thread list's own rows, built from the standalone threads. */
    readonly baseItems: ReadonlyArray<ThreadListRowItem>;
    readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
    /** The base rows are grouped by project, so in-progress threads stay in their folders. */
    readonly projectFoldersEnabled: boolean;
    readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
    readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<HomeListRowItem> {
  const searching = input.searchQuery.trim().length > 0;
  const context = {
    now: input.now,
    queuedThreadKeys: input.queuedThreadKeys,
    timeLabel: createThreadListTimeLabelResolver(resolve),
  };
  const cards = filterRoomCards(input.cards, {
    environmentId: input.environmentId,
    projectKeys: input.projectKeys,
    searchQuery: input.searchQuery,
    searchHitKeys: input.seatHitKeys,
  });

  const seatTimeLabel = (seat: RoomCardSeat) =>
    seat.thread === null
      ? ""
      : context.timeLabel(
          {
            thread: seat.thread,
            variant: "card",
            snoozed: false,
            pinned: false,
            wokeAt: null,
            isLast: false,
          },
          false,
        );
  const roomItems = cards.flatMap((card): HomeListRowItem[] => {
    const expanded = input.expandedRoomKeys.has(card.key);
    // The lead is listed too: the card's summary counts it, and it can be the seat that waits.
    const allSeats = roomCardSeats(card);
    // A search that hit a seat shows that seat, or its room would match for no visible reason.
    const seats = expanded
      ? allSeats
      : searching && !input.showRoomSeats
        ? allSeats.filter((seat) => input.seatHitKeys.has(seat.key))
        : [];
    return [
      {
        type: "home-room",
        key: `home-room:${card.key}`,
        card,
        expanded,
        timeLabel: roomTimeLabel(card, resolve),
        cardGroupPosition: seats.length > 0 ? "first" : "solo",
      },
      ...seats.map((seat, index): HomeRoomSeatItem => ({
        type: "home-room-seat",
        key: `home-room-seat:${card.key}:${seat.key}`,
        seat,
        roomTitle: null,
        roomNeedsUser: card.status === "attention",
        timeLabel: seatTimeLabel(seat),
        cardGroupPosition: index === seats.length - 1 ? "last" : "middle",
      })),
    ];
  });

  const { inProgressThreads, inProgressThreadKeys } =
    searching || input.projectFoldersEnabled
      ? { inProgressThreads: [], inProgressThreadKeys: NO_KEYS }
      : partitionMobileHybridActiveThreads({
          threads: input.standaloneThreads.filter((thread) => threadInScope(thread, input)),
          environmentId: input.environmentId,
          now: input.now,
          settlementEnvironmentIds: input.settlementEnvironmentIds,
          snoozeEnvironmentIds: input.snoozeEnvironmentIds,
          queuedThreadKeys: input.queuedThreadKeys,
        });
  const standaloneItems: ReadonlyArray<ThreadListRowItem> = input.projectFoldersEnabled
    ? input.baseItems
    : inProgressThreads.length === 0
      ? withCardFrames(input.baseItems)
      : [
          ...buildHybridInProgressRows(inProgressThreads, context),
          ...withoutInProgressRows(input.baseItems, inProgressThreadKeys),
        ];
  const firstShelf = standaloneItems.findIndex(
    (item) => item.type === "list-snoozed-shelf" || item.type === "list-settled-shelf",
  );
  const shelfIndex = firstShelf < 0 ? standaloneItems.length : firstShelf;

  const seats = input.showRoomSeats ? listedRoomSeats(cards, input) : [];
  const seatItems = seats.map(({ card, seat }, index): HomeListRowItem => {
    const key = `home-seat-thread:${card.key}:${seat.key}`;
    return seat.thread === null
      ? {
          type: "home-room-seat",
          key,
          seat,
          roomTitle: card.title,
          roomNeedsUser: false,
          timeLabel: "",
          cardGroupPosition: "solo",
        }
      : hybridThreadRow(context, {
          key,
          thread: seat.thread,
          isLast: index === seats.length - 1,
          cardGroupPosition: "solo",
          roomTitle: card.title,
        });
  });

  const section = (
    kind: HomeSection,
    count: number | null,
    items: ReadonlyArray<HomeListRowItem>,
  ): ReadonlyArray<HomeListRowItem> =>
    items.length === 0
      ? []
      : [{ type: "home-section", key: `home-section:${kind}`, section: kind, count }, ...items];
  const activeItems = standaloneItems.slice(0, shelfIndex);
  const activeItemsAreThreads = activeItems.every(
    (item) => item.type === "list-thread" || item.type === "list-pending",
  );
  return [
    ...section("rooms", cards.length, roomItems),
    // "Outside any room" says nothing while no room is listed.
    ...(cards.length === 0
      ? activeItems
      : section("standalone", activeItemsAreThreads ? activeItems.length : null, activeItems)),
    ...section("room-seats", seatItems.length, seatItems),
    ...standaloneItems.slice(shelfIndex),
  ];
}

/** Every workspace in scope, with rooms' seats counted apart from its own threads. */
export function buildHomeWorkspaceFolders(
  input: Omit<
    Parameters<typeof buildMobileHybridProjectFolders>[0],
    "threads" | "roomThreadKeys" | "includeIdleProjects"
  > & {
    readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
    readonly cards: ReadonlyArray<RoomCard>;
  },
): ReadonlyArray<MobileHybridProjectFolder> {
  const seats = input.cards.flatMap(roomCardSeats);
  return buildMobileHybridProjectFolders({
    ...input,
    threads: [
      ...input.standaloneThreads,
      ...seats.flatMap((seat) => (seat.thread === null ? [] : [seat.thread])),
    ],
    roomThreadKeys: new Set(seats.map((seat) => seat.key)),
    includeIdleProjects: true,
  });
}

/** Workspaces whose title matches keep every thread; the rest open on the threads that match. */
function searchWorkspaceFolders(
  folders: ReadonlyArray<MobileHybridProjectFolder>,
  searchQuery: string,
  hitKeys: ReadonlySet<string>,
): ReadonlyArray<MobileHybridProjectFolder> {
  const query = foldSearchText(searchQuery.trim());
  if (query.length === 0) return folders;
  return folders.flatMap((folder) => {
    if (foldSearchText(folder.project.title).includes(query)) return [folder];
    const activeThreads = folder.activeThreads.filter((thread) => hitKeys.has(threadKey(thread)));
    return activeThreads.length === 0 ? [] : [{ ...folder, activeThreads, expanded: true }];
  });
}

export function buildHomeWorkspaceItems(
  input: Pick<HomeListContext, "searchQuery" | "seatHitKeys" | "now" | "queuedThreadKeys"> & {
    readonly folders: ReadonlyArray<MobileHybridProjectFolder>;
    readonly baseItems: ReadonlyArray<ThreadListRowItem>;
    readonly roomTitleByThreadKey: ReadonlyMap<string, string>;
    readonly disabled: boolean;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<HomeListRowItem> {
  // While searching, the list's own rows are exactly the standalone threads that match.
  const hitKeys = new Set([
    ...input.seatHitKeys,
    ...input.baseItems.flatMap((item) =>
      item.type === "list-thread" ? [threadKey(item.item.thread)] : [],
    ),
  ]);
  return buildHybridFolderRows(searchWorkspaceFolders(input.folders, input.searchQuery, hitKeys), {
    now: input.now,
    queuedThreadKeys: input.queuedThreadKeys,
    timeLabel: createThreadListTimeLabelResolver(resolve),
    disabled: input.disabled,
    roomTitleByThreadKey: input.roomTitleByThreadKey,
  });
}
