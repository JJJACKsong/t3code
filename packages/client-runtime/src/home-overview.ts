import type { EnvironmentId, PlanId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import type { RoomId } from "@t3tools/contracts/room";
import * as DateTime from "effect/DateTime";

import { roomCardSeats, type RoomCard, type RoomCardSeat } from "./room-inbox.ts";
import { resolveThreadWorkingStartedAt, type EnvironmentThreadShell } from "./state/models.ts";
import type {
  ChildThreadApproval,
  PendingThreadRequests,
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "./state/threadRequests.ts";
import { isThreadPlanReady } from "./state/threadInbox.ts";
import { effectiveSnoozed, hasUnseenRunFailure } from "./state/threadSettled.ts";
import { resolveThreadActivityTimestamp, toSortableTimestamp } from "./state/threadSort.ts";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
  resolveThreadRequest,
} from "./state/threadStatus.ts";

/** `syncing` has a connection but not its threads yet, so nothing is known to be finished. */
export type HomeEnvironmentLink = "live" | "syncing" | "offline";

export interface HomeEnvironment {
  readonly environmentId: EnvironmentId;
  readonly link: HomeEnvironmentLink;
}

/** Only `live` may read as finished: retries after a failure and stale threads are not. */
export function homeEnvironmentLink(input: {
  readonly connected: boolean;
  readonly connecting: boolean;
  readonly failed: boolean;
  /** The machine has confirmed the threads this client shows. */
  readonly current: boolean;
}): HomeEnvironmentLink {
  if (input.connected) return input.current ? "live" : "syncing";
  return input.connecting && !input.failed ? "syncing" : "offline";
}

/** `plan` is a proposed plan to confirm; the others are what `resolveThreadRequest` names. */
export type HomeRequestKind = NonNullable<ReturnType<typeof resolveThreadRequest>> | "plan";

interface HomeEntry {
  /** `${environmentId}:${threadId}` */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly room: {
    readonly environmentId: EnvironmentId;
    readonly roomId: RoomId;
    readonly title: string;
    readonly seatName: string;
  } | null;
}

export interface HomeWaitingEntry extends HomeEntry {
  /** Null for a room seat on a machine this client has no threads from. */
  readonly thread: EnvironmentThreadShell | null;
  readonly request: HomeRequestKind | null;
  readonly sinceMs: number | null;
}

export interface HomeRunningEntry extends HomeEntry {
  readonly thread: EnvironmentThreadShell;
  readonly startedMs: number | null;
}

export interface HomeFinishedEntry extends HomeEntry {
  readonly thread: EnvironmentThreadShell;
  readonly outcome: "completed" | "failed";
  readonly finishedMs: number;
}

export type HomeStanding = "waiting" | "unreachable" | "syncing" | "clear";

export interface HomeOverview {
  readonly standing: HomeStanding;
  /** How things stand apart from what waits. */
  readonly restStanding: Exclude<HomeStanding, "waiting">;
  /** Longest wait first. */
  readonly waiting: ReadonlyArray<HomeWaitingEntry>;
  readonly running: ReadonlyArray<HomeRunningEntry>;
  /** Results nobody has looked at yet, newest first. */
  readonly finished: ReadonlyArray<HomeFinishedEntry>;
  readonly unreachableEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /** Machines with something waiting, whatever the scope. */
  readonly attentionEnvironmentIds: ReadonlySet<EnvironmentId>;
}

const RUNNING_STATUSES: ReadonlySet<string> = new Set(["preparing", "working", "waiting"]);

/** What the thread asks of the user, a finished plan included. */
export function homeRequest(thread: EnvironmentThreadShell): HomeRequestKind | null {
  const request = resolveThreadRequest(thread);
  if (request !== null) return request;
  return isThreadPlanReady(thread) &&
    !(thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) &&
    !hasUnseenRunFailure(thread) &&
    !backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
    ? "plan"
    : null;
}

function waitingSinceMs(thread: EnvironmentThreadShell): number | null {
  const request = thread.source.pendingRuntimeRequest;
  if (request) return DateTime.toEpochMillis(request.createdAt);
  return toSortableTimestamp(
    thread.pendingUserInputAt ??
      (isThreadPlanReady(thread) ? thread.latestRun?.completedAt : null) ??
      resolveThreadActivityTimestamp(thread) ??
      undefined,
  );
}

/** Its subagent asks, and that subagent is listed itself. */
function repeatsSubagent(entry: HomeWaitingEntry, waiting: ReadonlyArray<HomeWaitingEntry>) {
  const { thread } = entry;
  if (
    thread === null ||
    thread.pendingSubagentRequest == null ||
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  ) {
    return false;
  }
  return waiting.some(
    (other) =>
      other.thread !== null &&
      other.environmentId === entry.environmentId &&
      other.thread.lineage.relationshipToParent === "subagent" &&
      other.thread.lineage.parentThreadId === entry.threadId,
  );
}

const newestFirst = (a: number | null, b: number | null) => (b ?? 0) - (a ?? 0);
const byKey = (a: HomeEntry, b: HomeEntry) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * What the user should know at a glance: who waits on them, what runs, what finished unseen.
 * Every thread lands in one list at most.
 */
export function projectHomeOverview(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly rooms: ReadonlyArray<RoomCard>;
  readonly environments: ReadonlyArray<HomeEnvironment>;
  /** Null covers every machine. */
  readonly environmentId: EnvironmentId | null;
  readonly now: string;
}): HomeOverview {
  const linkById = new Map(input.environments.map((item) => [item.environmentId, item.link]));
  const seatByKey = new Map(
    input.rooms.flatMap((card) =>
      roomCardSeats(card).map((seat) => [seat.key, { card, seat }] as const),
    ),
  );
  const roomOf = (key: string): HomeEntry["room"] => {
    const member = seatByKey.get(key);
    return member
      ? {
          environmentId: member.card.environmentId,
          roomId: member.card.roomId,
          title: member.card.title,
          seatName: member.seat.name,
        }
      : null;
  };

  const allWaiting: HomeWaitingEntry[] = [];
  const running: HomeRunningEntry[] = [];
  const finished: HomeFinishedEntry[] = [];
  const workingSeatsByRoom = new Map<string, number>();

  for (const thread of input.threads) {
    if (thread.archivedAt !== null || !linkById.has(thread.environmentId)) continue;
    const key = `${thread.environmentId}:${thread.id}`;
    const member = seatByKey.get(key);
    if (!member && !isListedThreadLineage(thread.lineage)) continue;
    const entry = {
      key,
      environmentId: thread.environmentId,
      threadId: thread.id,
      room: roomOf(key),
    };
    // "Ask me later" holds until the wake time, or until the thread asks something new.
    if (effectiveSnoozed(thread, { now: input.now })) continue;
    // Settling a plan or a result is how a user puts it away.
    const putAway = thread.settledOverride === "settled";
    const request = homeRequest(thread);
    if (request !== null) {
      if (request === "plan" && putAway) continue;
      allWaiting.push({ ...entry, thread, request, sinceMs: waitingSinceMs(thread) });
      continue;
    }
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;
    const status = resolveThreadListStatus(thread);
    if (RUNNING_STATUSES.has(status)) {
      if (linkById.get(thread.environmentId) === "offline") continue;
      if (member && status !== "waiting") {
        workingSeatsByRoom.set(member.card.key, (workingSeatsByRoom.get(member.card.key) ?? 0) + 1);
      }
      running.push({
        ...entry,
        thread,
        startedMs: toSortableTimestamp(resolveThreadWorkingStartedAt(thread) ?? undefined),
      });
      continue;
    }
    if (putAway) continue;
    // Without a visit on record the thread is imported history, not news.
    const failed = Boolean(thread.lastVisitedAt) && hasUnseenRunFailure(thread);
    if (!failed && !hasUnseenCompletion(thread)) continue;
    finished.push({
      ...entry,
      thread,
      outcome: failed ? "failed" : "completed",
      finishedMs: toSortableTimestamp(resolveThreadActivityTimestamp(thread) ?? undefined) ?? 0,
    });
  }

  for (const [key, { seat }] of seatByKey) {
    if (seat.thread !== null || seat.tone !== "attention") continue;
    allWaiting.push({
      key,
      environmentId: seat.environmentId,
      threadId: seat.threadId,
      room: roomOf(key),
      thread: null,
      request: null,
      sinceMs: null,
    });
  }

  const inScope = (environmentId: EnvironmentId) =>
    input.environmentId === null || environmentId === input.environmentId;
  const waiting = allWaiting
    .filter((entry) => inScope(entry.environmentId) && !repeatsSubagent(entry, allWaiting))
    .sort(
      (a, b) =>
        (a.sinceMs ?? Number.POSITIVE_INFINITY) - (b.sinceMs ?? Number.POSITIVE_INFINITY) ||
        byKey(a, b),
    );
  const scoped = input.environments.filter((item) => inScope(item.environmentId));
  const unreachableEnvironmentIds = scoped
    .filter((item) => item.link === "offline")
    .map((item) => item.environmentId);

  const restStanding =
    unreachableEnvironmentIds.length > 0
      ? "unreachable"
      : scoped.some((item) => item.link === "syncing")
        ? "syncing"
        : "clear";

  return {
    standing: waiting.length > 0 ? "waiting" : restStanding,
    restStanding,
    waiting,
    running: running
      .filter((entry) => {
        // A lead that only waits for its members is the same work as theirs.
        const member = seatByKey.get(entry.key);
        return (
          !member ||
          resolveThreadListStatus(entry.thread) !== "waiting" ||
          !workingSeatsByRoom.has(member.card.key)
        );
      })
      .sort((a, b) => newestFirst(a.startedMs, b.startedMs) || byKey(a, b)),
    finished: finished.sort((a, b) => newestFirst(a.finishedMs, b.finishedMs) || byKey(a, b)),
    unreachableEnvironmentIds,
    attentionEnvironmentIds: new Set(allWaiting.map((entry) => entry.environmentId)),
  };
}

