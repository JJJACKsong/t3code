import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  activeProposedPlan,
  applyHomeAnswers,
  homeActiveRequest,
  type HomeActiveRequest,
  type HomeAnswer,
  type HomeOverview,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import { createRequestGate, type RequestAvailability } from "@t3tools/client-runtime/request-gate";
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
import { useState, useSyncExternalStore } from "react";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { readEnvironmentScope } from "../../../state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  threadEnvironment,
  unconfirmedEnvironmentAtom,
} from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { composerDraftsAtom } from "../../../state/use-composer-drafts";
import {
  collectAnsweredRequestDrafts,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";

/** Requests answerable on the page. Each keeps its thread loaded, so the rest only open theirs. */
const ANSWERABLE = 3;

// Outlives the page: a tab switch while a decision is on its way must not allow a second one.
const gate = createRequestGate();

type LoadKey = readonly [EnvironmentId, ThreadId, boolean];
export interface LoadedHomeRequest {
  readonly loaded: boolean;
  readonly request: HomeActiveRequest | null;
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
    (get): ReadonlyMap<string, LoadedHomeRequest> =>
      new Map(
        threads.map(({ thread, plan }) => {
          const pending = get(environmentThreadDetails.pendingRequestsAtom(thread));
          return [
            `${thread.environmentId}:${thread.threadId}`,
            {
              loaded: pending !== null,
              request: homeActiveRequest({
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

function availability(request: HomeActiveRequest): RequestAvailability {
  const { thread } = request;
  const read = appAtomRegistry;
  if (
    read.get(environmentPresentations.connectionPhaseAtom(thread.environmentId)) !== "connected" ||
    read.get(unconfirmedEnvironmentAtom(thread.environmentId)) ||
    read.get(environmentThreadDetails.statusAtom(thread)) !== "live" ||
    !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
  ) {
    return "offline";
  }
  if (request.kind === "plan") {
    const projection = Option.getOrUndefined(
      read.get(environmentThreadDetails.stateAtom(thread)).data,
    );
    if (projection === undefined) return "offline";
    return activeProposedPlan(projection)?.planId === request.plan.planId ? "live" : "resolved";
  }
  const pending = read.get(environmentThreadDetails.pendingRequestsAtom(thread));
  if (pending === null) return "offline";
  const current =
    request.kind === "approval"
      ? pending.approvals.find((item) => item.requestId === request.approval.requestId)
      : pending.userInputs.find((item) => item.requestId === request.question.requestId);
  if (current === undefined) return "resolved";
  return current.responseCapability === "not_resumable" ? "offline" : "live";
}

/**
 * The requests behind the first waiting entries, and the ways to answer them. Every answer goes to
 * the thread and machine the request itself names, whatever the page shows by then.
 */
export function useHomeRequests(overview: HomeOverview) {
  const [answers, setAnswers] = useState<ReadonlyMap<string, HomeAnswer>>(() => new Map());
  // The message each thread showed when the user let it go on; the next one replaces the note.
  const [nods, setNods] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  const waitingKeys = new Set(overview.waiting.map((entry) => entry.key));
  if ([...answers.keys()].some((key) => !waitingKeys.has(key))) {
    setAnswers(new Map([...answers].filter(([key]) => waitingKeys.has(key))));
  }

  const loadable = overview.waiting.filter((entry) => entry.thread !== null);
  const loading = [
    ...loadable.filter((entry) => answers.has(entry.key)),
    ...loadable.filter((entry) => !answers.has(entry.key)).slice(0, ANSWERABLE),
  ];
  const requests = useAtomValue(
    homeRequestsAtom(
      JSON.stringify(
        loading.map((entry) => [entry.environmentId, entry.threadId, entry.request === "plan"]),
      ),
    ),
  );
  const states = useSyncExternalStore(gate.subscribe, gate.snapshot);

  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  const setInteractionMode = useAtomCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });

  const submit = async (
    entry: HomeWaitingEntry,
    request: HomeActiveRequest,
    resumes: boolean,
    send: () => Promise<{ readonly _tag: "Success" | "Failure" }>,
  ) => {
    const result = await gate.submit(request.key, () => availability(request), send);
    if (result === "sent" || result === "resolved") {
      setAnswers((current) =>
        new Map(current).set(entry.key, {
          requestKey: request.key,
          request: entry.request,
          resumes: result === "sent" && resumes,
        }),
      );
    }
    if (result === "sent" && resumes) {
      setNods((current) =>
        new Map(current).set(entry.key, entry.thread?.source.latestVisibleMessage?.id ?? null),
      );
    }
    return result;
  };

  const decide = (
    entry: HomeWaitingEntry,
    request: Extract<HomeActiveRequest, { kind: "approval" }>,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) =>
    submit(entry, request, decision === "accept" || feedback !== undefined, () =>
      respondToApproval({
        environmentId: request.thread.environmentId,
        input: {
          threadId: request.thread.threadId,
          requestId: request.approval.requestId,
          decision,
          ...(feedback === undefined ? {} : { feedback }),
        },
      }),
    );

  /** Sends the drafted answers; null while a question still needs one. */
  const answer = (
    entry: HomeWaitingEntry,
    request: Extract<HomeActiveRequest, { kind: "question" }>,
  ) => {
    const { environmentId, threadId } = request.thread;
    const { question } = request;
    const drafts =
      appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[
        userInputDraftKey(environmentId, threadId, question.requestId)
      ] ?? {};
    const built = buildPendingUserInputAnswers(
      question.questions,
      seedUserInputDraftAnswers(question.questions, drafts),
    );
    if (built === null) return null;
    const pick =
      appAtomRegistry.get(composerDraftsAtom)[scopedThreadKey(environmentId, threadId)]
        ?.modelSelection;
    return submit(entry, request, true, async () => {
      const result = await respondToUserInput({
        environmentId,
        input: {
          threadId,
          requestId: question.requestId,
          answers: built,
          ...questionAnswerModel(question, entry.thread?.modelSelection, pick),
        },
      });
      if (result._tag === "Success") {
        collectAnsweredRequestDrafts(environmentId, threadId, question.requestId);
      }
      return result;
    });
  };

  const dismiss = (
    entry: HomeWaitingEntry,
    request: Extract<HomeActiveRequest, { kind: "question" }>,
  ) =>
    submit(entry, request, true, () =>
      dismissUserInput({
        environmentId: request.thread.environmentId,
        input: { threadId: request.thread.threadId, requestId: request.question.requestId },
      }),
    );

  /** Without `reply` the agent carries out its plan; with one it plans again. */
  const answerPlan = (
    entry: HomeWaitingEntry,
    request: Extract<HomeActiveRequest, { kind: "plan" }>,
    reply?: string,
  ) => {
    const { environmentId, threadId } = request.thread;
    const { thread } = entry;
    if (thread === null) return null;
    const setMode = (interactionMode: ProviderInteractionMode) =>
      setInteractionMode({ environmentId, input: { threadId, interactionMode } });
    return submit(entry, request, true, async () => {
      if (reply === undefined) {
        const mode = await setMode("default");
        if (mode._tag === "Failure") return mode;
      }
      const result = await startTurn({
        environmentId,
        input: {
          threadId,
          message: {
            messageId: MessageId.make(uuidv4()),
            role: "user",
            text: reply ?? `${PLAN_IMPLEMENTATION_PROMPT_PREFIX}${request.plan.markdown.trim()}`,
            attachments: [],
          },
          runtimeMode: thread.runtimeMode,
          interactionMode: reply === undefined ? "default" : "plan",
          creationSource: "mobile",
          ...(reply === undefined
            ? { sourceProposedPlan: { threadId, planId: request.plan.planId } }
            : {}),
        },
      });
      // Left in the default mode the plan would no longer read as waiting for an answer.
      if (result._tag === "Failure" && reply === undefined) await setMode("plan");
      return result;
    });
  };

  const activeKeys = new Map(
    [...requests].flatMap(([key, { request }]) => (request ? [[key, request.key] as const] : [])),
  );
  return {
    overview: applyHomeAnswers(overview, answers, activeKeys),
    nods,
    requests,
    states,
    decide,
    answer,
    dismiss,
    answerPlan,
  };
}

export type HomeRequests = ReturnType<typeof useHomeRequests>;
