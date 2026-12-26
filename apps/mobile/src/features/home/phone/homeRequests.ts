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
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../lib/scopedEntities";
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
import { composerDraftsAtom } from "../../../state/use-composer-drafts";
import {
  collectAnsweredRequestDrafts,
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import {
  homeReplyKey,
  recordSentHomeReply,
  storeHomeReply,
  takeSentHomeReply,
} from "./homeReplies";

/**
 * Whether something still waits is only ever read from its machine. This client knows what is on
 * its way and what the user typed.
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
  if (!homeRequestWaits(ref, state)) return "resolved";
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
    /** The typed texts that go out, by the key they are stored under. */
    readonly typed?: ReadonlyArray<readonly [key: string, text: string]>;
    readonly send: () => Promise<SendResult>;
    readonly onSent?: () => void;
  },
): Promise<HomeSendOutcome> {
  const { key } = request;
  const { typed = [] } = options;
  const standing = () => read(homeStandingAtom(request));
  // A plan put away waits again once that is undone.
  if (gate.snapshot().get(key) === "sent" && standing() !== "resolved") {
    gate.retain(new Set([...gate.snapshot().keys()].filter((other) => other !== key)));
  }
  return new Promise((resolve) => {
    void gate
      .submit(key, standing, async () => {
        appAtomRegistry.update(homeSendingAtom, (all) => new Map(all).set(entry.key, request));
        const landing = followLanding(entry, request);
        try {
          for (const [reply, text] of typed) recordSentHomeReply(reply, text);
          const result = await options.send();
          if (result._tag === "Failure") return result;
          options.onSent?.();
          for (const [reply, text] of typed) takeSentHomeReply(reply, text);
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
    typed: feedback === undefined ? [] : [[typedReplyKey(request, null), feedback]],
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
    typed: question.questions.flatMap(({ id }) => {
      const text = drafts[id]?.customAnswer;
      return text ? [[typedReplyKey(request, id), text] as const] : [];
    }),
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
    onSent: () => collectAnsweredRequestDrafts(environmentId, threadId, question.requestId),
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

/** Takes a plan off the page without an answer. */
export function putHomePlanAway(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "plan" }>,
  settleThread: (thread: NonNullable<HomeWaitingEntry["thread"]>) => Promise<boolean>,
) {
  const { thread } = entry;
  if (thread === null) return null;
  return submit(entry, request, {
    resumes: false,
    send: async () => ({ _tag: (await settleThread(thread)) ? "Success" : "Failure" }),
  });
}

/** What the user can answer with their own words. A plan is answered in its conversation. */
export type HomeTypedRequest = Exclude<HomeActiveRequest, { kind: "plan" }>;

const typedReplyKey = (request: HomeTypedRequest, questionId: string | null) =>
  homeReplyKey(homeRequestRef(request), questionId);

/** The text the sheet shows for a request, and where to store it. */
export function typedHomeReply(request: HomeTypedRequest, questionId: string | null) {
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