/** Only the last thing waiting anywhere is worth a celebration, and only when that is certain. */
export function homeJustCleared(
  previous: { readonly environmentId: EnvironmentId | null; readonly standing: HomeStanding },
  next: { readonly environmentId: EnvironmentId | null; readonly standing: HomeStanding },
): boolean {
  return (
    previous.environmentId === null &&
    next.environmentId === null &&
    previous.standing === "waiting" &&
    next.standing === "clear"
  );
}

/** A request a home card answers, with the thread its answer has to reach. */
export type HomeActiveRequest = {
  /** Unique across machines and threads, as a `createRequestGate` key. */
  readonly key: string;
  readonly thread: ScopedThreadRef;
  /** Set when a thread the entry handed work to asks, maybe on another machine. */
  readonly child: { readonly title: string } | null;
} & (
  | { readonly kind: "approval"; readonly approval: ThreadPendingApproval }
  | { readonly kind: "question"; readonly question: ThreadPendingUserInput }
  | { readonly kind: "plan"; readonly plan: HomeProposedPlan }
);

export interface HomeProposedPlan {
  readonly planId: PlanId;
  readonly markdown: string;
}

/** The plan a thread waits to have confirmed. */
export function activeProposedPlan(
  projection: Pick<OrchestrationV2ThreadProjection, "plans" | "visibleTurnItems">,
): HomeProposedPlan | null {
  const plan = projection.plans.findLast(
    (item) => item.kind === "proposed_plan" && item.status === "active",
  );
  if (plan?.kind !== "proposed_plan") return null;
  if (!plan.detailInTurnItem) return { planId: plan.id, markdown: plan.markdown };
  const written = projection.visibleTurnItems.findLast(
    ({ item }) => item.type === "proposed_plan" && item.planId === plan.id,
  )?.item;
  return written?.type === "proposed_plan" ? { planId: plan.id, markdown: written.markdown } : null;
}

