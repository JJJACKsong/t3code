import * as Dialog from "../components/ui/Dialog";
import { useMessages, msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import { useEnvironmentServerConfig } from "./entities";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
  questionAttachmentPreparationAtom,
} from "./question-attachments";
import {
  appendUnsentQuestionAttachments,
  moveQuestionAttachmentsToThread,
  resolveQuestionImagePreparations,
} from "./question-attachment-preparation";
import { scopedThreadKey } from "../lib/scopedEntities";
import {
  clearComposerDraft,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  questionAttachmentDraftsAtom,
  setComposerDraftText,
} from "./use-composer-drafts";
import {
  composerAttachmentUploadsAtom,
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
} from "./composer-attachment-uploads";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";

import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  RuntimeRequestId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  UserInputAttachments,
} from "@t3tools/contracts/providerPolicy";
import type { ServerConfig } from "@t3tools/contracts/server";
import {
  type PendingThreadRequests,
  type ThreadPendingUserInput,
  type ThreadUserInputAnswers,
  type ThreadUserInputQuestion,
  appendUnsentAnswers,
  displacedCustomAnswer,
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  questionAnswerModel,
  resolvedQuestionDraftKeys,
  seedUserInputDraftAnswers,
  tookSentAnswers,
  unsentCustomAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import * as Atom from "effect/reactivity/Atom";

import { serverEnvironment } from "./server";
import { environmentThreadDetails, threadEnvironment } from "./threads";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { appAtomRegistry } from "./atom-registry";
import { useSelectedThreadPendingRequests } from "./use-thread-detail";
import { useThreadSelection } from "./use-thread-selection";
import { useAtomCommand } from "./use-atom-command";
import { readEnvironmentScope } from "./session";

const EMPTY_PENDING_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };

export const userInputDraftsByRequestKeyAtom = Atom.make<
  Record<string, Record<string, PendingUserInputDraftAnswer>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:user-input-drafts"));

// Writes start from the suggested answer the user was looking at.
function seededDraft(
  drafts: Record<string, PendingUserInputDraftAnswer> | undefined,
  question: ThreadUserInputQuestion,
): PendingUserInputDraftAnswer | undefined {
  return seedUserInputDraftAnswers([question], drafts ?? {})[question.id];
}

/** Returns the typed answer text the option replaced, "" when none. */
function setUserInputDraftOption(
  requestKey: string,
  question: ThreadUserInputQuestion,
  value: string,
): string {
  const current = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  const draft = seededDraft(current[requestKey], question);
  const next = togglePendingUserInputOptionSelection(question, draft, value);
  appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {
    ...current,
    [requestKey]: { ...current[requestKey], [question.id]: next },
  });
  return displacedCustomAnswer(draft, next);
}

export function setUserInputDraftCustomAnswer(
  requestKey: string,
  question: ThreadUserInputQuestion,
  customAnswer: string,
): void {
  const current = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {
    ...current,
    [requestKey]: {
      ...current[requestKey],
      [question.id]: setPendingUserInputCustomAnswer(
        question,
        seededDraft(current[requestKey], question),
        customAnswer,
      ),
    },
  });
}

/** Drops a thread's answer and attachment drafts for every request outside `pendingRequestIds`. */
function pruneResolvedRequestDrafts(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  pendingRequestIds: ReadonlyArray<RuntimeRequestId>,
  unansweredRequestIds: ReadonlyArray<RuntimeRequestId> = [],
): void {
  const drafts = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  const prunedDrafts = pruneResolvedUserInputDrafts(
    drafts,
    environmentId,
    threadId,
    pendingRequestIds,
  );
  if (prunedDrafts !== drafts) appAtomRegistry.set(userInputDraftsByRequestKeyAtom, prunedDrafts);

  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const attachmentDrafts = appAtomRegistry.get(questionAttachmentDraftsAtom(prefix));
  const counts = { ...appAtomRegistry.get(questionAttachmentPreparationAtom) };
  let changed = false;
  const resolved = resolvedQuestionDraftKeys(
    new Set([...Object.keys(attachmentDrafts), ...Object.keys(counts)]),
    prefix,
    pendingRequestIds,
  );
  const discard = new Set(resolvedQuestionDraftKeys(resolved, prefix, unansweredRequestIds));
  const threadKey = scopedThreadKey(environmentId, threadId);
  for (const key of resolved) {
    resolveQuestionImagePreparations(key, discard.has(key) ? null : threadKey);
    if (attachmentDrafts[key]) clearComposerDraft(key);
    if (key in counts) {
      delete counts[key];
      changed = true;
    }
  }
  if (changed) appAtomRegistry.set(questionAttachmentPreparationAtom, counts);
}

