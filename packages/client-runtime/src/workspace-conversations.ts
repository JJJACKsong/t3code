import { homeThreadRuns, seatNeedsUser, threadNeedsUser, waitingSinceMs } from "./home-overview.ts";
import { roomCardSeats, type RoomCard } from "./room-inbox.ts";
import type { EnvironmentThreadShell } from "./state/models.ts";
import { hasUnseenRunFailure } from "./state/threadSettled.ts";
import { resolveThreadActivityTimestamp, toSortableTimestamp } from "./state/threadSort.ts";
import { hasUnseenCompletion } from "./state/threadStatus.ts";

const SHOWN_AT_FIRST = 3;
const QUIET_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** What decides where a conversation is listed. */
export interface ConversationStanding {
  readonly waits: boolean;
  /** Null while it does not wait, or when nobody knows since when. */
  readonly waitingSinceMs: number | null;
  readonly running: boolean;
  /** Ended with something the user has not looked at. */
  readonly unseen: boolean;
  readonly activityMs: number;
}

export function threadConversationStanding(
  thread: EnvironmentThreadShell,
  now: string,
): ConversationStanding {
  const waits = threadNeedsUser(thread, now);
  return {
    waits,
    waitingSinceMs: waits ? waitingSinceMs(thread) : null,
    running: homeThreadRuns(thread),
    unseen:
      hasUnseenCompletion(thread) || (Boolean(thread.lastVisitedAt) && hasUnseenRunFailure(thread)),
    activityMs: toSortableTimestamp(resolveThreadActivityTimestamp(thread) ?? undefined) ?? 0,
  };
}

/** How each member of a room is doing, by the key of its thread. */
export function roomMemberStandings(
  card: RoomCard,
  now: string,
): ReadonlyMap<string, ConversationStanding> {
  return new Map(
    roomCardSeats(card).map((seat) => [
      seat.key,
      seat.thread
        ? threadConversationStanding(seat.thread, now)
        : {
            waits: seatNeedsUser(seat, now),
            waitingSinceMs: null,
            running: seat.tone === "working",
            unseen: seat.tone === "done",
            activityMs: 0,
          },
    ]),
  );
}

/** A room waits as long as the member that has waited longest. */
export function roomConversationStanding(card: RoomCard, now: string): ConversationStanding {
  const waiting = roomCardSeats(card).filter((seat) => seatNeedsUser(seat, now));
  const since = waiting.flatMap((seat) => (seat.thread && waitingSinceMs(seat.thread)) ?? []);
  return {
    waits: waiting.length > 0,
    waitingSinceMs: since.length > 0 ? Math.min(...since) : null,
    running: card.status === "working",
    unseen: card.unread,
    activityMs: Math.max(0, card.latestActivityMs),
  };
}

export interface WorkspaceConversation {
  readonly key: string;
  readonly workspaceKey: string;
  readonly standing: ConversationStanding;
  /**
   * The threads it stands for, by `<environment id>:<thread id>`. One that several conversations
   * stand for, as a room and its listed member do, counts once.
   */
  readonly members: ReadonlyMap<string, ConversationStanding>;
  /** It holds messages of its own the user has not read, whatever its members do. */
  readonly unread: boolean;
  /** Pinned ones lead their workspace, in the order they are given. */
  readonly pinned: boolean;
}

/** The order of a list as it was last laid out, workspaces and conversations each by key. */
export interface WorkspaceOrder {
  readonly workspaces: ReadonlyArray<string>;
  readonly conversations: ReadonlyArray<string>;
}

export interface WorkspaceSection<T> {
  readonly workspaceKey: string;
  readonly expanded: boolean;
  /** Empty while collapsed. A room that waits is here too when nothing else is left to list. */
  readonly shown: ReadonlyArray<T>;
  /** The threads behind the rows that are cut. */
  readonly hidden: number;
  /** Everything is shown because the user asked for it, so it can be cut short again. */
  readonly canShowFewer: boolean;
  /** Its threads that do not wait for the user, however they are listed. */
  readonly total: number;
  readonly running: number;
  /** Threads that ended with something the user has not looked at, and rooms with unread messages. */
  readonly unseen: number;
}

const restsPartly = ({ members }: WorkspaceConversation) =>
  [...members.values()].some(({ waits }) => !waits);

/** Each thread the conversations stand for that does not wait for the user, once. */
const threadsAtRest = (conversations: ReadonlyArray<WorkspaceConversation>) =>
  [...new Map(conversations.flatMap(({ members }) => [...members])).values()].filter(
    ({ waits }) => !waits,
  );

