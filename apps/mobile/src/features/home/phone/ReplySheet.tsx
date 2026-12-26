import { useAtomValue } from "@effect/atom-react";
import type { HomeActiveRequest } from "@t3tools/client-runtime/home-overview";
import {
  seedUserInputDraftAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { useGT } from "gt-react-native";
import { useState } from "react";

import {
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import type { ReplyTarget } from "./AskCard";
import { PhoneSheet } from "./PhoneSheet";
import { PhoneTextArea } from "./PhoneTextArea";
import { SheetAction, SheetError, SheetTitle } from "./SheetAction";
import type { HomeRequests } from "./useHomeRequests";

type QuestionRequest = Extract<HomeActiveRequest, { kind: "question" }>;

interface ReplyDraft {
  readonly text: string;
  /** Why the last try did not go out. */
  readonly failure: string | null;
}

/**
 * Types an answer in the user's own words. The text stays until it was sent. A reply can still be
 * on its way when the sheet opens for another request, so its outcome only touches its own.
 */
export function ReplySheet(props: {
  readonly target: ReplyTarget | null;
  readonly open: boolean;
  readonly requests: HomeRequests;
  readonly onClose: () => void;
  readonly onSent: (target: ReplyTarget) => void;
}) {
  const gt = useGT();
  const { target, requests } = props;
  const [drafts, setDrafts] = useState<ReadonlyMap<string, ReplyDraft>>(() => new Map());
  const answers = useAtomValue(userInputDraftsByRequestKeyAtom);
  const request = target?.request;
  const key = request?.key ?? "";
  const question =
    request?.kind === "question"
      ? request.question.questions.find((item) => item.id === target?.questionId)
      : undefined;
  const text =
    request?.kind === "question" && question
      ? (seedUserInputDraftAnswers([question], answers[draftKeyOf(request)] ?? {})[question.id]
          ?.customAnswer ?? "")
      : (drafts.get(key)?.text ?? "");
  const change = (value: string) => {
    if (request?.kind === "question" && question) {
      setUserInputDraftCustomAnswer(draftKeyOf(request), question, value);
    } else {
      setDrafts((current) => new Map(current).set(key, { text: value, failure: null }));
    }
  };
  const several = request?.kind === "question" && request.question.questions.length > 1;
  const sending = requests.states.get(key) === "sending";
  const send = async () => {
    if (!target || !request || text.trim().length === 0) return;
    // The card walks through the other questions and sends them together.
    if (several) {
      props.onClose();
      return;
    }
    const settle = (failure: string | null) =>
      setDrafts((current) =>
        new Map(current).set(key, { text: current.get(key)?.text ?? "", failure }),
      );
    settle(null);
    const result = await (request.kind === "question"
      ? requests.answer(target.entry, request)
      : request.kind === "approval"
        ? requests.decide(target.entry, request, "decline", text.trim())
        : requests.answerPlan(target.entry, request, text.trim()));
    if (result === "sent") {
      setDrafts((current) => new Map([...current].filter(([other]) => other !== key)));
      props.onSent(target);
    } else if (result !== "busy") {
      settle(
        result === "resolved"
          ? gt`This was already dealt with somewhere else.`
          : result === "offline"
            ? gt`Not connected to that machine. Your text is kept.`
            : gt`It did not go through. Your text is kept, try again.`,
      );
    }
  };
  const failure = drafts.get(key)?.failure ?? null;
  const title =
    question?.question ??
    (request?.kind === "plan"
      ? gt`What should change in the plan?`
      : gt`What should it do instead?`);
  return (
    <PhoneSheet open={props.open} label={title} onClose={props.onClose}>
      <SheetTitle>{title}</SheetTitle>
      <PhoneTextArea
        key={key}
        autoFocus
        value={text}
        placeholder={gt({ context: "placeholder where an answer is typed" })`Just say it`}
        accessibilityLabel={gt`Your answer`}
        onChangeText={change}
      />
      {failure === null ? null : <SheetError>{failure}</SheetError>}
      <SheetAction
        label={
          several
            ? gt({ context: "button, keeps the typed answer" })`Done`
            : gt({ context: "button, sends the answers" })`Send`
        }
        disabled={sending || text.trim().length === 0}
        onPress={() => void send()}
      />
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