/** Answers already moved to their thread's draft, for a reply that is still open on the phone home. */
export const returnedUserInputDrafts = new Map<
  string,
  Record<string, PendingUserInputDraftAnswer>
>();

/**
 * A question closed by Stop, a provider timeout or a dismissal never sent
 * its typed answers or attachments, so they move to the thread's own draft before pruning.
 */
function returnUnsentAnswersToThreadDraft(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  unansweredRequestIds: ReadonlyArray<RuntimeRequestId>,
): void {
  if (unansweredRequestIds.length === 0) return;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const answers = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  for (const requestId of unansweredRequestIds) {
    const key = userInputDraftKey(environmentId, threadId, requestId);
    if (answers[key]) returnedUserInputDrafts.set(key, answers[key]);
  }
  const unsentAnswers = unsentCustomAnswers(answers, environmentId, threadId, unansweredRequestIds);
  if (unsentAnswers.length > 0) {
    setComposerDraftText(
      threadKey,
      appendUnsentAnswers(getComposerDraftSnapshot(threadKey).text, unsentAnswers),
    );
  }

  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const drafts = appAtomRegistry.get(questionAttachmentDraftsAtom(prefix));
  const otherRequestKeys = new Set(
    resolvedQuestionDraftKeys(Object.keys(drafts), prefix, unansweredRequestIds),
  );
  const attachments = Object.entries(drafts).flatMap(([key, draft]) =>
    otherRequestKeys.has(key) ? [] : draft.attachments,
  );
  appendUnsentQuestionAttachments(threadKey, attachments);
}

type AskingThread = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
type AskedQuestions = Pick<ThreadPendingUserInput, "requestId" | "questions">;

interface SentAnswers {
  readonly answers: ThreadUserInputAnswers;
  inFlight: boolean;
  /** Set once the question closed while the answers were on their way: what it took, if any. */
  closed?: { readonly taken: ThreadUserInputAnswers | undefined };
}

/** What this device answered, so text the question never took is told from text it did. */
const sentAnswers = new Map<string, SentAnswers>();

/** The thread's requests that hold typed answers or attachments. */
function draftedRequestIds(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): ReadonlyArray<RuntimeRequestId> {
  const answers = Object.keys(appAtomRegistry.get(userInputDraftsByRequestKeyAtom)).flatMap(
    (key) => {
      const [environment, thread, requestId] = JSON.parse(key) as [string, string, string];
      return environment === environmentId && thread === threadId ? [requestId] : [];
    },
  );
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const attachments = [
    ...Object.keys(appAtomRegistry.get(questionAttachmentDraftsAtom(prefix))),
    ...Object.keys(appAtomRegistry.get(questionAttachmentPreparationAtom)),
  ].flatMap((key) =>
    key.startsWith(prefix)
      ? [(JSON.parse(decodeURIComponent(key.slice(prefix.length))) as [string, string])[0]]
      : [],
  );
  return [...new Set([...answers, ...attachments])].map((id) => RuntimeRequestId.make(id));
}

const wereTaken = (sent: SentAnswers | undefined, taken: ThreadUserInputAnswers | undefined) =>
  sent !== undefined && taken !== undefined && tookSentAnswers(sent.answers, taken);

// Resolution can come from anywhere: another device, an interrupt, the turn
// ending, or a reload over drafts for requests that resolved meanwhile.
onThreadRequestsResolved(({ environmentId, threadId, pendingRequestIds, takenAnswers }) => {
  const kept = [...pendingRequestIds];
  const unsent: RuntimeRequestId[] = [];
  for (const requestId of draftedRequestIds(environmentId, threadId)) {
    if (pendingRequestIds.includes(requestId)) continue;
    const key = userInputDraftKey(environmentId, threadId, requestId);
    const sent = sentAnswers.get(key);
    const taken = takenAnswers.get(requestId);
    if (sent?.inFlight) {
      sent.closed = { taken };
      kept.push(requestId);
      continue;
    }
    sentAnswers.delete(key);
    if (!wereTaken(sent, taken)) unsent.push(requestId);
  }
  returnUnsentAnswersToThreadDraft(environmentId, threadId, unsent);
  pruneResolvedRequestDrafts(environmentId, threadId, kept, unsent);
});

