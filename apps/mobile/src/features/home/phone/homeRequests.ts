import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  activeProposedPlan,
  homeApprovalChoices,
  homeOpenRequests,
  homeRequest,
  homeRequestContent,
  homeRequestRef,
  type HomeActiveRequest,
  type HomeRequestRef,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import { createRequestGate, type RequestAvailability } from "@t3tools/client-runtime/request-gate";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  buildPendingUserInputAnswers,
  resolvePendingUserInputAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  questionAnswerModel,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { serverEnvironment } from "../../../state/server";
import { readEnvironmentScope } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
  unconfirmedEnvironmentAtom,
} from "../../../state/threads";
import {
  questionAttachmentDraftKey,
  questionAttachmentPreparationAtom,
} from "../../../state/question-attachments";
import {
  clearComposerDraft,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  keepComposerDraftAdditions,
} from "../../../state/use-composer-drafts";
import {
  readAnswerAttachments,
  readUserInputDrafts,
  sendUserInputAnswers,
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import {
  homeReplyKey,
  readHomeReply,
  recordSentHomeReply,
  storeHomeReply,
  takeSentHomeReply,
} from "./homeReplies";
import { sendAsMessage } from "./sendAsMessage";

/**
 * Whether something still waits is only ever read from its machine. This client knows what is on
 * its way and what the user typed.
 */

export type Read = <A>(atom: Atom.Atom<A>) => A;
type SendResult = { readonly _tag: "Success" | "Failure" };
/** A request that can be answered in the user's own words. */
export type AskedInWords = Exclude<HomeActiveRequest, { kind: "plan" }>;
export type HomeSendOutcome = "busy" | "sent" | "offline" | "resolved" | "failed";

/** How long an accepted answer may take to show on its machine before it counts as failed. */
const LANDING_MS = 15_000;
/** The list hears of an answer a moment after the thread does. */
const LIST_LAG_MS = 2_000;

export const read: Read = (atom) => appAtomRegistry.get(atom);

/** Null unless the machine is connected and has confirmed the thread and its row in the list. */
export function liveThread(get: Read, thread: ScopedThreadRef) {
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
  return { pending, projection };
}

const mayAnswer = (thread: ScopedThreadRef) =>
  liveThread(read, thread) !== null &&
  readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);

