import { useAtomValue } from "@effect/atom-react";
import type { HomeActiveRequest } from "@t3tools/client-runtime/home-overview";
import {
  appendUnsentAnswers,
  seedUserInputDraftAnswers,
  textAddedSince,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../../state/use-composer-drafts";
import {
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import type { ReplyTarget } from "./AskCard";
import { useAnswerLabels } from "./CardParts";
import { PhoneSheet } from "./PhoneSheet";
import { PhoneTextArea } from "./PhoneTextArea";
import { SheetAction, SheetError, SheetTitle } from "./SheetAction";
import type { HomeRequests } from "./useHomeRequests";

type QuestionRequest = Extract<HomeActiveRequest, { kind: "question" }>;

interface ReplyDraft {
  readonly text: string;
  /** Once sent, the text is what was added too late to go with it. */
  readonly stage: "typing" | "sending" | "sent";
  /** Why the last try did not go out. */
  readonly failure: string | null;
}

/** Text its request can no longer take waits in the message box of the thread that asked. */
function moveToThreadDraft({ environmentId, threadId }: ScopedThreadRef, text: string) {
  const key = scopedThreadKey(environmentId, threadId);
  setComposerDraftText(key, appendUnsentAnswers(getComposerDraftSnapshot(key).text, [text.trim()]));
}

/**
 * Types an answer in the user's own words. The text stays until it was sent, and what was added
 * meanwhile stays after that. A reply can still be on its way when the sheet opens for another
 * request, so its outcome only touches its own.
 */
export function ReplySheet(props: {
  readonly target: ReplyTarget | null;
  readonly open: boolean;
  readonly requests: HomeRequests;
  readonly onClose: () => void;
  /** Whether the sheet still shows this reply, asked once it went out. */
  readonly isShown: (target: ReplyTarget) => boolean;
  readonly onOpenThread: (thread: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const labels = useAnswerLabels();
  const { target, requests } = props;
  const [drafts, setDrafts] = useState<ReadonlyMap<string, ReplyDraft>>(() => new Map());
  // A send finishes long after the render that started it, so it asks what was typed by then.
  const latest = useRef<ReadonlyMap<string, ReplyDraft>>(new Map());
  const put = (draftKey: string, draft: ReplyDraft | null) => {
    const next = new Map(latest.current);
    if (draft === null) next.delete(draftKey);
    else next.set(draftKey, draft);
    latest.current = next;
    setDrafts(next);
  };
  const answers = useAtomValue(userInputDraftsByRequestKeyAtom);
  const request = target?.request;
  const key = request?.key ?? "";
  const question =
    request?.kind === "question"
      ? request.question.questions.find((item) => item.id === target?.questionId)
      : undefined;
  const draft = drafts.get(key);
  const stage = draft?.stage ?? "typing";
  // Sending a question's answer takes it out of the shared draft, whatever was added to it.
  const text =
    request?.kind === "question" && question && stage === "typing"
      ? (seedUserInputDraftAnswers([question], answers[draftKeyOf(request)] ?? {})[question.id]
          ?.customAnswer ?? "")
      : (draft?.text ?? "");
  const change = (value: string) => {
    // A keystroke can come between the reply landing and the render that shows it.
    const current = latest.current.get(key)?.stage ?? "typing";
    if (request?.kind === "question" && question && current !== "sent") {
      setUserInputDraftCustomAnswer(draftKeyOf(request), question, value);
    }
    put(key, { text: value, stage: current, failure: null });
  };
  const close = () => {
    if (request && stage === "sent") {
      if (text.trim() !== "") moveToThreadDraft(request.thread, text);
      put(key, null);
    }
    props.onClose();
  };
  const several = request?.kind === "question" && request.question.questions.length > 1;
  const sending = stage === "sending" || requests.states.get(key) === "sending";
  const send = async () => {
    if (!target || !request || text.trim().length === 0) return;
    // The card walks through the other questions and sends them together.
    if (several) {
      props.onClose();
      return;
    }
    put(key, { text, stage: "sending", failure: null });
    const result = await (request.kind === "question"
      ? requests.answer(target.entry, request)
      : request.kind === "approval"
        ? requests.decide(target.entry, request, "decline", text.trim())
        : requests.answerPlan(target.entry, request, text.trim()));
    const typed = latest.current.get(key)?.text ?? "";
    if (result === "sent") {
      const added = textAddedSince(text, typed);
      const shown = props.isShown(target);
      if (added.trim() === "") {
        put(key, null);
        if (shown) props.onClose();
      } else if (shown) {
        put(key, { text: added, stage: "sent", failure: null });
      } else {
        put(key, null);
        moveToThreadDraft(request.thread, added);
      }
      return;
    }
    put(key, {
      text: typed,
      stage: "typing",
      failure:
        result === "busy"
          ? null
          : result === "resolved"
            ? gt`This was already dealt with somewhere else.`
            : result === "offline"
              ? gt`Not connected to that machine. Your text is kept.`
              : gt`It did not go through. Your text is kept, try again.`,
    });
  };
  const note =
    stage === "sent"
      ? gt`This part was added after the answer went out, so it was not sent. It will wait in the conversation's message box.`
      : (draft?.failure ?? null);
  const title =
    question?.question ??
    (request?.kind === "plan"
      ? gt`What should change in the plan?`
      : gt`What should it do instead?`);
  return (
    <PhoneSheet open={props.open} label={title} onClose={close}>
      <SheetTitle>{title}</SheetTitle>
      <PhoneTextArea
        key={key}
        autoFocus
        value={text}
        placeholder={gt({ context: "placeholder where an answer is typed" })`Just say it`}
        accessibilityLabel={gt`Your answer`}
        onChangeText={change}
      />
      {note === null ? null : <SheetError>{note}</SheetError>}
      {stage === "sent" && request ? (
        <SheetAction
          label={labels.open}
          onPress={() => {
            close();
            props.onOpenThread(request.thread);
          }}
        />
      ) : (
        <SheetAction
          label={
            several
              ? gt({ context: "button, keeps the typed answer" })`Done`
              : gt({ context: "button, sends the answers" })`Send`
          }
          disabled={sending || text.trim().length === 0}
          onPress={() => void send()}
        />
      )}
    </PhoneSheet>
  );
}

function draftKeyOf(request: QuestionRequest) {
  return userInputDraftKey(
    request.thread.environmentId,
    request.thread.threadId,
    request.question.requestId,
  );
}
