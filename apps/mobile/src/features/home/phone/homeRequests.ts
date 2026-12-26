import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  activeProposedPlan,
  homeOpenRequests,
  homeRequest,
  homeRequestRef,
  homeRequestWaits,
  type HomeActiveRequest,
  type HomeRequestRef,
  type HomeThreadState,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import { createRequestGate, type RequestAvailability } from "@t3tools/client-runtime/request-gate";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import {
  questionAnswerModel,
  seedUserInputDraftAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { MessageId, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  ProviderApprovalDecision,
  ProviderInteractionMode,
} from "@t3tools/contracts/providerPolicy";
import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "@t3tools/shared/proposedPlanText";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { readEnvironmentScope } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
  unconfirmedEnvironmentAtom,
} from "../../../state/threads";
import { composerDraftsAtom, flushComposerDrafts } from "../../../state/use-composer-drafts";
import {
  collectAnsweredRequestDrafts,
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import {
  homeReplyKey,
  homeUnfinishedApprovalsAtom,
  storeHomeReply,
  takeSentHomeReply,
} from "./homeReplies";

/**
 * Whether something still waits is only ever read from its machine. This client knows what is on
 * its way, what the user typed, and which approval of a plan it could not finish.
 */

export type Read = <A>(atom: Atom.Atom<A>) => A;
type SendResult = { readonly _tag: "Success" | "Failure" };
export type HomeSendOutcome = "busy" | "sent" | "offline" | "resolved" | "failed";

/** How long an accepted answer may take to show on its machine before it counts as failed. */
const LANDING_MS = 15_000;
/** The list hears of an answer a moment after the thread does. */
const LIST_LAG_MS = 2_000;

export const read: Read = (atom) => appAtomRegistry.get(atom);

/** Null unless the machine is connected and has confirmed the thread and its row in the list. */
export function liveThread(get: Read, thread: ScopedThreadRef): HomeThreadState | null {
  if (
    get(environmentPresentations.connectionPhaseAtom(thread.environmentId)) !== "connected" ||
    get(unconfirmedEnvironmentAtom(thread.environmentId)) ||
    get(environmentShell.statusAtom(thread.environmentId)) !== "live" ||
    get(environmentThreadDetails.statusAtom(thread)) !== "live"
  ) {
    return null;
  }
  const pending = get(environmentThreadDetails.pendingRequestsAtom(thread));
  const projection = Option.getOrNull(get(environmentThreadDetails.stateAtom(thread)).data);
  if (pending === null || projection === null) return null;
  return { pending, projection, shell: get(environmentThreadShells.threadShellAtom(thread)) };
}

function standingOf(get: Read, ref: HomeRequestRef): RequestAvailability {
  const { thread } = ref;
  const state = liveThread(get, thread);
  if (state === null) return "offline";
  const approving = get(homeUnfinishedApprovalsAtom).has(
    scopedThreadKey(thread.environmentId, thread.threadId),
  );
  if (!homeRequestWaits(ref, state, approving)) return "resolved";
  const asked = [...state.pending.approvals, ...state.pending.userInputs].find(
    (item) => item.requestId === ref.id,
  );
  return asked?.responseCapability === "not_resumable" ||
    !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
    ? "offline"
    : "live";
}

export const refKey = ({ kind, thread, id }: HomeRequestRef) =>
  JSON.stringify([thread.environmentId, thread.threadId, kind, id]);
const standingAtoms = Atom.family((key: string) => {
  const [environmentId, threadId, kind, id] = JSON.parse(key) as [
    EnvironmentId,
    ThreadId,
    HomeRequestRef["kind"],
    string,
  ];
  const ref = { kind, thread: scopeThreadRef(environmentId, threadId), id };
  return Atom.make((get) => standingOf(get, ref)).pipe(Atom.withLabel("mobile:home-standing"));
});
export const homeStandingAtom = (request: HomeActiveRequest) =>
  standingAtoms(refKey(homeRequestRef(request)));

type LoadKey = readonly [EnvironmentId, ThreadId, boolean];
export interface LoadedHomeRequests {
  readonly loaded: boolean;
  readonly requests: ReadonlyArray<HomeActiveRequest>;
}

const planOf = (thread: ScopedThreadRef) =>
  Atom.make((get) => {
    const projection = Option.getOrUndefined(get(environmentThreadDetails.stateAtom(thread)).data);
    return projection ? activeProposedPlan(projection) : null;
  });

const homeRequestsAtom = Atom.family((key: string) => {
  const threads = (JSON.parse(key) as ReadonlyArray<LoadKey>).map(
    ([environmentId, threadId, plan]) => {
      const thread = scopeThreadRef(environmentId, threadId);
      return { thread, plan: plan ? planOf(thread) : null };
    },
  );
  return Atom.make(
    (get): ReadonlyMap<string, LoadedHomeRequests> =>
      new Map(
        threads.map(({ thread, plan }) => {
          const pending = get(environmentThreadDetails.pendingRequestsAtom(thread));
          return [
            scopedThreadKey(thread.environmentId, thread.threadId),
            {
              loaded: pending !== null,
              requests: homeOpenRequests({
                thread,
                pending,
                children: get(childThreadApprovalsAtom(thread)),
                plan: plan === null ? null : get(plan),
              }),
            },
          ] as const;
        }),
      ),
  ).pipe(Atom.withLabel("mobile:home-requests"));
});

/** What the entries ask, in the order their cards go through it. Keeps their threads loaded. */
export const homeRequestsOf = (entries: ReadonlyArray<HomeWaitingEntry>) =>
  homeRequestsAtom(
    JSON.stringify(
      entries.map((entry) => [entry.environmentId, entry.threadId, entry.request === "plan"]),
    ),
  );

export const answerDraftKey = ({ thread, id }: HomeRequestRef) =>
  userInputDraftKey(thread.environmentId, thread.threadId, id);

// These outlive the page: a tab switch while a decision is on its way must not allow another.
const gate = createRequestGate();
export const homeSends = { subscribe: gate.subscribe, snapshot: gate.snapshot };
/** The request each entry's card keeps showing while an answer to it is on its way. */
export const homeSendingAtom = Atom.make<ReadonlyMap<string, HomeActiveRequest>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:home-sending"),
);
/** The message each thread showed when the user let it go on; the next one replaces the note. */
export const homeNodsAtom = Atom.make<ReadonlyMap<string, string | null>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:home-nods"),
);
/** The request whose reply is open in the sheet, where its text stays whatever happens to it. */
export const shownRequestAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);