export const homeRequestKey = (thread: ScopedThreadRef, requestId: string) =>
  `${thread.environmentId}:${thread.threadId}:${requestId}`;

/** What a loaded thread and its subagents ask, in the order a card goes through it. */
export function homeOpenRequests(input: {
  readonly thread: ScopedThreadRef;
  /** Null while the thread's requests are not loaded. */
  readonly pending: PendingThreadRequests | null;
  /** Approvals its subagents wait for; each is answered in the subagent's own thread. */
  readonly children: ReadonlyArray<ChildThreadApproval>;
  /** Set only while the plan is what the thread waits for. */
  readonly plan: HomeProposedPlan | null;
}): ReadonlyArray<HomeActiveRequest> {
  const { thread, pending, plan } = input;
  return [
    ...(pending?.approvals ?? []).map((approval) => ({
      kind: "approval" as const,
      key: homeRequestKey(thread, approval.requestId),
      thread,
      child: null,
      approval,
    })),
    ...(pending?.userInputs ?? []).map((question) => ({
      kind: "question" as const,
      key: homeRequestKey(thread, question.requestId),
      thread,
      child: null,
      question,
    })),
    ...input.children.map(({ thread: asking, title, approval }) => ({
      kind: "approval" as const,
      key: homeRequestKey(asking, approval.requestId),
      thread: asking,
      child: { title },
      approval,
    })),
    ...(plan
      ? [
          {
            kind: "plan" as const,
            key: homeRequestKey(thread, plan.planId),
            thread,
            child: null,
            plan,
          },
        ]
      : []),
  ];
}

