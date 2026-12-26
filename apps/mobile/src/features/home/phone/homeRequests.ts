import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  activeProposedPlan,
  homeOpenRequests,
  homeRequest,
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
  appendUnsentAnswers,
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
import { moveQuestionAttachmentsToThread } from "../../../state/question-attachment-preparation";
import { questionAttachmentDraftKey } from "../../../state/question-attachments";
import {
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  composerDraftsAtom,
  getComposerDraftSnapshot,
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
  recordSentHomeReply,
  returnToThreadDraft,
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
    /** The typed texts that go out, by the key they are stored under. */
    readonly typed?: ReadonlyArray<readonly [key: string, text: string]>;
    readonly send: () => Promise<SendResult>;
  },
): Promise<HomeSendOutcome> {
  const { key } = request;
  const { typed = [] } = options;
  const standing = () => read(homeStandingAtom(request));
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

/** Answers the question its card shows with what the conversation's message box holds. */
export async function answerFromMessageBox(
  entry: HomeWaitingEntry,
  request: Extract<HomeActiveRequest, { kind: "question" }>,
): Promise<"taken" | "failed" | "takes no text" | "too many attachments" | "still uploading"> {
  const { environmentId, threadId } = request.thread;
  const { questions, requestId } = request.question;
  const question = questions[Math.min(read(questionStepAtom(request.key)), questions.length - 1)];
  if (question === undefined || question.allowCustomAnswer === false) return "takes no text";
  const message = getComposerDraftSnapshot(scopedThreadKey(environmentId, threadId));
  const attachmentKey = questionAttachmentDraftKey(environmentId, threadId, requestId, question.id);
  const attached = questions.reduce(
    (count, { id }) =>
      count +
      getComposerDraftSnapshot(questionAttachmentDraftKey(environmentId, threadId, requestId, id))
        .attachments.length,
    0,
  );
  if (attached + message.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
    return "too many attachments";
  }
  if (message.attachments.some((attachment) => !attachment.uploadedAttachmentId)) {
    return "still uploading";
  }
  // The words are in one place at a time, so whoever settles the question moves them once.
  const draftKey = answerDraftKey(homeRequestRef(request));
  const written = readUserInputDrafts(request.thread, request.question)[question.id]?.customAnswer;
  setUserInputDraftCustomAnswer(
    draftKey,
    question,
    appendUnsentAnswers(written ?? "", [message.text.trim()]),
  );
  appendComposerDraftAttachments(attachmentKey, message.attachments);
  clearComposerDraftContent(scopedThreadKey(environmentId, threadId));
  const outcome = await advanceHomeQuestions(entry, request);
  if (outcome === null || outcome === "sent") return "taken";
  if (read(userInputDraftsByRequestKeyAtom)[draftKey]?.[question.id] !== undefined) {
    editAnswerInMessageBox(request, question.id);
  }
  return "failed";
}

/** Puts what the question holds into the message box, to be written on there. False without room. */
export function editAnswerInMessageBox(
  request: Extract<HomeActiveRequest, { kind: "question" }>,
  questionId: string,
): boolean {
  const { environmentId, threadId } = request.thread;
  const { questions, requestId } = request.question;
  const question = questions.find(({ id }) => id === questionId);
  if (question === undefined) return true;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const attachmentKey = questionAttachmentDraftKey(environmentId, threadId, requestId, questionId);
  if (!moveQuestionAttachmentsToThread(attachmentKey, threadKey)) return false;
  const written = readUserInputDrafts(request.thread, request.question)[questionId]?.customAnswer;
  if (written) {
    setUserInputDraftCustomAnswer(answerDraftKey(homeRequestRef(request)), question, "");
    returnToThreadDraft(request.thread, written);
  }
  return true;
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
  answer: answerHomeQuestions,
  dismiss: dismissHomeQuestions,
  confirmPlan: confirmHomePlan,
};

const typedReplyKey = (request: HomeActiveRequest, questionId: string | null) =>
  homeReplyKey(homeRequestRef(request), questionId);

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