export function showHomeReply(request: HomeActiveRequest | null): void {
  appAtomRegistry.set(shownRequestAtom, request === null ? null : refKey(homeRequestRef(request)));
}

export const run = <W, A, E>(command: AtomCommand<W, A, E>, input: W) =>
  runAtomCommand(appAtomRegistry, command, input, {
    label: command.label,
    reportFailure: false,
    reportDefect: true,
  });

/** Whether the machine shows that it took the answer. Follows the thread until released. */
function followLanding(entry: HomeWaitingEntry, request: HomeActiveRequest) {
  const listed = (get: Read) => {
    const shell = get(environmentThreadShells.threadShellAtom(entry));
    return shell === null
      ? ""
      : JSON.stringify([
          homeRequest(shell),
          shell.settledOverride,
          shell.source.pendingRuntimeRequest?.id,
          shell.pendingSubagentRequest,
        ]);
  };
  const before = listed(read);
  const standing = homeStandingAtom(request);
  const open = homeRequestsOf([entry]);
  const progress = Atom.make((get): "waits" | "taken" | "listed" => {
    const others = get(open)
      .get(entry.key)
      ?.requests.some((item) => item.key !== request.key);
    if (get(standing) !== "resolved") return "waits";
    return others || listed(get) !== before ? "listed" : "taken";
  });
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const stops = [appAtomRegistry.mount(progress)];
  return {
    landed: () =>
      new Promise<SendResult>((resolve) => {
        const after = (delay: number) =>
          timers.add(
            setTimeout(
              () => resolve({ _tag: read(progress) === "waits" ? "Failure" : "Success" }),
              delay,
            ),
          );
        after(LANDING_MS);
        const check = (state: "waits" | "taken" | "listed") => {
          if (state === "listed") resolve({ _tag: "Success" });
          else if (state === "taken") after(LIST_LAG_MS);
        };
        stops.push(appAtomRegistry.subscribe(progress, check, { immediate: true }));
      }),
    release: () => {
      for (const timer of timers) clearTimeout(timer);
      for (const stop of stops) stop();
    },
  };
}