function standingOf(get: Read, ref: HomeRequestRef): RequestAvailability {
  const { thread } = ref;
  const state = liveThread(get, thread);
  if (state === null) return "offline";
  if (ref.kind === "plan") {
    if (activeProposedPlan(state.projection)?.planId !== ref.id) return "resolved";
    return get(serverEnvironment.configValueAtom(thread.environmentId))?.environment.capabilities
      .planImplement === true &&
      readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
      ? "live"
      : "offline";
  }
  const asked = [...state.pending.approvals, ...state.pending.userInputs].find(
    (item) => item.requestId === ref.id,
  );
  if (asked === undefined) return "resolved";
  return asked.responseCapability === "not_resumable" ||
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
export const homeRequestsOf = (
  entries: ReadonlyArray<Pick<HomeWaitingEntry, "environmentId" | "threadId" | "request">>,
) =>
  homeRequestsAtom(
    JSON.stringify(
      entries.map((entry) => [entry.environmentId, entry.threadId, entry.request === "plan"]),
    ),
  );

type ChangedKey = readonly [
  Pick<HomeWaitingEntry, "environmentId" | "threadId" | "request">,
  thread: string,
  request: string,
  content: string,
];
const changedAtoms = Atom.family((key: string) => {
  const [entry, thread, request, content] = JSON.parse(key) as ChangedKey;
  const open = homeRequestsOf([entry]);
  return Atom.make((get) => {
    const now = get(open)
      .get(thread)
      ?.requests.find((item) => item.key === request);
    return now !== undefined && homeRequestContent(now) !== content;
  }).pipe(Atom.withLabel("mobile:home-request-changed"));
});
/** Whether the request asks something else by now than it did when it was shown. */
export const homeChangedAtom = (entry: HomeWaitingEntry, request: HomeActiveRequest) => {
  const { environmentId, threadId } = entry;
  const key: ChangedKey = [
    { environmentId, threadId, request: entry.request },
    entry.key,
    request.key,
    homeRequestContent(request),
  ];
  return changedAtoms(JSON.stringify(key));
};

export const answerDraftKey = ({ thread, id }: HomeRequestRef) =>
  userInputDraftKey(thread.environmentId, thread.threadId, id);

// These outlive the page: a tab switch while a decision is on its way must not allow another.
const gate = createRequestGate();
export const homeSends = { subscribe: gate.subscribe, snapshot: gate.snapshot };
export const homeSendStatesAtom = Atom.make((get) => {
  get.addFinalizer(gate.subscribe(() => get.setSelf(gate.snapshot())));
  return gate.snapshot();
}).pipe(Atom.withLabel("mobile:home-send-states"));
/** The request each entry's card keeps showing while an answer to it is on its way. */
export const homeSendingAtom = Atom.make<ReadonlyMap<string, HomeActiveRequest>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:home-sending"),
);
/** When the user let each thread go on. */
export const homeNodsAtom = Atom.make<ReadonlyMap<string, number>>(new Map()).pipe(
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
  /** What the list has the thread wait for; null once it waits for nothing. */
  const listed = (get: Read) => {
    const shell = get(environmentThreadShells.threadShellAtom(entry));
    const asks = shell === null ? null : homeRequest(shell);
    return asks === null
      ? null
      : JSON.stringify([
          asks,
          shell?.source.pendingRuntimeRequest?.id,
          shell?.pendingSubagentRequest,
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
    const now = listed(get);
    return others || now === null || now !== before ? "listed" : "taken";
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
    /** Goes out as well when the agent that asked has stopped; the machine decides. */
    readonly evenStopped?: boolean;
    /** The typed texts that go out, by the key they are stored under. */
    readonly typed?: ReadonlyArray<readonly [key: string, text: string]>;
    readonly send: () => Promise<SendResult>;
  },
): Promise<HomeSendOutcome> {
  const { key } = request;
  const { typed = [] } = options;
  const standing = () => {
    const now = read(homeStandingAtom(request));
    return now === "offline" && options.evenStopped === true && mayAnswer(request.thread)
      ? "live"
      : now;
  };
  return new Promise((resolve) => {
    void gate
      .submit(key, standing, async () => {
        appAtomRegistry.update(homeSendingAtom, (all) => new Map(all).set(entry.key, request));
        const landing = followLanding(entry, request);
        try {
          for (const [reply, text] of typed) recordSentHomeReply(reply, text);
          const result = await options.send();
          if (result._tag === "Failure") return result;
          for (const [reply, text] of typed) takeSentHomeReply(reply, text);
          if (options.resumes) {
            const now = Date.now();
            appAtomRegistry.update(homeNodsAtom, (all) => new Map(all).set(entry.key, now));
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
    resumes: (decision !== "decline" && decision !== "cancel") || feedback !== undefined,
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
  const drafts = readUserInputDrafts(request.thread, question);
  const answers = buildPendingUserInputAnswers(question.questions, drafts);
  const attachments = readAnswerAttachments(request.thread, question);
  if (answers === null || attachments === null) return null;
  const pick = read(composerDraftsAtom)[scopedThreadKey(environmentId, threadId)]?.modelSelection;
  return submit(entry, request, {
    resumes: true,
    typed: question.questions.flatMap(({ id }) => {
      const text = drafts[id]?.customAnswer;
      return text ? [[typedReplyKey(request, id), text] as const] : [];
    }),
    send: () =>
      sendUserInputAnswers({ ...request.thread, requestId: question.requestId }, answers, () =>
        run(threadEnvironment.respondToUserInput, {
          environmentId,
          input: {
            threadId,
            requestId: question.requestId,
            answers,
            ...questionAnswerModel(question, entry.thread?.modelSelection, pick),
            ...attachments,
          },
        }),
      ),
  });
}

/** The question of several that its card shows. Forgotten once no card does. */
export const questionStepAtom = Atom.family((_requestKey: string) => Atom.make(0));

/** On to the next question, or off with all the answers; back to the first one still open. */
export function advanceHomeQuestions(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "question" }>,
): Promise<HomeSendOutcome> | null {
  const { questions } = request.question;
  const stepAtom = questionStepAtom(request.key);
  const step = read(stepAtom);
  if (step < questions.length - 1) {
    appAtomRegistry.set(stepAtom, step + 1);
    return null;
  }
  const sent = answerHomeQuestions(entry, request);
  if (sent !== null) return sent;
  const drafts = readUserInputDrafts(request.thread, request.question);
  const open = questions.findIndex(
    (question) =>
      question.required !== false &&
      resolvePendingUserInputAnswer(question, drafts[question.id]) === null,
  );
  appAtomRegistry.set(stepAtom, Math.max(0, open));
  return null;
}

/**
 * Refuses one request that takes no words, and only once that arrived sends what was typed for it
 * to its thread as an ordinary message.
 */
function declineThenSay(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "approval" }>,
  decision: "decline" | "cancel",
): Promise<HomeSendOutcome> {
  const { environmentId, threadId } = request.thread;
  const key = typedReplyKey(request, null);
  const words = getComposerDraftSnapshot(key);
  return submit(entry, request, {
    resumes: true,
    send: async () => {
      const result = await run(threadEnvironment.respondToApproval, {
        environmentId,
        input: { threadId, requestId: request.approval.requestId, decision },
      });
      if (result._tag === "Success" && entry.thread !== null) {
        const saved = sendAsMessage(entry.thread, words);
        if (!keepComposerDraftAdditions(key, words))
          clearComposerDraft(key, { deferAttachmentCleanup: true });
        await saved;
      }
      return result;
    },
  });
}

export type TypedReplyOutcome =
  | HomeSendOutcome
  /** It asks something else by now, which the words were not written for. */
  | "changed"
  /** Kept, and the card went on to another question that has to be answered first. */
  | "next"
  | "takes only words"
  | "too many attachments"
  | "still uploading";

/** Sends what was typed for one request, or for one question of it, to that and nothing else. */
export async function sendTypedReply(
  entry: HomeWaitingEntry,
  request: AskedInWords,
  questionId: string | null,
): Promise<TypedReplyOutcome> {
  const standing = read(homeStandingAtom(request));
  if (standing === "resolved") return "resolved";
  if (standing === "live" && read(homeChangedAtom(entry, request))) return "changed";
  const draft = getComposerDraftSnapshot(typedReplyKey(request, questionId));
  if (draft.attachments.some((attachment) => !attachment.uploadedAttachmentId)) {
    return "still uploading";
  }
  if (request.kind === "approval") {
    const { decline, takesFeedback } = homeApprovalChoices(request.approval);
    if (decline === null) return "resolved";
    if (!takesFeedback) return declineThenSay(entry, request, decline);
    return draft.attachments.length > 0 || draft.context !== undefined
      ? "takes only words"
      : decideHomeRequest(entry, request, "decline", draft.text);
  }
  if (draft.context !== undefined) return "takes only words";
  const { questions, requestId } = request.question;
  const { environmentId, threadId } = request.thread;
  const step = questions.findIndex(({ id }) => id === questionId);
  if (step < 0) return "resolved";
  const preparing = read(questionAttachmentPreparationAtom);
  const files = questions.map(({ id }) => {
    const key = questionAttachmentDraftKey(environmentId, threadId, requestId, id);
    const { attachments } = getComposerDraftSnapshot(key);
    const ready =
      !preparing[key] && attachments.every((attachment) => attachment.uploadedAttachmentId);
    return { count: attachments.length, ready };
  });
  if (files.reduce((sum, { count }) => sum + count, 0) > PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
    return "too many attachments";
  mirrorHomeReply(homeRequestRef(request), questionId, draft.text);
  const unready = files.findIndex(({ ready }) => !ready);
  if (step === questions.length - 1 && unready >= 0) {
    appAtomRegistry.set(questionStepAtom(request.key), unready);
    return "still uploading";
  }
  appAtomRegistry.set(questionStepAtom(request.key), step);
  return (await advanceHomeQuestions(entry, request)) ?? "next";
}

export function dismissHomeQuestions(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "question" }>,
) {
  const { environmentId, threadId } = request.thread;
  return submit(entry, request, {
    resumes: true,
    evenStopped: true,
    send: () =>
      run(threadEnvironment.dismissUserInput, {
        environmentId,
        input: { threadId, requestId: request.question.requestId },
      }),
  });
}

/** Starts the plan; the machine takes it once, and only while nothing newer replaced it. */
export function confirmHomePlan(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "plan" }>,
) {
  const { environmentId, threadId } = request.thread;
  return submit(entry, request, {
    resumes: true,
    send: () =>
      run(threadEnvironment.implementPlan, {
        environmentId,
        input: { threadId, planId: request.plan.planId, creationSource: "mobile" },
      }),
  });
}

/** Every way to answer a request, wherever its card is. */
export const homeAnswers = {
  decide: decideHomeRequest,
  advance: advanceHomeQuestions,
  say: sendTypedReply,
  dismiss: dismissHomeQuestions,
  confirmPlan: confirmHomePlan,
};

const typedReplyKey = (request: HomeActiveRequest, questionId: string | null) =>
  homeReplyKey(homeRequestRef(request), questionId);

/** Gives a question the text that is stored for it, for as long as it waits. */
export function mirrorHomeReply(ref: HomeRequestRef, questionId: string | null, text: string) {
  if (ref.kind !== "question" || questionId === null) return;
  const question = read(environmentThreadDetails.pendingRequestsAtom(ref.thread))
    ?.userInputs.find((item) => item.requestId === ref.id)
    ?.questions.find((item) => item.id === questionId);
  const key = answerDraftKey(ref);
  const held = read(userInputDraftsByRequestKeyAtom)[key]?.[questionId]?.customAnswer ?? "";
  if (question !== undefined && held !== text) setUserInputDraftCustomAnswer(key, question, text);
}

/** The text the sheet shows for a request, and where to store it. */
export function typedHomeReply(request: HomeActiveRequest, questionId: string | null) {
  const key = typedReplyKey(request, questionId);
  return {
    key,
    store: (text: string) => {
      storeHomeReply(key, text);
      mirrorHomeReply(homeRequestRef(request), questionId, text);
    },
  };
}

/** Lets the text that a question holds already be written on where its reply is typed. */
export function openTypedReply(request: AskedInWords, questionId: string | null): string {
  const { key, store } = typedHomeReply(request, questionId);
  if (request.kind === "question" && questionId !== null && readHomeReply(key) === "") {
    const held = readUserInputDrafts(request.thread, request.question)[questionId]?.customAnswer;
    if (held) store(held);
  }
  return key;
}