/** Drops a closed request's drafts, after moving what it never took to the thread's own draft. */
function closeRequestDrafts(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  outcome: "answered" | "unsent",
) {
  const current = appAtomRegistry.get(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  // Missing detail is not resolution.
  if (current === null) return;
  const unsent = outcome === "unsent" ? [requestId] : [];
  returnUnsentAnswersToThreadDraft(environmentId, threadId, unsent);
  pruneResolvedRequestDrafts(
    environmentId,
    threadId,
    [...current.approvals, ...current.userInputs]
      .map((request) => request.requestId)
      .filter((id) => id !== requestId),
    unsent,
  );
}

/**
 * Sends a question's answers. Its drafts go as soon as the server accepts them, before the
 * projection push that resolves it lands. When another answer got there first, what was typed
 * here waits in the thread's own draft.
 */
export async function sendUserInputAnswers<R extends { readonly _tag: "Success" | "Failure" }>(
  target: AskingThread & { readonly requestId: RuntimeRequestId },
  answers: ThreadUserInputAnswers,
  send: () => Promise<R>,
): Promise<R> {
  const { environmentId, threadId, requestId } = target;
  const sent: SentAnswers = { answers, inFlight: true };
  sentAnswers.set(userInputDraftKey(environmentId, threadId, requestId), sent);
  const result = await send();
  sent.inFlight = false;
  if (result._tag === "Success") {
    closeRequestDrafts(environmentId, threadId, requestId, "answered");
  } else if (sent.closed !== undefined) {
    const outcome = wereTaken(sent, sent.closed.taken) ? "answered" : "unsent";
    closeRequestDrafts(environmentId, threadId, requestId, outcome);
  }
  return result;
}

/** The drafted answers with their attachments counted. */
function userInputDrafts(
  { environmentId, threadId }: AskingThread,
  { requestId, questions }: AskedQuestions,
  sources: {
    readonly drafts: Record<string, Record<string, PendingUserInputDraftAnswer>>;
    readonly attached: Atom.Type<ReturnType<typeof questionAttachmentDraftsAtom>>;
    readonly preparing: Record<string, number>;
    readonly states: Atom.Type<typeof composerAttachmentUploadsAtom>;
    readonly serverConfig: ServerConfig | null;
  },
): Record<string, PendingUserInputDraftAnswer> {
  const { serverConfig, states } = sources;
  // Suggested answers are shown until the user edits them; only edits are stored.
  const drafts = seedUserInputDraftAnswers(
    questions,
    sources.drafts[userInputDraftKey(environmentId, threadId, requestId)] ?? {},
  );
  return Object.fromEntries(
    questions.map((question) => {
      const key = questionAttachmentDraftKey(environmentId, threadId, requestId, question.id);
      const attachments = sources.attached[key]?.attachments ?? [];
      const uploads = { environmentId, attachments, serverConfig, states };
      return [
        question.id,
        {
          ...drafts[question.id],
          attachmentCount: attachments.length,
          attachmentsBlocked:
            (attachments.length > 0 && serverConfig === null) ||
            (sources.preparing[key] ?? 0) > 0 ||
            composerAttachmentsStillUploading(uploads) ||
            composerAttachmentUploadBlockReason({ ...uploads, connected: true }) !== null,
        },
      ];
    }),
  );
}

export function useUserInputDrafts(thread: AskingThread | null, request: AskedQuestions | null) {
  const sources = {
    drafts: useAtomValue(userInputDraftsByRequestKeyAtom),
    attached: useAtomValue(
      questionAttachmentDraftsAtom(
        thread ? questionAttachmentDraftPrefix(thread.environmentId, thread.threadId) : "",
      ),
    ),
    preparing: useAtomValue(questionAttachmentPreparationAtom),
    states: useAtomValue(composerAttachmentUploadsAtom),
    serverConfig: useEnvironmentServerConfig(request && thread ? thread.environmentId : null),
  };
  return thread && request ? userInputDrafts(thread, request, sources) : {};
}

export function readUserInputDrafts(thread: AskingThread, request: AskedQuestions) {
  const read = <A>(atom: Atom.Atom<A>) => appAtomRegistry.get(atom);
  return userInputDrafts(thread, request, {
    drafts: read(userInputDraftsByRequestKeyAtom),
    attached: read(
      questionAttachmentDraftsAtom(
        questionAttachmentDraftPrefix(thread.environmentId, thread.threadId),
      ),
    ),
    preparing: read(questionAttachmentPreparationAtom),
    states: read(composerAttachmentUploadsAtom),
    serverConfig: read(serverEnvironment.configValueAtom(thread.environmentId)),
  });
}

/** The uploads that go with each answer, or null while one of them is not ready to be sent. */
export function readAnswerAttachments(
  thread: AskingThread,
  request: AskedQuestions,
): { readonly attachmentsByQuestionId?: UserInputAttachments } | null {
  const { environmentId, threadId } = thread;
  const byQuestion: Array<[string, UserInputAttachments[string]]> = [];
  for (const question of request.questions) {
    const key = questionAttachmentDraftKey(environmentId, threadId, request.requestId, question.id);
    if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0) return null;
    const attachments = appAtomRegistry.get(composerDraftsAtom)[key]?.attachments ?? [];
    if (attachments.length === 0) continue;
    if (
      attachments.some(
        (attachment) =>
          !attachment.uploadedAttachmentId || attachment.uploadEnvironmentId !== environmentId,
      )
    ) {
      return null;
    }
    byQuestion.push([
      question.id,
      attachments.map((attachment) => ({
        type: attachment.type,
        id: attachment.uploadedAttachmentId!,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      })),
    ]);
  }
  return byQuestion.length > 0 ? { attachmentsByQuestionId: Object.fromEntries(byQuestion) } : {};
}