/**
 * Sends an answer to the request it was given to, in the thread and on the machine that request
 * names, whatever the page shows by then. Resolves as soon as the machine accepted it; the card
 * goes on saying that it is being sent until the machine shows it.
 */
function submit(
  entry: HomeWaitingEntry,
  request: HomeActiveRequest,
  options: {
    readonly resumes: boolean;
    readonly send: () => Promise<SendResult>;
    readonly onSent?: () => void;
  },
): Promise<HomeSendOutcome> {
  const { key } = request;
  const standing = () => read(homeStandingAtom(request));
  // A plan can wait again after a reply to it, for instance when the user stops the agent.
  if (gate.snapshot().get(key) === "sent" && standing() !== "resolved") {
    gate.retain(new Set([...gate.snapshot().keys()].filter((other) => other !== key)));
  }
  return new Promise((resolve) => {
    void gate
      .submit(key, standing, async () => {
        appAtomRegistry.update(homeSendingAtom, (all) => new Map(all).set(entry.key, request));
        const landing = followLanding(entry, request);
        try {
          const result = await options.send();
          if (result._tag === "Failure") return result;
          options.onSent?.();
          if (options.resumes) {
            const said = entry.thread?.source.latestVisibleMessage?.id ?? null;
            appAtomRegistry.update(homeNodsAtom, (all) => new Map(all).set(entry.key, said));
          }
          resolve("sent");
          return await landing.landed();
        } finally {
          landing.release();
          appAtomRegistry.update(
            homeSendingAtom,
            (all) => new Map([...all].filter(([, item]) => item.key !== key)),
          );
        }
      })
      .then(resolve);
  });
}

export function decideHomeRequest(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "approval" }>,
  decision: ProviderApprovalDecision,
  feedback?: string,
) {
  const { environmentId, threadId } = request.thread;
  return submit(entry, request, {
    resumes: decision === "accept" || feedback !== undefined,
    send: () =>
      run(threadEnvironment.respondToApproval, {
        environmentId,
        input: {
          threadId,
          requestId: request.approval.requestId,
          decision,
          ...(feedback === undefined ? {} : { feedback: feedback.trim() }),
        },
      }),
    ...(feedback === undefined
      ? {}
      : { onSent: () => takeSentHomeReply(typedReplyKey(request, null), feedback) }),
  });
}

/** Sends the drafted answers; null while a question still needs one. */
export function answerHomeQuestions(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "question" }>,
) {
  const { environmentId, threadId } = request.thread;
  const { question } = request;
  const drafts = seedUserInputDraftAnswers(
    question.questions,
    read(userInputDraftsByRequestKeyAtom)[answerDraftKey(homeRequestRef(request))] ?? {},
  );
  const answers = buildPendingUserInputAnswers(question.questions, drafts);
  if (answers === null) return null;
  const pick = read(composerDraftsAtom)[scopedThreadKey(environmentId, threadId)]?.modelSelection;
  return submit(entry, request, {
    resumes: true,
    send: () =>
      run(threadEnvironment.respondToUserInput, {
        environmentId,
        input: {
          threadId,
          requestId: question.requestId,
          answers,
          ...questionAnswerModel(question, entry.thread?.modelSelection, pick),
        },
      }),
    onSent: () => {
      collectAnsweredRequestDrafts(environmentId, threadId, question.requestId);
      for (const { id } of question.questions) {
        takeSentHomeReply(typedReplyKey(request, id), drafts[id]?.customAnswer ?? "");
      }
    },
  });
}

export function dismissHomeQuestions(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "question" }>,
) {
  const { environmentId, threadId } = request.thread;
  return submit(entry, request, {
    resumes: true,
    send: () =>
      run(threadEnvironment.dismissUserInput, {
        environmentId,
        input: { threadId, requestId: request.question.requestId },
      }),
  });
}

