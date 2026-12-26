import { filterRoomCards, roomCardSeats, type RoomCard } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createThreadListTimeLabelResolver } from "@t3tools/client-runtime/state/thread-list";
import { computeThreadMoveAvailability } from "@t3tools/client-runtime/state/thread-order";
import {
  arrangeWorkspaceConversations,
  roomConversationStanding,
  threadConversationStanding,
  type ConversationStanding,
  type WorkspaceConversation,
  type WorkspaceOrder,
} from "@t3tools/client-runtime/workspace-conversations";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-react-native";

import type { MessageResolver } from "../../../i18n/messages";
import {
  roomWorkspaceKey,
  threadWorkspaceKey,
  type WorkspaceNames,
  type Workspaces,
} from "../../../state/workspaces.logic";
import { hybridThreadRow } from "../../threads/mobileHybridFolders";
import type { ThreadListCardGroupPosition } from "../../threads/thread-list-row-appearance";
import type { ThreadListRowItem } from "../../threads/threadList";
import {
  listedRoomSeats,
  roomTimeLabel,
  type HomeListContext,
  type HomeListRowItem,
  type HomeThreadRowItem,
} from "../homeGroupFirstList";

type FramedItem = Extract<
  HomeListRowItem,
  { type: "list-thread" | "list-pending" | "home-room" | "home-room-seat" }
>;
type GroupHeading = Extract<ThreadListRowItem, { type: "list-group" }>;

interface Conversation extends WorkspaceConversation {
  readonly environmentId: EnvironmentId;
  readonly heading: GroupHeading | null;
  /** The threads it stands for; those of a closed group have no rows. */
  readonly threadKeys: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<FramedItem>;
}

const AT_REST: ConversationStanding = {
  waits: false,
  waitingSinceMs: null,
  running: false,
  unseen: false,
  activityMs: 0,
};

const threadKey = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;

