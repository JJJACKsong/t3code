import { mergeHomeConversations } from "@t3tools/client-runtime/home-overview";
import { filterRoomCards, roomCardSeats, type RoomCard } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createThreadListTimeLabelResolver } from "@t3tools/client-runtime/state/thread-list";
import { mSource } from "gt-react-native";

import type { MessageResolver } from "../../../i18n/messages";
import { hybridThreadRow } from "../../threads/mobileHybridFolders";
import type { ThreadListCardGroupPosition } from "../../threads/thread-list-row-appearance";
import type { ThreadListRowItem } from "../../threads/threadList";
import {
  listedRoomSeats,
  roomTimeLabel,
  type HomeListContext,
  type HomeListRowItem,
} from "../homeGroupFirstList";

type FramedItem = Extract<
  HomeListRowItem,
  { type: "list-thread" | "list-pending" | "home-room" | "home-room-seat" }
>;
interface Conversation {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pinned: boolean;
  readonly heading: Extract<ThreadListRowItem, { type: "list-group" }> | null;
  readonly rows: ReadonlyArray<FramedItem>;
}

const threadKey = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;

function isFramed(item: HomeListRowItem): item is FramedItem {
  return (
    item.type === "list-thread" ||
    item.type === "list-pending" ||
    item.type === "home-room" ||
    item.type === "home-room-seat"
  );
}

/** Rows between two headings share one outline, so each knows which end of it it draws. */
function withFrames(items: ReadonlyArray<HomeListRowItem>, breaks: ReadonlySet<string>) {
  const joins = (above: HomeListRowItem | undefined, below: HomeListRowItem | undefined) =>
    above !== undefined &&
    below !== undefined &&
    isFramed(above) &&
    isFramed(below) &&
    !breaks.has(below.key);
  return items.map((item, index): HomeListRowItem => {
    if (!isFramed(item)) return item;
    const above = joins(items[index - 1], item);
    const below = joins(item, items[index + 1]);
    const cardGroupPosition: ThreadListCardGroupPosition = above
      ? below
        ? "middle"
        : "last"
      : below
        ? "first"
        : "solo";
    return { ...item, cardGroupPosition };
  });
}

/** The heading names the group, so its rows draw no outline of their own. */
function threadRow(item: Extract<ThreadListRowItem, { type: "list-thread" }>): FramedItem {
  const { outline: _outline, groupEnd: _groupEnd, groupActive: _groupActive, ...row } = item.item;
  return {
    ...item,
    item: row,
    // The list sorts itself by what waits and what is new; only pinned threads keep a set order.
    reorderSupported: item.reorderSupported && row.pinned,
  };
}

/** The list's own rows, a thread group with its heading counting as one conversation. */
function conversationsOf(
  items: ReadonlyArray<ThreadListRowItem>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<Conversation> {
  let byKey: ReadonlyMap<string, EnvironmentThreadShell> | undefined;
  const conversations: Array<Conversation & { readonly rows: FramedItem[] }> = [];
  for (const item of items) {
    if (item.type === "list-group") {
      byKey ??= new Map(threads.map((thread) => [threadKey(thread), thread]));
      const known = byKey;
      conversations.push({
        threads: item.heading.threadKeys.flatMap((key) => known.get(key) ?? []),
        pinned: item.heading.section === "pinned",
        heading: item,
        rows: [],
      });
    } else if (item.type === "list-thread") {
      const open = conversations.at(-1);
      if (open?.heading?.heading.threadKeys.includes(threadKey(item.item.thread))) {
        open.rows.push(threadRow(item));
      } else {
        conversations.push({
          threads: [item.item.thread],
          pinned: item.item.pinned,
          heading: null,
          rows: [threadRow(item)],
        });
      }
    }
  }
  return conversations;
}

/**
 * Rooms and threads as one list, those waiting on the user on top, with snoozed and settled
 * threads folded away below. A search keeps the order of its matches.
 */
export function buildPhoneChatItems(
  input: HomeListContext & {
    readonly cards: ReadonlyArray<RoomCard>;
    readonly showRoomSeats: boolean;
    /** The thread list's own rows, built from `standaloneThreads`. */
    readonly baseItems: ReadonlyArray<ThreadListRowItem>;
    readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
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
  const shelfAt = input.baseItems.findIndex(
    (item) => item.type === "list-snoozed-shelf" || item.type === "list-settled-shelf",
  );
  const active = shelfAt < 0 ? input.baseItems : input.baseItems.slice(0, shelfAt);
  const shelves = shelfAt < 0 ? [] : input.baseItems.slice(shelfAt);
  const roomRow = (card: RoomCard): FramedItem => ({
    type: "home-room",
    key: `home-room:${card.key}`,
    card,
    expanded: false,
    timeLabel: roomTimeLabel(card, resolve),
    cardGroupPosition: "solo",
  });
  // A search that hit a member shows that thread, or its room would match for no visible reason.
  const shownSeats = searching
    ? cards.flatMap((card) =>
        roomCardSeats(card)
          .filter((seat) => input.seatHitKeys.has(seat.key))
          .map((seat) => ({ card, seat })),
      )
    : input.showRoomSeats
      ? listedRoomSeats(cards, input)
      : [];
  const seats = shownSeats.map(({ card, seat }): Conversation => {
    const key = `home-seat-thread:${card.key}:${seat.key}`;
    return {
      threads: seat.thread === null ? [] : [seat.thread],
      pinned: false,
      heading: null,
      rows: [
        seat.thread === null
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
              isLast: false,
              cardGroupPosition: "solo",
              roomTitle: card.title,
            }),
      ],
    };
  });
  const threads = conversationsOf(active, input.standaloneThreads);
  const conversations = searching
    ? [
        ...cards.map((card) => ({ type: "room" as const, card })),
        ...[...seats, ...threads].map((item) => ({ type: "threads" as const, item })),
      ]
    : mergeHomeConversations(cards, [...threads, ...seats], input.now);

  // A row right below a group would otherwise read as one more of its threads.
  const breaks = new Set<string>();
  const items: HomeListRowItem[] = active.filter((item) => item.type === "list-pending");
  let grouped = false;
  for (const conversation of conversations) {
    const rows =
      conversation.type === "room" ? [roomRow(conversation.card)] : conversation.item.rows;
    const heading = conversation.type === "room" ? null : conversation.item.heading;
    if (grouped && heading === null && rows[0]) breaks.add(rows[0].key);
    if (heading) items.push(heading);
    items.push(...rows);
    grouped = heading !== null;
  }
  items.push(...shelves.map((item) => (item.type === "list-thread" ? threadRow(item) : item)));
  return withFrames(items, breaks);
}