/** Names a request without what it asks, so it can still be named once it is gone. */
export interface HomeRequestRef {
  readonly kind: HomeActiveRequest["kind"];
  readonly thread: ScopedThreadRef;
  readonly id: string;
}

export function homeRequestRef(request: HomeActiveRequest): HomeRequestRef {
  const { kind, thread } = request;
  switch (kind) {
    case "approval":
      return { kind, thread, id: request.approval.requestId };
    case "question":
      return { kind, thread, id: request.question.requestId };
    case "plan":
      return { kind, thread, id: request.plan.planId };
  }
}

/** A thread as its machine reports it now, not from a cache. */
export interface HomeThreadState {
  readonly pending: PendingThreadRequests;
  readonly projection: Pick<
    OrchestrationV2ThreadProjection,
    "messages" | "plans" | "runtimeRequests" | "thread" | "visibleTurnItems"
  >;
  readonly shell: EnvironmentThreadShell | null;
}

/**
 * Approving a plan takes two commands: leave plan mode, then send the message. Until both went
 * through the plan still waits, although the thread left plan mode.
 */
export const homeUnfinishedApproval = (thread: EnvironmentThreadShell): EnvironmentThreadShell => ({
  ...thread,
  interactionMode: "plan",
});

/** Whether the machine still waits for an answer to this request. */
export function homeRequestWaits(
  { kind, id }: Pick<HomeRequestRef, "kind" | "id">,
  { pending, projection, shell }: HomeThreadState,
  /** This client left plan mode for an approval that did not finish. */
  approving = false,
): boolean {
  switch (kind) {
    case "approval":
      return pending.approvals.some((item) => item.requestId === id);
    case "question":
      return pending.userInputs.some((item) => item.requestId === id);
    case "plan":
      return (
        shell !== null &&
        shell.settledOverride !== "settled" &&
        activeProposedPlan(projection)?.planId === id &&
        (approving || projection.thread.interactionMode === "plan") &&
        homeRequest(approving ? homeUnfinishedApproval(shell) : shell) === "plan"
      );
  }
}

/** Whether an approval that did not finish left its plan waiting outside of plan mode. */
export function homeApprovalNeedsUndo(planId: string, state: HomeThreadState): boolean {
  const { projection, shell } = state;
  return (
    shell !== null &&
    activeProposedPlan(projection)?.planId === planId &&
    homeRequest(homeUnfinishedApproval(shell)) === "plan" &&
    !(projection.thread.interactionMode === "plan" && shell.interactionMode === "plan")
  );
}

/** Whether the machine has this reply, for a send whose outcome never arrived. */
export function homeReplyArrived(
  { kind, id }: Pick<HomeRequestRef, "kind" | "id">,
  reply: { readonly questionId: string | null; readonly text: string },
  { runtimeRequests, messages, plans }: HomeThreadState["projection"],
): boolean {
  const text = reply.text.trim();
  if (kind === "plan") {
    const plan = plans.find((item) => item.id === id);
    if (plan === undefined) return false;
    const planned = messages.findLastIndex((message) => message.runId === plan.runId);
    return messages
      .slice(planned + 1)
      .some((message) => message.role === "user" && message.text.trim() === text);
  }
  const request = runtimeRequests.find((item) => item.id === id);
  if (kind === "approval") return request?.feedback?.trim() === text;
  const answer = reply.questionId === null ? undefined : request?.answers?.[reply.questionId];
  return (Array.isArray(answer) ? answer : [answer]).some(
    (item) => typeof item === "string" && item.trim() === text,
  );
}

