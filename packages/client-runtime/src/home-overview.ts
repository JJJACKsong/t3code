import type { EnvironmentId, PlanId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { actionableProposedPlan } from "@t3tools/shared/proposedPlanText";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@t3tools/contracts/providerPolicy";
import type { ProjectRoomPendingRequestRef, RoomId } from "@t3tools/contracts/room";
import * as DateTime from "effect/DateTime";

import type { RequestGateState } from "./request-gate.ts";
import { roomCardSeats, roomRequestKey, type RoomCard, type RoomCardSeat } from "./room-inbox.ts";
import {
  connectionPhaseStatus,
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "./state/models.ts";
import {
  answerHoldsText,
  type ChildThreadApproval,
  type PendingThreadRequests,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
} from "./state/threadRequests.ts";
import { isThreadPlanReady } from "./state/threadInbox.ts";
import { effectiveSnoozed, hasUnseenRunFailure } from "./state/threadSettled.ts";
import { resolveThreadActivityTimestamp, toSortableTimestamp } from "./state/threadSort.ts";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
  resolveThreadRequest,
  type ThreadListStatus,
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
    /** Everyone in the room, its lead included. */
    readonly seatCount: number;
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

export const homeThreadRuns = (thread: EnvironmentThreadShell): boolean =>
  RUNNING_STATUSES.has(resolveThreadListStatus(thread));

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

export function waitingSinceMs(thread: EnvironmentThreadShell): number | null {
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

export function homeAttentionEnvironmentIds(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly rooms: ReadonlyArray<RoomCard>;
  readonly environments: ReadonlyArray<HomeEnvironment>;
  readonly now: string;
}): ReadonlySet<EnvironmentId> {
  const enabled = new Set(input.environments.map((item) => item.environmentId));
  const ids = new Set<EnvironmentId>();
  const seats = new Map<string, RoomCardSeat>();
  for (const card of input.rooms) {
    for (const seat of roomCardSeats(card)) {
      seats.set(seat.key, seat);
      if (seat.thread === null && seat.tone === "attention") ids.add(seat.environmentId);
    }
  }
  for (const thread of input.threads) {
    if (
      ids.has(thread.environmentId) ||
      thread.archivedAt !== null ||
      !enabled.has(thread.environmentId)
    )
      continue;
    const seat = seats.get(`${thread.environmentId}:${thread.id}`);
    if (!seat && !isListedThreadLineage(thread.lineage)) continue;
    if (seat?.thread ? seatNeedsUser(seat, input.now) : threadNeedsUser(thread, input.now)) {
      ids.add(thread.environmentId);
    }
  }
  return ids;
}

export function homeStanding(
  environments: ReadonlyArray<HomeEnvironment>,
  environmentId: EnvironmentId | null,
  attention: ReadonlySet<EnvironmentId>,
): Pick<HomeOverview, "standing" | "restStanding" | "unreachableEnvironmentIds"> {
  const waiting = environmentId === null ? attention.size > 0 : attention.has(environmentId);
  const scoped = environments.filter(
    (item) => environmentId === null || environmentId === item.environmentId,
  );
  const unreachableEnvironmentIds = scoped
    .filter((item) => item.link === "offline")
    .map((item) => item.environmentId);

  const restStanding =
    unreachableEnvironmentIds.length > 0
      ? "unreachable"
      : scoped.some((item) => item.link === "syncing")
        ? "syncing"
        : "clear";

  return { standing: waiting ? "waiting" : restStanding, restStanding, unreachableEnvironmentIds };
}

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
          seatCount: roomCardSeats(member.card).length,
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
    const childRequest = member?.seat.hasActiveChildren && member.seat.tone === "attention";
    if (request !== null || childRequest) {
      if (!childRequest && request === "plan" && putAway) continue;
      allWaiting.push({ ...entry, thread, request, sinceMs: waitingSinceMs(thread) });
      continue;
    }
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;
    const status = resolveThreadListStatus(thread);
    if (RUNNING_STATUSES.has(status) || member?.seat.hasActiveChildren) {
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
  const attentionEnvironmentIds = new Set(allWaiting.map((entry) => entry.environmentId));
  return {
    ...homeStanding(input.environments, input.environmentId, attentionEnvironmentIds),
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
    attentionEnvironmentIds,
  };
}

export interface HomeEntryGroup<Entry> {
  readonly key: string;
  /** The first of them, which speaks for the rest. */
  readonly entry: Entry;
  readonly entries: readonly [Entry, ...Entry[]];
}

const homeGroupKey = ({ key, room }: HomeEntry) =>
  room === null ? key : `room:${room.environmentId}:${room.roomId}`;

function groupHomeEntries<Entry extends HomeEntry>(
  entries: ReadonlyArray<Entry>,
  listed: ReadonlySet<string>,
): ReadonlyArray<HomeEntryGroup<Entry>> {
  const groups = new Map<string, [Entry, ...Entry[]]>();
  for (const entry of entries) {
    const groupKey = homeGroupKey(entry);
    if (listed.has(groupKey)) continue;
    const group = groups.get(groupKey);
    if (group) group.push(entry);
    else groups.set(groupKey, [entry]);
  }
  return Array.from(groups, ([key, members]) => ({ key, entry: members[0], entries: members }));
}

/**
 * What several members of a room do or did is one thing there, at the place of the first. A room
 * is listed for what matters most: not as work while it waits, nor as a result while it does either.
 */
export function homeEntriesByRoom(
  overview: Pick<HomeOverview, "waiting" | "running" | "finished">,
): {
  readonly running: ReadonlyArray<HomeEntryGroup<HomeRunningEntry>>;
  readonly finished: ReadonlyArray<HomeEntryGroup<HomeFinishedEntry>>;
} {
  const waiting = new Set(overview.waiting.map(homeGroupKey));
  const running = groupHomeEntries(overview.running, waiting);
  return {
    running,
    finished: groupHomeEntries(
      overview.finished,
      new Set([...waiting, ...running.map(({ key }) => key)]),
    ),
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

/** The plan a thread waits to have confirmed, with its text. */
export function activeProposedPlan(
  projection: Pick<OrchestrationV2ThreadProjection, "plans" | "visibleTurnItems">,
): HomeProposedPlan | null {
  const plan = actionableProposedPlan(projection.plans, projection.visibleTurnItems);
  if (plan === undefined) return null;
  if (!plan.detailInTurnItem) return { planId: plan.id, markdown: plan.markdown };
  const written = projection.visibleTurnItems.findLast(
    ({ item }) => item.type === "proposed_plan" && item.planId === plan.id,
  )?.item;
  return written?.type === "proposed_plan" ? { planId: plan.id, markdown: written.markdown } : null;
}

export const homeRequestKey = (thread: ScopedThreadRef, requestId: string) =>
  `${thread.environmentId}:${thread.threadId}:${requestId}`;

/** How the answers to a room's requests stand, by the key the room lists each under. */
export function roomRequestStates(
  requests: readonly ProjectRoomPendingRequestRef[],
  answers: ReadonlyMap<string, RequestGateState>,
): ReadonlyMap<string, RequestGateState> {
  return new Map(
    requests.flatMap((request) => {
      const state = answers.get(homeRequestKey(request, request.requestId));
      return state === undefined ? [] : [[roomRequestKey(request), state] as const];
    }),
  );
}

/** A plan is what a thread ends on, so everything else it asks comes before it. */
const askedMs = (request: HomeActiveRequest) =>
  request.kind === "plan"
    ? Number.MAX_VALUE
    : Date.parse((request.kind === "approval" ? request.approval : request.question).createdAt);
const askedFirst = (a: HomeActiveRequest, b: HomeActiveRequest) => askedMs(a) - askedMs(b);

/** The requests with one that is no longer among them, at the place it had there. */
export function homeRequestsWith(
  requests: ReadonlyArray<HomeActiveRequest>,
  request: HomeActiveRequest,
): ReadonlyArray<HomeActiveRequest> {
  return requests.some(({ key }) => key === request.key)
    ? requests
    : [request, ...requests].sort(askedFirst);
}

/** What a loaded thread and its subagents ask, whoever asked first before the rest. */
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
  const requests: HomeActiveRequest[] = [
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
  return requests.sort(askedFirst);
}

/** Names a request without what it asks, so it can still be named once it is gone. */
export interface HomeRequestRef {
  readonly kind: HomeActiveRequest["kind"];
  readonly thread: ScopedThreadRef;
  readonly id: string;
}

export function homeRequestRef(request: HomeActiveRequest): HomeRequestRef {
  const { kind, thread } = request;
  const id =
    kind === "plan"
      ? request.plan.planId
      : (kind === "approval" ? request.approval : request.question).requestId;
  return { kind, thread, id };
}

/** What a request asks. An agent may change it while it keeps its number. */
export const homeRequestContent = (request: HomeActiveRequest) => JSON.stringify(request);

/** Whether the machine has this reply, for a send whose outcome never arrived. */
export function homeReplyArrived(
  requestId: string,
  reply: { readonly questionId: string | null; readonly text: string },
  { runtimeRequests }: Pick<OrchestrationV2ThreadProjection, "runtimeRequests">,
): boolean {
  const request = runtimeRequests.find((item) => item.id === requestId);
  const taken =
    reply.questionId === null ? request?.feedback : request?.answers?.[reply.questionId];
  return answerHoldsText(taken, reply.text);
}

/**
 * What a yes and a no on a card may send. A yes covers this one request, never a rule: what covers
 * more is among `others`.
 */
export function homeApprovalChoices(
  approval: Pick<ThreadPendingApproval, "options" | "supportsFeedback">,
): {
  readonly accept: "accept" | null;
  readonly acceptWarning: string | null;
  readonly decline: "decline" | "cancel" | null;
  readonly takesFeedback: boolean;
  readonly others: ReadonlyArray<
    Pick<ProviderApprovalOption, "decision" | "scope" | "warning"> & {
      /** Null where the app names the choice itself. */
      readonly label: string | null;
    }
  >;
} {
  const { options } = approval;
  const offers = (decision: ProviderApprovalDecision) =>
    options?.find((option) => option.decision === decision && option.scope === undefined);
  const once = offers("accept");
  const refusal = offers("decline") ?? offers("cancel");
  const decline =
    options === undefined
      ? "decline"
      : refusal === undefined
        ? null
        : refusal.decision === "cancel"
          ? "cancel"
          : "decline";
  return {
    accept: options === undefined || once ? "accept" : null,
    acceptWarning: once?.warning ?? null,
    decline,
    takesFeedback: approval.supportsFeedback === true && decline === "decline",
    others: options?.filter((option) => option !== once && option !== refusal) ?? [
      { decision: "acceptForSession", label: null },
    ],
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

/** Whether a thread asks for something, put off or not. */
function threadAsks(thread: EnvironmentThreadShell): boolean {
  const request = homeRequest(thread);
  return request !== null && !(request === "plan" && thread.settledOverride === "settled");
}

/** Whether a thread asks for something the user did not put off. */
export const threadNeedsUser = (thread: EnvironmentThreadShell, now: string): boolean =>
  !effectiveSnoozed(thread, { now }) && threadAsks(thread);

/**
 * What the bar over an open thread says of it, in the words of the thread list. Being open makes
 * the thread seen, so unlike a row it goes on naming how the last run ended. Null when there is
 * nothing to name: no run yet, or one that was stopped.
 */
export function openThreadStatus(
  thread: EnvironmentThreadShell,
  connectionPhase: EnvironmentThreadShell["connectionPhase"],
): Exclude<ThreadListStatus, "ready"> | "needs-user" | "done" | null {
  if (connectionPhaseStatus(connectionPhase) === "offline") return "offline";
  if (threadAsks(thread)) return "needs-user";
  const status = resolveThreadListStatus(thread);
  if (status !== "ready") return status;
  return thread.latestRun?.status === "completed" && thread.source.latestRunQuiet !== true
    ? "done"
    : null;
}

/** Whether a room member asks for something the user did not put off. Its tone leaves out plans. */
export const seatNeedsUser = (seat: RoomCardSeat, now: string): boolean =>
  seat.thread === null
    ? seat.tone === "attention"
    : !effectiveSnoozed(seat.thread, { now }) &&
      (threadAsks(seat.thread) || (!!seat.hasActiveChildren && seat.tone === "attention"));