const rankOf = ({ pinned, standing }: WorkspaceConversation) =>
  pinned ? 0 : standing.running || standing.unseen ? 1 : 2;

/** Keys the kept order does not know are new and come first. */
const placeIn = (kept: ReadonlyArray<string>) => {
  const index = new Map(kept.map((key, at) => [key, at]));
  return (key: string) => index.get(key) ?? -1;
};

/**
 * Conversations by workspace, those that wait for the user apart and longest wait first.
 * `kept` holds the rows of a list someone is looking at in place; without it the order is fresh.
 */
export function arrangeWorkspaceConversations<T extends WorkspaceConversation>(input: {
  readonly conversations: ReadonlyArray<T>;
  readonly pinnedWorkspaceKeys: ReadonlySet<string>;
  readonly kept: WorkspaceOrder | null;
  /** What the user chose for a workspace; the others follow how recent they are. */
  readonly openByWorkspace: Readonly<Record<string, boolean>>;
  readonly shownInFull: ReadonlySet<string>;
  readonly nowMs: number;
}): {
  readonly waiting: ReadonlyArray<T>;
  readonly sections: ReadonlyArray<WorkspaceSection<T>>;
  readonly order: WorkspaceOrder;
} {
  const { kept, pinnedWorkspaceKeys } = input;
  const byWorkspace = new Map<string, T[]>();
  for (const conversation of input.conversations) {
    const members = byWorkspace.get(conversation.workspaceKey);
    if (members) members.push(conversation);
    else byWorkspace.set(conversation.workspaceKey, [conversation]);
  }
  const workspaceAt = kept && placeIn(kept.workspaces);
  const conversationAt = kept && placeIn(kept.conversations);
  const newest = (members: ReadonlyArray<T>) =>
    Math.max(...members.map((member) => member.standing.activityMs));
  const workspaces = [...byWorkspace].map(([key, members]) => ({
    key,
    activityMs: newest(members),
    members: members.sort((a, b) => {
      const pinned = Number(b.pinned) - Number(a.pinned);
      if (pinned !== 0 || a.pinned) return pinned;
      return (
        (conversationAt ? conversationAt(a.key) - conversationAt(b.key) : rankOf(a) - rankOf(b)) ||
        b.standing.activityMs - a.standing.activityMs
      );
    }),
  }));
  workspaces.sort(
    (a, b) =>
      Number(pinnedWorkspaceKeys.has(b.key)) - Number(pinnedWorkspaceKeys.has(a.key)) ||
      (workspaceAt ? workspaceAt(a.key) - workspaceAt(b.key) : 0) ||
      b.activityMs - a.activityMs,
  );
  const since = ({ standing }: T) => standing.waitingSinceMs ?? Number.POSITIVE_INFINITY;
  return {
    waiting: input.conversations
      .filter((conversation) => conversation.standing.waits)
      .sort((a, b) => (since(a) === since(b) ? 0 : since(a) - since(b))),
    sections: workspaces.flatMap(({ key, activityMs, members }): WorkspaceSection<T>[] => {
      const resting = members.filter(restsPartly);
      if (resting.length === 0) return [];
      const apart = resting.filter((member) => !member.standing.waits);
      // Members of a room that waits need a way to them, also when they have no rows of their own.
      const listed = apart.length > 0 ? apart : resting;
      const recent =
        input.nowMs - activityMs < QUIET_AFTER_MS || listed.some((member) => rankOf(member) < 2);
      const expanded = input.openByWorkspace[key] ?? (recent || pinnedWorkspaceKeys.has(key));
      const brief = listed.filter((member, index) => index < SHOWN_AT_FIRST || rankOf(member) < 2);
      // "1 more" would take the place of the row it hides.
      const cut = listed.length - brief.length > 1;
      const full = !cut || input.shownInFull.has(key);
      const shown = !expanded ? [] : full ? listed : brief;
      const inView = new Set(shown);
      const atRest = threadsAtRest(resting);
      return [
        {
          workspaceKey: key,
          expanded,
          shown,
          hidden: threadsAtRest(listed.filter((member) => !inView.has(member))).length,
          canShowFewer: expanded && cut && full,
          total: atRest.length,
          running: atRest.filter(({ running }) => running).length,
          unseen:
            atRest.filter(({ running, unseen }) => unseen && !running).length +
            resting.filter(({ unread }) => unread).length,
        },
      ];
    }),
    order: {
      workspaces: workspaces.map(({ key }) => key),
      conversations: workspaces.flatMap(({ members }) => members.map((member) => member.key)),
    },
  };
}