function isFramed(
  item: HomeListRowItem,
): item is FramedItem | Extract<HomeListRowItem, { type: "home-workspace-more" }> {
  return (
    item.type === "list-thread" ||
    item.type === "list-pending" ||
    item.type === "home-room" ||
    item.type === "home-room-seat" ||
    item.type === "home-workspace-more"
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
function threadRow(item: Extract<ThreadListRowItem, { type: "list-thread" }>): HomeThreadRowItem {
  const { outline: _outline, groupEnd: _groupEnd, groupActive: _groupActive, ...row } = item.item;
  return {
    ...item,
    item: row,
    // The list sorts itself by what waits and what is new; only pinned threads keep a set order.
    reorderSupported: item.reorderSupported && row.pinned,
  };
}

/** Only a thread among its workspace's pinned ones has neighbours to change places with. */
const movable =
  (moves: ReturnType<typeof computeThreadMoveAvailability>) =>
  (item: HomeListRowItem): HomeListRowItem => {
    if (item.type !== "list-thread") return item;
    const move = moves.get(threadKey(item.item.thread));
    return {
      ...item,
      canMoveUp: move?.canMoveUp === true,
      canMoveDown: move?.canMoveDown === true,
    };
  };

/** The standing of a thread group, whose waiting threads are listed apart. */
function groupStanding(standings: ReadonlyArray<ConversationStanding>): ConversationStanding {
  return {
    ...AT_REST,
    running: standings.some((standing) => standing.running),
    unseen: standings.some((standing) => standing.unseen),
    activityMs: Math.max(...standings.map((standing) => standing.activityMs)),
  };
}

export interface PhoneChatInput extends HomeListContext {
  readonly cards: ReadonlyArray<RoomCard>;
  readonly showRoomSeats: boolean;
  /** The thread list's own rows, built from `standaloneThreads`. */
  readonly baseItems: ReadonlyArray<ThreadListRowItem>;
  readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pinnedMoves: Omit<Parameters<typeof computeThreadMoveAvailability>[0], "listed">;
  readonly workspaces: Workspaces;
  readonly names: WorkspaceNames;
  /** The order to keep while someone looks at the list, or null to sort afresh. */
  readonly keptOrder: WorkspaceOrder | null;
  readonly openByWorkspace: Readonly<Record<string, boolean>>;
  readonly shownInFull: ReadonlySet<string>;
}

export interface PhoneChatItems {
  readonly items: ReadonlyArray<HomeListRowItem>;
  readonly order: WorkspaceOrder | null;
  /** The pinned threads each workspace shows, by thread key: moving one stays among them. */
  readonly pinnedAmong: ReadonlyArray<ReadonlySet<string>>;
}

/**
 * What waits for the user on top, then every workspace with its threads and rooms, with snoozed and
 * settled threads folded away below. A search lists its matches in their own order instead.
 */
export function buildPhoneChatItems(
  input: PhoneChatInput,
  resolve: MessageResolver = mSource,
): PhoneChatItems {
  const { names, workspaces } = input;
  const searching = input.searchQuery.trim().length > 0;
  const context = {
    now: input.now,
    queuedThreadKeys: input.queuedThreadKeys,
    timeLabel: createThreadListTimeLabelResolver(resolve),
  };
  const placed = (
    row: FramedItem,
    at: { readonly workspaceKey: string; readonly environmentId: EnvironmentId },
    { underHeading = false, waits = false } = {},
  ): FramedItem => ({
    ...row,
    place: {
      workspaceKey: at.workspaceKey,
      workspaceTitle: names.titleOf(at.workspaceKey),
      machine: names.machineOf(at.workspaceKey, at.environmentId),
      underHeading,
      waits,
    },
  });
  const belongs = (work: Pick<EnvironmentThreadShell, "environmentId" | "projectId">) => ({
    environmentId: work.environmentId,
    workspaceKey: threadWorkspaceKey(workspaces, work),
  });
  const threadStanding = (thread: EnvironmentThreadShell) =>
    threadConversationStanding(thread, input.now);
  const threadConversation = (row: HomeThreadRowItem, pinned = row.item.pinned): Conversation => ({
    key: row.key,
    ...belongs(row.item.thread),
    standing: threadStanding(row.item.thread),
    pinned,
    heading: null,
    threadKeys: [threadKey(row.item.thread)],
    rows: [row],
  });

  // A search that hit a member shows that thread, or its room would match for no visible reason.
  const hitSeats = searching ? listedRoomSeats(input.cards, input, roomCardSeats) : [];
  const cards = filterRoomCards(input.cards, {
    environmentId: input.environmentId,
    projectKeys: input.projectKeys,
    searchQuery: input.searchQuery,
    searchHitKeys: new Set(hitSeats.map(({ seat }) => seat.key)),
  });
  const rooms = cards.map((card): Conversation => ({
    key: `home-room:${card.key}`,
    environmentId: card.environmentId,
    workspaceKey: roomWorkspaceKey(workspaces, card),
    standing: roomConversationStanding(card, input.now),
    pinned: false,
    heading: null,
    threadKeys: [],
    rows: [
      {
        type: "home-room",
        key: `home-room:${card.key}`,
        card,
        expanded: false,
        timeLabel: roomTimeLabel(card, resolve),
        cardGroupPosition: "solo",
      },
    ],
  }));
  const shownSeats = searching
    ? hitSeats
    : input.showRoomSeats
      ? listedRoomSeats(cards, input)
      : [];
  const seats = shownSeats.map(({ card, seat }): Conversation => {
    const key = `home-seat-thread:${card.key}:${seat.key}`;
    if (seat.thread !== null) {
      return threadConversation(
        hybridThreadRow(context, {
          key,
          thread: seat.thread,
          isLast: false,
          cardGroupPosition: "solo",
          roomTitle: card.title,
        }),
        false,
      );
    }
    return {
      key,
      environmentId: seat.environmentId,
      workspaceKey: roomWorkspaceKey(workspaces, card),
      standing: { ...AT_REST, waits: seat.tone === "attention" },
      pinned: false,
      heading: null,
      threadKeys: [],
      rows: [
        {
          type: "home-room-seat",
          key,
          seat,
          roomTitle: card.title,
          roomNeedsUser: false,
          timeLabel: "",
          cardGroupPosition: "solo",
        },
      ],
    };
  });

  const shelfAt = input.baseItems.findIndex(
    (item) => item.type === "list-snoozed-shelf" || item.type === "list-settled-shelf",
  );
  const active = shelfAt < 0 ? input.baseItems : input.baseItems.slice(0, shelfAt);
  const shelves = (shelfAt < 0 ? [] : input.baseItems.slice(shelfAt)).map((item) =>
    item.type === "list-thread" ? placed(threadRow(item), belongs(item.item.thread)) : item,
  );
  const threads: Conversation[] = [];
  const unsent: Conversation[] = [];
  const hasGroups = active.some((item) => item.type === "list-group");
  const loose = new Map(
    hasGroups ? input.standaloneThreads.map((thread) => [threadKey(thread), thread]) : [],
  );
  const rowByKey = new Map(
    hasGroups
      ? active.flatMap((row) =>
          row.type === "list-thread" ? [[threadKey(row.item.thread), threadRow(row)] as const] : [],
        )
      : [],
  );
  const listedUnderHeading = new Set<string>();
  for (const item of active) {
    if (item.type === "list-pending") {
      unsent.push({
        key: item.key,
        ...belongs(item.pendingTask),
        standing: { ...AT_REST, activityMs: Date.parse(item.pendingTask.createdAt) || 0 },
        pinned: true,
        heading: null,
        threadKeys: [],
        rows: [{ ...item, showPendingDivider: false }],
      });
    } else if (item.type === "list-group") {
      const { heading } = item;
      const members = heading.threadKeys.flatMap((key) => loose.get(key) ?? []);
      const rest: EnvironmentThreadShell[] = [];
      for (const thread of members) {
        const key = threadKey(thread);
        listedUnderHeading.add(key);
        if (!threadStanding(thread).waits) {
          rest.push(thread);
          continue;
        }
        threads.push(
          threadConversation(
            rowByKey.get(key) ??
              hybridThreadRow(context, {
                key: `list-thread:${key}`,
                thread,
                isLast: false,
                cardGroupPosition: "solo",
              }),
          ),
        );
      }
      if (rest.length > 0) {
        threads.push({
          key: item.key,
          ...belongs(rest[0]!),
          standing: groupStanding(rest.map(threadStanding)),
          pinned: heading.section === "pinned",
          heading:
            rest.length === members.length
              ? item
              : { ...item, heading: { ...heading, count: rest.length } },
          threadKeys: rest.map(threadKey),
          rows: rest.flatMap((thread) => rowByKey.get(threadKey(thread)) ?? []),
        });
      }
    } else if (
      item.type === "list-thread" &&
      !listedUnderHeading.has(threadKey(item.item.thread))
    ) {
      threads.push(threadConversation(threadRow(item)));
    }
  }

  if (searching) {
    const found = [...unsent, ...rooms, ...seats, ...threads].flatMap((conversation) =>
      conversation.rows.map((row) =>
        placed(row, conversation, { waits: conversation.standing.waits }),
      ),
    );
    return {
      items: withFrames([...found, ...shelves].map(movable(new Map())), new Set()),
      order: null,
      pinnedAmong: [],
    };
  }

  const conversations = [...unsent, ...threads, ...rooms, ...seats];
  const only =
    input.projectKeys === null
      ? null
      : new Set(conversations.map((conversation) => conversation.workspaceKey));
  const { waiting, sections, order } = arrangeWorkspaceConversations({
    conversations,
    pinnedWorkspaceKeys: workspaces.pinnedKeys,
    kept: input.keptOrder,
    openByWorkspace: only
      ? Object.fromEntries([...only].map((key) => [key, true]))
      : input.openByWorkspace,
    shownInFull: only ?? input.shownInFull,
    nowMs: Date.parse(input.now),
  });

  // A row right below a group would otherwise read as one more of its threads.
  const breaks = new Set<string>();
  const items: HomeListRowItem[] = [];
  if (waiting.length > 0) {
    items.push(
      { type: "home-waiting", key: "home-waiting" },
      ...waiting.flatMap((conversation) =>
        conversation.rows.map((row) => placed(row, conversation, { waits: true })),
      ),
    );
  }
  for (const section of sections) {
    const { workspaceKey } = section;
    items.push({
      type: "home-workspace",
      key: `home-workspace:${workspaceKey}`,
      workspaceKey,
      title: names.titleOf(workspaceKey),
      first: items.length === 0,
      expanded: only ? null : section.expanded,
      total: section.total,
      running: section.running,
    });
    let grouped = false;
    for (const conversation of section.shown) {
      const { heading, rows } = conversation;
      if (grouped && heading === null && rows[0]) breaks.add(rows[0].key);
      if (heading) items.push(heading);
      items.push(...rows.map((row) => placed(row, conversation, { underHeading: true })));
      grouped = heading !== null;
    }
    if (section.expanded && !only && (section.hidden > 0 || section.canShowFewer)) {
      const key = `home-workspace-more:${workspaceKey}`;
      if (grouped) breaks.add(key);
      items.push({
        type: "home-workspace-more",
        key,
        workspaceKey,
        hidden: section.hidden,
        cardGroupPosition: "solo",
      });
    }
  }
  const pinnedAmong = sections.flatMap((section) => {
    const keys = section.shown.flatMap((entry) => (entry.pinned ? entry.threadKeys : []));
    return keys.length > 1 ? [new Set(keys)] : [];
  });
  const moves = computeThreadMoveAvailability({ ...input.pinnedMoves, listed: pinnedAmong });
  return {
    items: withFrames([...items, ...shelves].map(movable(moves)), breaks),
    order,
    pinnedAmong,
  };
}