/** Takes an option as the question's answer. False when it was not taken, which the user is told. */
export function chooseUserInputOption(
  input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly requestId: RuntimeRequestId;
    readonly question: ThreadUserInputQuestion;
    readonly value: string;
  },
  m: MessageResolver,
): boolean {
  const { environmentId, threadId, requestId, question } = input;
  const threadKey = scopedThreadKey(environmentId, threadId);
  // The option replaces the custom answer, which can be attachments alone. Left on the
  // question they would be sent with the option, so they move to the thread's own draft,
  // and the option is not taken while they cannot: still being prepared, or no room.
  if (question.allowCustomAnswer !== false) {
    const key = questionAttachmentDraftKey(environmentId, threadId, requestId, question.id);
    if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0) {
      Dialog.alert(m(msg("Attachments are not ready")));
      return false;
    }
    if (!moveQuestionAttachmentsToThread(key, threadKey)) {
      Dialog.alert(m(msg("Too many attachments")));
      return false;
    }
  }
  // The typed text is the user's own words: keep it in the thread's draft, not nowhere.
  const displaced = setUserInputDraftOption(
    userInputDraftKey(environmentId, threadId, requestId),
    question,
    input.value,
  );
  if (displaced) {
    setComposerDraftText(
      threadKey,
      appendUnsentAnswers(getComposerDraftSnapshot(threadKey).text, [displaced]),
    );
  }
  return true;
}