/** What a yes and a no on the home card may send. A yes covers this one request, never a rule. */
export function homeApprovalChoices(
  approval: Pick<ThreadPendingApproval, "options" | "supportsFeedback">,
): {
  readonly accept: "accept" | null;
  readonly acceptWarning: string | null;
  readonly decline: "decline" | "cancel" | null;
  readonly takesFeedback: boolean;
} {
  const { options } = approval;
  const offers = (decision: ProviderApprovalDecision) =>
    options?.find((option) => option.decision === decision && option.scope === undefined);
  const once = offers("accept");
  const decline =
    options === undefined || offers("decline") ? "decline" : offers("cancel") ? "cancel" : null;
  return {
    accept: options === undefined || once ? "accept" : null,
    acceptWarning: once?.warning ?? null,
    decline,
    takesFeedback: approval.supportsFeedback === true && decline === "decline",
  };
}

/** The visit that puts a result away, late enough to cover the run it came from. */
export function homeResultSeenAt(thread: EnvironmentThreadShell): string {
  const completedAt = thread.latestRun?.completedAt;
  return completedAt != null &&
    (toSortableTimestamp(completedAt) ?? 0) > (toSortableTimestamp(thread.updatedAt) ?? 0)
    ? completedAt
    : thread.updatedAt;
}

/** Whether a thread asks for something the user did not put off. */
function threadNeedsUser(thread: EnvironmentThreadShell, now: string): boolean {
  if (effectiveSnoozed(thread, { now })) return false;
  const request = homeRequest(thread);
  return request !== null && !(request === "plan" && thread.settledOverride === "settled");
}

/** Whether a room member asks for something the user did not put off. Its tone leaves out plans. */
export const seatNeedsUser = (seat: RoomCardSeat, now: string): boolean =>
  seat.thread === null ? seat.tone === "attention" : threadNeedsUser(seat.thread, now);

const roomNeedsUser = (card: RoomCard, now: string): boolean =>
  roomCardSeats(card).some((seat) => seatNeedsUser(seat, now));

export type HomeConversation<T> =
  | { readonly type: "room"; readonly card: RoomCard }
  | { readonly type: "threads"; readonly item: T };

/**
 * Rooms and threads as one list: those waiting on the user, then pinned ones in the order the
 * user gave them, then the latest activity. A thread group is one item with several threads.
 */
export function mergeHomeConversations<
  T extends { readonly threads: ReadonlyArray<EnvironmentThreadShell>; readonly pinned: boolean },
>(
  cards: ReadonlyArray<RoomCard>,
  items: ReadonlyArray<T>,
  now: string,
): ReadonlyArray<HomeConversation<T>> {
  const ranked = [
    ...cards.map((card) => ({
      conversation: { type: "room" as const, card },
      rank: roomNeedsUser(card, now) ? 0 : 2,
      activityMs: card.latestActivityMs,
    })),
    ...items.map((item) => ({
      conversation: { type: "threads" as const, item },
      rank: item.threads.some((thread) => threadNeedsUser(thread, now)) ? 0 : item.pinned ? 1 : 2,
      activityMs: Math.max(
        0,
        ...item.threads.map(
          (thread) => toSortableTimestamp(resolveThreadActivityTimestamp(thread) ?? undefined) ?? 0,
        ),
      ),
    })),
  ];
  return ranked
    .sort((a, b) => a.rank - b.rank || (a.rank === 1 ? 0 : newestFirst(a.activityMs, b.activityMs)))
    .map((entry) => entry.conversation);
}

const FENCE = /^\s*(```|~~~)/;

/** The first line of a message that says something, without its markdown. */
export function messageHeadline(text: string): string {
  let fenced = false;
  let code = "";
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      code ||= line.trim();
      continue;
    }
    const plain = line
      .replace(/^\s*(?:(?:[-*+]|\d+[.)]|#{1,6}|>)\s+)+/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
      .replace(/\s+/g, " ")
      .trim();
    if (/[\p{L}\p{N}]/u.test(plain)) return plain;
  }
  return code;
}
