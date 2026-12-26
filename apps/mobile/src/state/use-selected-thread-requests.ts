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
import type { DraftComposerAttachment } from "../lib/composerImages";
import { scopedThreadKey } from "../lib/scopedEntities";
import {
  clearComposerDraft,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  questionAttachmentDraftsAtom,
  replaceComposerDraftAttachments,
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
  questionAnswerModel,
  seedUserInputDraftAnswers,
  textNotTaken,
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

/** What was moved to a thread's draft, for a reply that is still open on the phone home. */
export const returnedUserInputTexts = new Map<string, Readonly<Record<string, string>>>();

type AskingThread = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
type AskedQuestions = Pick<ThreadPendingUserInput, "requestId" | "questions">;

/** What went out to a question, so what was written since is told from it. */
interface SentAnswers {
  readonly answers: ThreadUserInputAnswers;
  readonly texts: Readonly<Record<string, string>>;
  readonly attachmentIds: ReadonlySet<string>;
  inFlight: boolean;
  /** Set once the question closed while the answers were on their way: what it took, if any. */
  closed?: { readonly taken: ThreadUserInputAnswers | undefined };
}

const sentAnswers = new Map<string, SentAnswers>();

/** The thread's questions that hold attachments, or images still being prepared. */
function attachedQuestions({ environmentId, threadId }: AskingThread) {
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const drafts = appAtomRegistry.get(questionAttachmentDraftsAtom(prefix));
  const preparing = Object.keys(appAtomRegistry.get(questionAttachmentPreparationAtom)).filter(
    (key) => key.startsWith(prefix),
  );
  return [...new Set([...Object.keys(drafts), ...preparing])].map((key) => {
    const [requestId, questionId] = JSON.parse(decodeURIComponent(key.slice(prefix.length))) as [
      string,
      string,
    ];
    return { key, requestId, questionId, attachments: drafts[key]?.attachments };
  });
}

const requestIdsOf = (keys: Iterable<string>, { environmentId, threadId }: AskingThread) =>
  [...keys].flatMap((key) => {
    const [environment, thread, requestId] = JSON.parse(key) as [string, string, string];
    return environment === environmentId && thread === threadId ? [requestId] : [];
  });

/**
 * Ends the drafts of closed questions. What a question never took moves to the thread's own draft:
 * it was stopped, answered elsewhere, or written on after its answer went out.
 */
function endQuestionDrafts(
  thread: AskingThread,
  closed: ReadonlyMap<string, ThreadUserInputAnswers | undefined>,
): void {
  if (closed.size === 0) return;
  const { environmentId, threadId } = thread;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const drafts = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  const attached = attachedQuestions(thread).filter(({ requestId }) => closed.has(requestId));
  const keys = new Set<string>();
  const texts: string[] = [];
  const attachments: DraftComposerAttachment[] = [];
  for (const [requestId, taken] of closed) {
    const key = userInputDraftKey(environmentId, threadId, requestId);
    keys.add(key);
    const sent = sentAnswers.get(key);
    sentAnswers.delete(key);
    const left = Object.entries(drafts[key] ?? {}).flatMap(([questionId, { customAnswer }]) => {
      const text = textNotTaken(customAnswer ?? "", sent?.texts[questionId], taken?.[questionId]);
      return text.trim() === "" ? [] : [[questionId, text] as const];
    });
    if (left.length > 0) returnedUserInputTexts.set(key, Object.fromEntries(left));
    texts.push(...left.map(([, text]) => text.trim()));
    for (const question of attached) {
      if (question.requestId !== requestId) continue;
      const { questionId } = question;
      const took =
        sent !== undefined &&
        taken !== undefined &&
        JSON.stringify(taken[questionId]) === JSON.stringify(sent.answers[questionId]);
      attachments.push(
        ...(question.attachments ?? []).filter(({ id }) => !(took && sent.attachmentIds.has(id))),
      );
    }
  }
  if (texts.length > 0) {
    setComposerDraftText(
      threadKey,
      appendUnsentAnswers(getComposerDraftSnapshot(threadKey).text, texts),
    );
  }
  if (attachments.length > 0) appendUnsentQuestionAttachments(threadKey, attachments);

  if (Object.keys(drafts).some((key) => keys.has(key))) {
    appAtomRegistry.set(
      userInputDraftsByRequestKeyAtom,
      Object.fromEntries(Object.entries(drafts).filter(([key]) => !keys.has(key))),
    );
  }
  for (const { key, attachments: drafted } of attached) {
    // Nothing goes out while an image is being prepared, so no question took this one.
    resolveQuestionImagePreparations(key, threadKey);
    if (!drafted) continue;
    // Words that are drafted beside the files are settled with the reply they belong to.
    if (getComposerDraftSnapshot(key).text === "") clearComposerDraft(key);
    else replaceComposerDraftAttachments(key, []);
  }
  const preparing = appAtomRegistry.get(questionAttachmentPreparationAtom);
  if (attached.some(({ key }) => key in preparing)) {
    const ended = new Set(attached.map(({ key }) => key));
    appAtomRegistry.set(
      questionAttachmentPreparationAtom,
      Object.fromEntries(Object.entries(preparing).filter(([key]) => !ended.has(key))),
    );
  }
}

// Resolution can come from anywhere: another device, an interrupt, the turn
// ending, or a reload over drafts for requests that resolved meanwhile.
onThreadRequestsResolved(({ environmentId, threadId, pendingRequestIds, takenAnswers }) => {
  const thread = { environmentId, threadId };
  const drafts = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  const closed = new Map<string, ThreadUserInputAnswers | undefined>();
  for (const id of new Set([
    ...requestIdsOf(Object.keys(drafts), thread),
    ...requestIdsOf(sentAnswers.keys(), thread),
    ...attachedQuestions(thread).map(({ requestId }) => requestId),
  ])) {
    const requestId = RuntimeRequestId.make(id);
    if (pendingRequestIds.includes(requestId)) continue;
    const taken = takenAnswers.get(requestId);
    const sent = sentAnswers.get(userInputDraftKey(environmentId, threadId, requestId));
    if (sent?.inFlight) sent.closed = { taken };
    else closed.set(requestId, taken);
  }
  endQuestionDrafts(thread, closed);
});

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
  const key = userInputDraftKey(target.environmentId, target.threadId, target.requestId);
  const drafts = appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[key] ?? {};
  const sent: SentAnswers = {
    answers,
    texts: Object.fromEntries(
      Object.entries(answers).map(([questionId, answer]) => {
        const draft = drafts[questionId];
        // A suggested answer sent as it was has no draft of its own.
        return [questionId, draft ? (draft.customAnswer ?? "") : String(answer)];
      }),
    ),
    attachmentIds: new Set(
      attachedQuestions(target).flatMap(({ requestId, attachments }) =>
        requestId === target.requestId ? (attachments ?? []).map(({ id }) => id) : [],
      ),
    ),
    inFlight: true,
  };
  sentAnswers.set(key, sent);
  const result = await send();
  sent.inFlight = false;
  if (result._tag === "Success") {
    // Without the thread's detail its drafts wait until that reports the question closed.
    if (appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(target)) !== null) {
      endQuestionDrafts(target, new Map([[target.requestId, answers]]));
    }
  } else if (sent.closed !== undefined) {
    endQuestionDrafts(target, new Map([[target.requestId, sent.closed.taken]]));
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