export function useSelectedThreadRequests() {
  const m = useMessages();
  const respondToApproval = useAtomCommand(
    threadEnvironment.respondToApproval,
    "thread approval response",
  );
  const respondToUserInput = useAtomCommand(
    threadEnvironment.respondToUserInput,
    "thread user input response",
  );
  const dismissUserInput = useAtomCommand(
    threadEnvironment.dismissUserInput,
    "thread user input dismissal",
  );
  const { selectedThread: selectedThreadShell } = useThreadSelection();
  const pendingRequests = useSelectedThreadPendingRequests();
  const userInputResponsesInFlight = useRef(new Set<string>());
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);

  const activePendingApprovals = pendingRequests?.approvals ?? EMPTY_PENDING_REQUESTS.approvals;
  const activePendingApproval = activePendingApprovals[0] ?? null;
  const activePendingUserInputs = pendingRequests?.userInputs ?? EMPTY_PENDING_REQUESTS.userInputs;
  const activePendingUserInput = activePendingUserInputs[0] ?? null;
  const askingThread = selectedThreadShell && {
    environmentId: selectedThreadShell.environmentId,
    threadId: selectedThreadShell.id,
  };
  const activePendingUserInputDrafts = useUserInputDrafts(askingThread, activePendingUserInput);
  const activePendingUserInputAnswers = activePendingUserInput
    ? buildPendingUserInputAnswers(activePendingUserInput.questions, activePendingUserInputDrafts)
    : null;

  const onSelectUserInputOption = (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => {
    if (!selectedThreadShell) return;
    chooseUserInputOption(
      {
        environmentId: selectedThreadShell.environmentId,
        threadId: selectedThreadShell.id,
        requestId,
        question,
        value,
      },
      m,
    );
  };

  const onChangeUserInputCustomAnswer = (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => {
    const question = activePendingUserInputs
      .find((request) => request.requestId === requestId)
      ?.questions.find((entry) => entry.id === questionId);
    if (!selectedThreadShell || !question) {
      return;
    }

    const requestKey = userInputDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      requestId,
    );
    setUserInputDraftCustomAnswer(requestKey, question, customAnswer);
  };

  const onRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (
      !selectedThreadShell ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    if (
      activePendingApprovals.find((approval) => approval.requestId === requestId)
        ?.responseCapability !== "live"
    ) {
      return;
    }

    setRespondingApprovalId(requestId);
    const result = await respondToApproval({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId,
        decision,
        ...(feedback === undefined ? {} : { feedback }),
      },
    });
    setRespondingApprovalId((current) => (current === requestId ? null : current));
    return result;
  };

  const onSubmitUserInput = async () => {
    if (
      !selectedThreadShell ||
      !activePendingUserInput ||
      activePendingUserInput.responseCapability === "not_resumable" ||
      !activePendingUserInputAnswers ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }

    const responseKey = questionAttachmentDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      activePendingUserInput.requestId,
      "",
    );
    if (userInputResponsesInFlight.current.has(responseKey)) return;
    const target = {
      environmentId: selectedThreadShell.environmentId,
      threadId: selectedThreadShell.id,
      requestId: activePendingUserInput.requestId,
    };
    const attachments = readAnswerAttachments(target, activePendingUserInput);
    if (attachments === null) {
      Dialog.alert(
        m(msg("Attachments are not ready")),
        m(msg("Wait for uploads to finish, or retry failed uploads.")),
      );
      return;
    }
    const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    const pick = appAtomRegistry.get(composerDraftsAtom)[threadKey]?.modelSelection;
    userInputResponsesInFlight.current.add(responseKey);
    setRespondingUserInputId(activePendingUserInput.requestId);
    const result = await sendUserInputAnswers(target, activePendingUserInputAnswers, () =>
      respondToUserInput({
        environmentId: target.environmentId,
        input: {
          threadId: target.threadId,
          requestId: target.requestId,
          answers: activePendingUserInputAnswers,
          ...questionAnswerModel(activePendingUserInput, selectedThreadShell.modelSelection, pick),
          ...attachments,
        },
      }),
    );
    userInputResponsesInFlight.current.delete(responseKey);
    setRespondingUserInputId((current) => (current === target.requestId ? null : current));
    return result;
  };

  const onDismissUserInput = async () => {
    if (
      !selectedThreadShell ||
      !activePendingUserInput ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }

    setRespondingUserInputId(activePendingUserInput.requestId);
    const result = await dismissUserInput({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId: activePendingUserInput.requestId,
      },
    });
    setRespondingUserInputId((current) =>
      current === activePendingUserInput.requestId ? null : current,
    );
    return result;
  };

  return {
    activePendingApproval,
    activePendingApprovals,
    activePendingUserInput,
    activePendingUserInputDrafts,
    activePendingUserInputAnswers,
    respondingApprovalId,
    respondingUserInputId,
    onRespondToApproval,
    onSelectUserInputOption,
    onChangeUserInputCustomAnswer,
    onSubmitUserInput,
    onDismissUserInput,
  };
}
