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

/** A room waits as long as the member that has waited longest. */
export function roomConversationStanding(card: RoomCard, now: string): ConversationStanding {
  const waiting = roomCardSeats(card).filter((seat) => seatNeedsUser(seat, now));
  const since = waiting.flatMap((seat) => (seat.thread && waitingSinceMs(seat.thread)) ?? []);
  return {
    waits: waiting.length > 0,
    waitingSinceMs: since.length > 0 ? Math.min(...since) : null,
    running: roomCardSeats(card).some(
      (seat) =>
        seat.hasActiveChildren ||
        (seat.thread ? homeThreadRuns(seat.thread) : seat.tone === "working"),
    ),
    unseen: card.unread,
    activityMs: Math.max(0, card.latestActivityMs),
  };
}

export interface WorkspaceConversation {
  readonly key: string;
  readonly workspaceKey: string;
  readonly standing: ConversationStanding;
  /** The threads it stands for, by `<environment id>:<thread id>`. */
  readonly members: ReadonlyMap<string, ConversationStanding>;
  /** Pinned ones lead their workspace, in the order they are given. */
  readonly pinned: boolean;
}

/** The order of a list as it was last laid out, workspaces and conversations each by key. */
export interface WorkspaceOrder {
  readonly rooms: ReadonlyArray<string>;
  readonly workspaces: ReadonlyArray<string>;
  readonly conversations: ReadonlyArray<string>;
}

export interface WorkspaceSection<T> {
  readonly workspaceKey: string;
  readonly expanded: boolean;
  /** Empty while collapsed. */
  readonly shown: ReadonlyArray<T>;
  /** The threads behind the rows that are cut. */
  readonly hidden: number;
  /** Everything is shown because the user asked for it, so it can be cut short again. */
  readonly canShowFewer: boolean;
  /** Its threads that do not wait for the user, however they are listed. */
  readonly total: number;
  readonly running: number;
  /** Threads that ended with something the user has not looked at. */
  readonly unseen: number;
}

/** Every thread the conversations stand for. */
const threadsOf = (conversations: ReadonlyArray<WorkspaceConversation>) =>
  conversations.flatMap(({ members }) => [...members.values()]);

const isNews = ({ running, unseen }: ConversationStanding) => running || unseen;

const rankOf = ({ pinned, standing }: WorkspaceConversation) =>
  pinned ? 0 : isNews(standing) ? 1 : 2;

/** Keys the kept order does not know are new and come first. */
const placeIn = (kept: ReadonlyArray<string>) => {
  const index = new Map(kept.map((key, at) => [key, at]));
  return (key: string) => index.get(key) ?? -1;
};

/** Longest wait first, and last those nobody knows the start of. */
function byWait(a: ConversationStanding, b: ConversationStanding) {
  const [since, other] = [a, b].map((it) => it.waitingSinceMs ?? Number.POSITIVE_INFINITY);
  return since === other ? 0 : since! - other!;
}

/** The first few of a list and whatever may not be hidden, or all of it. */
function cutShort<T>(
  listed: ReadonlyArray<T>,
  options: { readonly keeps: (item: T) => boolean; readonly inFull: boolean },
) {
  const brief = listed.filter((item, index) => index < SHOWN_AT_FIRST || options.keeps(item));
  // "1 more" would take the place of the row it hides.
  const cut = listed.length - brief.length > 1;
  const full = !cut || options.inFull;
  return { shown: full ? listed : brief, canShowFewer: cut && full };
}

export interface RoomsSection<T> {
  readonly expanded: boolean;
  /** Empty while collapsed. */
  readonly shown: ReadonlyArray<T>;
  readonly hidden: number;
  readonly canShowFewer: boolean;
  readonly total: number;
  readonly waiting: number;
  readonly running: number;
  readonly unseen: number;
}

/**
 * Every room once, those that wait for the user first. `kept` holds the rest in place for someone
 * who is looking, as `arrangeWorkspaceConversations` does.
 */
export function arrangeRooms<
  T extends { readonly key: string; readonly standing: ConversationStanding },
>(input: {
  readonly rooms: ReadonlyArray<T>;
  readonly kept: WorkspaceOrder | null;
  readonly expanded: boolean;
  readonly shownInFull: boolean;
}): RoomsSection<T> & { readonly order: ReadonlyArray<string> } {
  const { expanded } = input;
  const keptAt = input.kept && placeIn(input.kept.rooms);
  const rooms = [...input.rooms].sort(
    ({ key, standing }, other) =>
      Number(other.standing.waits) - Number(standing.waits) ||
      byWait(standing, other.standing) ||
      (keptAt
        ? keptAt(key) - keptAt(other.key)
        : Number(isNews(other.standing)) - Number(isNews(standing))) ||
      other.standing.activityMs - standing.activityMs,
  );
  const cut = cutShort(rooms, {
    keeps: ({ standing }) => standing.waits || isNews(standing),
    inFull: input.shownInFull,
  });
  const shown = expanded ? cut.shown : [];
  const count = (matches: (standing: ConversationStanding) => boolean) =>
    rooms.filter(({ standing }) => matches(standing)).length;
  return {
    expanded,
    shown,
    hidden: rooms.length - shown.length,
    canShowFewer: expanded && cut.canShowFewer,
    total: rooms.length,
    waiting: count(({ waits }) => waits),
    running: count(({ running }) => running),
    unseen: count(({ unseen }) => unseen),
    order: rooms.map(({ key }) => key),
  };
}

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
  readonly order: Omit<WorkspaceOrder, "rooms">;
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
  return {
    waiting: input.conversations
      .filter((conversation) => conversation.standing.waits)
      .sort((a, b) => byWait(a.standing, b.standing)),
    sections: workspaces.flatMap(({ key, activityMs, members }): WorkspaceSection<T>[] => {
      const listed = members.filter(({ standing }) => !standing.waits);
      if (listed.length === 0) return [];
      const recent =
        input.nowMs - activityMs < QUIET_AFTER_MS || listed.some((member) => rankOf(member) < 2);
      const expanded = input.openByWorkspace[key] ?? (recent || pinnedWorkspaceKeys.has(key));
      const cut = cutShort(listed, {
        keeps: (member) => rankOf(member) < 2,
        inFull: input.shownInFull.has(key),
      });
      const shown = expanded ? cut.shown : [];
      const inView = new Set(shown);
      const threads = threadsOf(listed);
      return [
        {
          workspaceKey: key,
          expanded,
          shown,
          hidden: threadsOf(listed.filter((member) => !inView.has(member))).length,
          canShowFewer: expanded && cut.canShowFewer,
          total: threads.length,
          running: threads.filter(({ running }) => running).length,
          unseen: threads.filter(({ running, unseen }) => unseen && !running).length,
        },
      ];
    }),
    order: {
      workspaces: workspaces.map(({ key }) => key),
      conversations: workspaces.flatMap(({ members }) => members.map((member) => member.key)),
    },
  };
}
