import {
  filterRoomCards,
  roomCardsAreEqual,
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  createThreadListTimeLabelResolver,
  searchThreadList,
} from "@t3tools/client-runtime/state/thread-list";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { isListedThreadLineage, type EnvironmentId } from "@t3tools/contracts";
import { foldSearchText } from "@t3tools/shared/path";
import { mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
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
import { resolveThreadListStatus, type ThreadListRowItem } from "../threads/threadList";

export type HomeView = "conversations" | "workspaces";
export type HomeSection = "rooms" | "standalone" | "room-seats";

export interface HomeSectionHeaderItem {
  readonly type: "home-section";
  readonly key: string;
  readonly section: HomeSection;
}

export interface HomeRoomCardItem {
  readonly type: "home-room";
  readonly key: string;
  readonly card: RoomCard;
  readonly expanded: boolean;
}

export interface HomeRoomSeatItem {
  readonly type: "home-room-seat";
  readonly key: string;
  readonly seat: RoomCardSeat;
  /** Set where the seat is listed away from its room's card. */
  readonly roomTitle: string | null;
}

export type HomeListRowItem =
  | HybridThreadListRowItem
  | HomeSectionHeaderItem
  | HomeRoomCardItem
  | HomeRoomSeatItem;

const NO_KEYS: ReadonlySet<string> = new Set();
const threadKey = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;

export function isHomeGroupItem(
  item: HomeListRowItem,
): item is HomeSectionHeaderItem | HomeRoomCardItem | HomeRoomSeatItem {
  return (
    item.type === "home-section" || item.type === "home-room" || item.type === "home-room-seat"
  );
}

export function homeListRowsAreEqual(previous: HomeListRowItem, item: HomeListRowItem): boolean {
  if (!isHomeGroupItem(previous) && !isHomeGroupItem(item)) {
    return hybridThreadListRowsAreEqual(previous, item);
  }
  if (previous.key !== item.key) return false;
  if (previous.type === "home-room" && item.type === "home-room") {
    return previous.expanded === item.expanded && roomCardsAreEqual(previous.card, item.card);
  }
  if (previous.type === "home-room-seat" && item.type === "home-room-seat") {
    return (
      previous.roomTitle === item.roomTitle &&
      previous.seat.name === item.seat.name &&
      previous.seat.tone === item.seat.tone &&
      previous.seat.thread === item.seat.thread &&
      previous.seat.projectTitle === item.seat.projectTitle
    );
  }
  return previous.type === "home-section" && item.type === "home-section";
}

/** Splits rooms' threads from the rest: a lead shows as its room's card, a member inside it. */
export function partitionRoomThreads(
  cards: ReadonlyArray<RoomCard>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): {
  readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly roomTitleByThreadKey: ReadonlyMap<string, string>;
} {
  const roomTitleByThreadKey = new Map(
    cards.flatMap((card) => roomCardSeats(card).map((seat) => [seat.key, card.title] as const)),
  );
  return {
    standaloneThreads:
      roomTitleByThreadKey.size === 0
        ? threads
        : threads.filter((thread) => !roomTitleByThreadKey.has(threadKey(thread))),
    roomTitleByThreadKey,
  };
}

/** Room seats matching a search, which the list's own search never sees. */
export function searchRoomSeats(input: {
  readonly cards: ReadonlyArray<RoomCard>;
  readonly searchQuery: string;
  readonly messageMatchKeys: ReadonlySet<string>;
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
  const { titleMatches, contentMatches } = searchThreadList(
    threads,
    input.searchQuery,
    input.messageMatchKeys,
    Date.parse(input.now),
    {
      projectTitleOf: (thread) =>
        input.projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
    },
  );
  return {
    hitKeys: new Set([...titleMatches, ...contentMatches].map(threadKey)),
    messageOnlyKeys: new Set(
      contentMatches.map((thread) =>
        threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ),
    ),
  };
}

interface HomeScope {
  readonly environmentId: EnvironmentId | null;
  readonly projectKeys: ReadonlySet<string> | null;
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

interface HomeListContext extends HomeScope {
  readonly searchQuery: string;
  /** Room seats the search matched (see `searchRoomSeats`). */
  readonly seatHitKeys: ReadonlySet<string>;
  readonly now: string;
  readonly queuedThreadKeys?: ReadonlySet<string>;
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

  const roomItems = cards.flatMap((card): HomeListRowItem[] => {
    const expanded = input.expandedRoomKeys.has(card.key);
    // A search that hit a seat shows that seat, or its room would match for no visible reason.
    const seats = expanded
      ? card.members
      : searching && !input.showRoomSeats
        ? card.members.filter((seat) => input.seatHitKeys.has(seat.key))
        : [];
    return [
      { type: "home-room", key: `home-room:${card.key}`, card, expanded },
      ...seats.map((seat): HomeRoomSeatItem => ({
        type: "home-room-seat",
        key: `home-room-seat:${card.key}:${seat.key}`,
        seat,
        roomTitle: null,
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
  const standaloneItems: ReadonlyArray<ThreadListRowItem> =
    inProgressThreads.length === 0
      ? input.baseItems
      : [
          ...buildHybridInProgressRows(inProgressThreads, context),
          ...withoutInProgressRows(input.baseItems, inProgressThreadKeys),
        ];
  const firstShelf = standaloneItems.findIndex(
    (item) => item.type === "list-snoozed-shelf" || item.type === "list-settled-shelf",
  );
  const shelfIndex = firstShelf < 0 ? standaloneItems.length : firstShelf;

  const seats = !input.showRoomSeats
    ? []
    : cards.flatMap((card) =>
        card.members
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
  const seatItems = seats.map(({ card, seat }, index): HomeListRowItem => {
    const key = `home-seat-thread:${card.key}:${seat.key}`;
    return seat.thread === null
      ? { type: "home-room-seat", key, seat, roomTitle: card.title }
      : hybridThreadRow(context, {
          key,
          thread: seat.thread,
          isLast: index === seats.length - 1,
          cardGroupPosition: "solo",
          roomTitle: card.title,
        });
  });

  const section = (kind: HomeSection, items: ReadonlyArray<HomeListRowItem>) =>
    items.length === 0
      ? []
      : [{ type: "home-section", key: `home-section:${kind}`, section: kind } as const, ...items];
  return [
    ...section("rooms", roomItems),
    ...section("standalone", standaloneItems.slice(0, shelfIndex)),
    ...section("room-seats", seatItems),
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