type PlanRequest = Extract<HomeActiveRequest, { kind: "plan" }>;

export const setPlanMode = (
  { environmentId, threadId }: ScopedThreadRef,
  interactionMode: ProviderInteractionMode,
) =>
  run(threadEnvironment.setInteractionMode, {
    environmentId,
    input: { threadId, interactionMode },
  });

function startPlanTurn(
  { thread, plan: { planId } }: PlanRequest,
  runtimeMode: NonNullable<HomeWaitingEntry["thread"]>["runtimeMode"],
  text: string,
  approves: boolean,
) {
  const { environmentId, threadId } = thread;
  return run(threadEnvironment.startTurn, {
    environmentId,
    input: {
      threadId,
      message: { messageId: MessageId.make(uuidv4()), role: "user", text, attachments: [] },
      runtimeMode,
      interactionMode: approves ? "default" : "plan",
      creationSource: "mobile",
      ...(approves ? { sourceProposedPlan: { threadId, planId } } : {}),
    },
  });
}

/** Sends the agent back to plan. Never after another client took the thread out of plan mode. */
export function replyToHomePlan(entry: HomeWaitingEntry, request: PlanRequest, reply: string) {
  const { thread } = entry;
  if (thread === null) return null;
  const { environmentId, threadId } = request.thread;
  return submit(entry, request, {
    resumes: true,
    send: async () => {
      // An approval that did not finish may still hold the thread out of plan mode.
      if (read(homeUnfinishedApprovalsAtom).has(scopedThreadKey(environmentId, threadId))) {
        const mode = await setPlanMode(request.thread, "plan");
        if (mode._tag === "Failure") return mode;
      }
      return startPlanTurn(request, thread.runtimeMode, reply.trim(), false);
    },
    onSent: () => takeSentHomeReply(typedReplyKey(request, null), reply),
  });
}

/**
 * Lets the agent carry out its plan. It takes two commands, so the approval is stored until both
 * went through; `settleHomeReplies` puts plan mode back when only the first did.
 */
export function approveHomePlan(entry: HomeWaitingEntry, request: PlanRequest) {
  const { thread } = entry;
  if (thread === null) return null;
  const text = `${PLAN_IMPLEMENTATION_PROMPT_PREFIX}${request.plan.markdown.trim()}`;
  const approval = homeReplyKey({
    request: homeRequestRef(request),
    questionId: null,
    approval: true,
  });
  return submit(entry, request, {
    resumes: true,
    send: async () => {
      storeHomeReply(approval, request.plan.planId);
      // Only an app killed between the two commands needs the saved copy.
      await flushComposerDrafts().catch(() => {});
      const mode = await setPlanMode(request.thread, "default");
      return mode._tag === "Failure"
        ? mode
        : startPlanTurn(request, thread.runtimeMode, text, true);
    },
    onSent: () => storeHomeReply(approval, ""),
  });
}

/** Takes a plan off the page without an answer. */
export function putHomePlanAway(
  entry: HomeWaitingEntry,
  request: PlanRequest,
  settleThread: (thread: NonNullable<HomeWaitingEntry["thread"]>) => Promise<boolean>,
) {
  const { thread } = entry;
  if (thread === null) return null;
  return submit(entry, request, {
    resumes: false,
    send: async () => ({ _tag: (await settleThread(thread)) ? "Success" : "Failure" }),
  });
}

const typedReplyKey = (request: HomeActiveRequest, questionId: string | null) =>
  homeReplyKey({ request: homeRequestRef(request), questionId, approval: false });

/** The text the sheet shows for a request, and where to store it. */
export function typedHomeReply(request: HomeActiveRequest, questionId: string | null) {
  const key = typedReplyKey(request, questionId);
  return {
    key,
    store: (text: string) => {
      storeHomeReply(key, text);
      if (request.kind !== "question" || questionId === null) return;
      const question = request.question.questions.find((item) => item.id === questionId);
      if (question === undefined || read(homeStandingAtom(request)) === "resolved") return;
      setUserInputDraftCustomAnswer(answerDraftKey(homeRequestRef(request)), question, text);
    },
  };
}
