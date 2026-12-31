import { seatNeedsUser } from "@t3tools/client-runtime/home-overview";
import {
  filterRoomCards,
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadGroupPullRequestCount } from "@t3tools/client-runtime/state/thread-groups";
import {
  createThreadListTimeLabelResolver,
  resolveProjectFolderDot,
} from "@t3tools/client-runtime/state/thread-list";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { computeThreadMoveAvailability } from "@t3tools/client-runtime/state/thread-order";
import {
  arrangeRooms,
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
  /** The group under the heading has threads of several workspaces, so each row names its own. */
  readonly mixed?: boolean;
  readonly rows: ReadonlyArray<FramedItem>;
}

const AT_REST: ConversationStanding = {
  waits: false,
  waitingSinceMs: null,
  running: false,
  unseen: false,
  activityMs: 0,
};

/** Where what the user chose for the rooms is kept, among the workspaces' own. */
export const ROOMS_KEY = "t3:rooms";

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
  /** Whether a room shows its members, by the key of its card. */
  readonly showsSeats: (roomKey: string) => boolean;
  /** Room seats a search matched only by a message (see `searchRoomSeats`). */
  readonly seatMessageKeys: ReadonlySet<string>;
  /** The thread list's own rows, built from `standaloneThreads`. */
  readonly baseItems: ReadonlyArray<ThreadListRowItem>;
  readonly standaloneThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pinnedMoves: Omit<Parameters<typeof computeThreadMoveAvailability>[0], "listed">;
  readonly awayEnvironmentIds: ReadonlySet<EnvironmentId>;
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
 * The rooms on top, then the threads that wait for the user, then every workspace with its threads,
 * with snoozed and settled threads folded away below. A room's threads are listed inside it only.
 * A search lists its matches in their own order instead.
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
  const { awayEnvironmentIds } = input;
  const placed = (
    row: FramedItem,
    at: { readonly workspaceKey: string; readonly environmentId: EnvironmentId },
    {
      underHeading = false,
      waits = false,
      away = awayEnvironmentIds.has(at.environmentId),
    }: { readonly underHeading?: boolean; readonly waits?: boolean; readonly away?: boolean } = {},
  ): FramedItem => ({
    ...row,
    place: {
      workspaceKey: at.workspaceKey,
      workspaceTitle: names.titleOf(at.workspaceKey),
      machine: names.machineOf(at.workspaceKey, at.environmentId),
      underHeading,
      waits,
      away: waits && away,
    },
  });
  const belongs = (work: Pick<EnvironmentThreadShell, "environmentId" | "projectId">) => ({
    environmentId: work.environmentId,
    workspaceKey: threadWorkspaceKey(workspaces, work),
  });
  const threadStanding = (thread: EnvironmentThreadShell) =>
    threadConversationStanding(thread, input.now);
  const single = (
    conversation: Omit<Conversation, "members" | "heading"> &
      Partial<Pick<Conversation, "members">>,
  ): Conversation => ({
    members: new Map([[conversation.key, conversation.standing]]),
    ...conversation,
    heading: null,
  });
  const threadConversation = (row: HomeThreadRowItem): Conversation => {
    const standing = threadStanding(row.item.thread);
    return single({
      key: row.key,
      ...belongs(row.item.thread),
      standing,
      members: new Map([[threadKey(row.item.thread), standing]]),
      pinned: row.item.pinned,
      rows: [row],
    });
  };
  /** Rows of a group can be on another machine or in another workspace than where it is listed. */
  const placedIn = (
    conversation: Conversation,
    options: { readonly underHeading?: boolean; readonly waits?: boolean },
  ) =>
    conversation.rows.map((row) =>
      placed(row, row.type === "list-thread" ? belongs(row.item.thread) : conversation, {
        ...options,
        underHeading: options.underHeading === true && !conversation.mixed,
      }),
    );

  const only =
    input.projectKeys === null ? null : new Set([...input.projectKeys].map(workspaces.keyOf));

  // A search that hit a member shows that thread, or its room would match for no visible reason.
  // The lead's thread is only listed for a message in it: by its name it would pass for the room.
  const hitSeats = searching
    ? listedRoomSeats(input.cards, input, ({ lead, members }) =>
        input.seatMessageKeys.has(threadSearchMatchKey(lead)) ? [lead, ...members] : members,
      )
    : [];
  const rooms = filterRoomCards(input.cards, {
    environmentId: input.environmentId,
    projectKeys: null,
    searchQuery: input.searchQuery,
    searchHitKeys: input.seatHitKeys,
  }).flatMap((card) => {
    const workspaceKey = roomWorkspaceKey(workspaces, card);
    return only === null || only.has(workspaceKey)
      ? [
          {
            key: `home-room:${card.key}`,
            card,
            workspaceKey,
            standing: roomConversationStanding(card, input.now),
          },
        ]
      : [];
  });
  const breaks = new Set<string>();
  /** A room waits through its members, who can be on other machines than the room. */
  const roomRows = ({ key, card, standing, workspaceKey }: (typeof rooms)[number]) => {
    breaks.add(key);
    const { environmentId } = card;
    const seats = roomCardSeats(card);
    const asking = seats.filter((seat) => seatNeedsUser(seat, input.now));
    const expanded = !searching && input.showsSeats(card.key);
    const seatRow = (seat: RoomCardSeat) =>
      placed(
        {
          type: "home-room-seat",
          key: `${key}:${seat.key}`,
          seat,
          roomTitle: null,
          roomNeedsUser: standing.waits,
          timeLabel: "",
          cardGroupPosition: "solo",
          offline: awayEnvironmentIds.has(seat.environmentId),
        },
        { environmentId: seat.environmentId, workspaceKey },
        { underHeading: true, waits: asking.includes(seat) },
      );
    return [
      placed(
        {
          type: "home-room",
          key,
          card,
          expanded,
          timeLabel: roomTimeLabel(card, resolve),
          cardGroupPosition: "solo",
          offline: awayEnvironmentIds.has(environmentId),
        },
        { environmentId, workspaceKey },
        {
          waits: standing.waits,
          away: asking.every((seat) => awayEnvironmentIds.has(seat.environmentId)),
        },
      ),
      ...(expanded ? seats.map(seatRow) : []),
    ];
  };
  const hits = hitSeats.map(({ card, seat }): FramedItem => {
    const key = `home-seat-thread:${card.key}:${seat.key}`;
    const { thread } = seat;
    return placed(
      thread
        ? hybridThreadRow(context, {
            key,
            thread,
            isLast: false,
            cardGroupPosition: "solo",
            roomTitle: card.title,
          })
        : {
            type: "home-room-seat",
            key,
            seat,
            roomTitle: card.title,
            roomNeedsUser: false,
            timeLabel: "",
            cardGroupPosition: "solo",
          },
      thread
        ? belongs(thread)
        : { environmentId: seat.environmentId, workspaceKey: roomWorkspaceKey(workspaces, card) },
      { waits: seatNeedsUser(seat, input.now) },
    );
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
  /** The threads still listed under a group's heading decide all it counts, shows and acts on. */
  const groupConversation = (
    item: GroupHeading,
    listed: ReadonlyArray<EnvironmentThreadShell>,
  ): Conversation => {
    const { heading } = item;
    const members = new Map(listed.map((thread) => [threadKey(thread), threadStanding(thread)]));
    const standing = groupStanding([...members.values()]);
    const newest = listed.find(
      (thread) => members.get(threadKey(thread))!.activityMs === standing.activityMs,
    )!;
    const pinned = listed.some((thread) => thread.pinnedAt != null);
    return {
      key: item.key,
      ...belongs(newest),
      standing,
      members,
      pinned,
      heading: {
        ...item,
        heading: {
          ...heading,
          section: pinned ? "pinned" : heading.section === "pinned" ? "active" : heading.section,
          count: members.size,
          threadKeys: [...members.keys()],
          environmentIds: [...new Set(listed.map((thread) => thread.environmentId))].sort(),
          onlyListed: true,
          dot: heading.collapsed ? resolveProjectFolderDot(listed) : null,
          pullRequestCount: threadGroupPullRequestCount(listed),
        },
      },
      mixed: new Set(listed.map((thread) => belongs(thread).workspaceKey)).size > 1,
      rows: listed.flatMap((thread) => rowByKey.get(threadKey(thread)) ?? []),
    };
  };
  const listedUnderHeading = new Set<string>();
  for (const item of active) {
    if (item.type === "list-pending") {
      unsent.push(
        single({
          key: item.key,
          ...belongs(item.pendingTask),
          standing: { ...AT_REST, activityMs: Date.parse(item.pendingTask.createdAt) || 0 },
          pinned: true,
          rows: [{ ...item, showPendingDivider: false }],
        }),
      );
    } else if (item.type === "list-group") {
      const members = item.heading.threadKeys.flatMap((key) => loose.get(key) ?? []);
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
      if (rest.length > 0) threads.push(groupConversation(item, rest));
    } else if (
      item.type === "list-thread" &&
      !listedUnderHeading.has(threadKey(item.item.thread))
    ) {
      threads.push(threadConversation(threadRow(item)));
    }
  }

  if (searching) {
    const inPlace = (conversation: Conversation) =>
      placedIn(conversation, { waits: conversation.standing.waits });
    const afterRooms = [...hits, ...threads.flatMap(inPlace), ...shelves];
    if (rooms.length && afterRooms[0]) breaks.add(afterRooms[0].key);
    const found = [...unsent.flatMap(inPlace), ...rooms.flatMap(roomRows), ...afterRooms];
    return {
      items: withFrames(found.map(movable(new Map())), breaks),
      order: null,
      pinnedAmong: [],
    };
  }

  const conversations = [...unsent, ...threads];
  const roomsSection = arrangeRooms({
    rooms,
    kept: input.keptOrder,
    expanded: only !== null || input.openByWorkspace[ROOMS_KEY] !== false,
    shownInFull: only !== null || input.shownInFull.has(ROOMS_KEY),
  });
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

  const items: HomeListRowItem[] = [];
  /** The row that shows the rest of a section, or hides it again. */
  const moreRow = (
    workspaceKey: string,
    section: Pick<typeof roomsSection, "expanded" | "hidden" | "canShowFewer">,
  ): Extract<HomeListRowItem, { type: "home-workspace-more" }>[] =>
    section.expanded && !only && (section.hidden > 0 || section.canShowFewer)
      ? [
          {
            type: "home-workspace-more",
            key: `home-workspace-more:${workspaceKey}`,
            workspaceKey,
            hidden: section.hidden,
            cardGroupPosition: "solo",
          },
        ]
      : [];
  if (rooms.length > 0) {
    const { expanded, running, total, unseen, waiting } = roomsSection;
    const more = moreRow(ROOMS_KEY, roomsSection);
    if (more[0]) breaks.add(more[0].key);
    items.push(
      {
        type: "home-rooms",
        key: "home-rooms",
        expanded: only ? null : expanded,
        total,
        waiting,
        running,
        unseen,
      },
      ...roomsSection.shown.flatMap(roomRows),
      ...more,
    );
  }
  if (waiting.length > 0) {
    items.push(
      { type: "home-waiting", key: "home-waiting", first: items.length === 0 },
      ...waiting.flatMap((conversation) => placedIn(conversation, { waits: true })),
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
      unseen: section.unseen,
    });
    let grouped = false;
    for (const conversation of section.shown) {
      const { heading } = conversation;
      const rows = placedIn(conversation, { underHeading: true });
      if (grouped && heading === null && rows[0]) breaks.add(rows[0].key);
      if (heading) items.push(heading);
      items.push(...rows);
      grouped = heading !== null;
    }
    for (const more of moreRow(workspaceKey, section)) {
      if (grouped) breaks.add(more.key);
      items.push(more);
    }
  }
  // A closed group is one place to step past, so its threads count though they have no rows.
  const pinnedAmong = sections.map(
    ({ shown }) =>
      new Set(shown.flatMap((entry) => (entry.pinned ? [...entry.members.keys()] : []))),
  );
  const moves = computeThreadMoveAvailability({ ...input.pinnedMoves, listed: pinnedAmong });
  return {
    items: withFrames([...items, ...shelves].map(movable(moves)), breaks),
    order: { ...order, rooms: roomsSection.order },
    pinnedAmong,
  };
}
