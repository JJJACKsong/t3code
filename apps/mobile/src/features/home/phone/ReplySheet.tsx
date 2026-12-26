import { useAtomValue } from "@effect/atom-react";
import { seedUserInputDraftAnswers } from "@t3tools/client-runtime/state/thread-requests";
import { homeRequestRef } from "@t3tools/client-runtime/home-overview";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { composerDraftsAtom } from "../../../state/use-composer-drafts";
import { userInputDraftsByRequestKeyAtom } from "../../../state/use-selected-thread-requests";
import type { ReplyTarget } from "./AskCard";
import { useAnswerLabels } from "./CardParts";
import { readHomeReply } from "./homeReplies";
import { answerDraftKey, homeStandingAtom, typedHomeReply } from "./homeRequests";
import { PhoneSheet } from "./PhoneSheet";
import { PhoneTextArea } from "./PhoneTextArea";
import { SheetAction, SheetError, SheetTitle } from "./SheetAction";
import type { HomeRequests } from "./useHomeRequests";

/**
 * Types an answer in the user's own words. `homeReplies` holds the text until its machine has it,
 * so the sheet can close, or open for another request, while a reply is on its way.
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
  return props.target === null ? null : (
    <Reply
      key={`${props.target.request.key}:${props.target.questionId}`}
      {...props}
      target={props.target}
    />
  );
}

function Reply(props: Parameters<typeof ReplySheet>[0] & { readonly target: ReplyTarget }) {
  const gt = useGT();
  const labels = useAnswerLabels();
  const { target, requests } = props;
  const { entry, request } = target;
  const question =
    request.kind === "question"
      ? request.question.questions.find((item) => item.id === target.questionId)
      : undefined;
  const typed = typedHomeReply(request, question?.id ?? null);
  const stored = useAtomValue(composerDraftsAtom, (drafts) => drafts[typed.key]?.text);
  const answers = useAtomValue(
    userInputDraftsByRequestKeyAtom,
    (drafts) => drafts[answerDraftKey(homeRequestRef(request))],
  );
  const answer = question
    ? seedUserInputDraftAnswers([question], answers ?? {})[question.id]?.customAnswer
    : undefined;
  const text = stored ?? answer ?? "";
  const gone = useAtomValue(homeStandingAtom(request)) === "resolved";
  const sending = requests.states.get(request.key) === "sending";
  // The last try belongs to this opening of the sheet, not to a later one for the same request.
  const [last, setLast] = useState<{
    readonly target: ReplyTarget;
    readonly outcome: "sent" | "offline" | "failed";
  } | null>(null);
  const outcome = last?.target === target ? last.outcome : null;
  const change = (value: string) => {
    if (outcome !== "sent") setLast(null);
    typed.store(value);
  };
  const several = request.kind === "question" && request.question.questions.length > 1;
  const send = async () => {
    // The card walks through the other questions and sends them together.
    if (several) {
      props.onClose();
      return;
    }
    // What the conversation page holds is stored here too before it can get lost.
    typed.store(text);
    const result = await (request.kind === "question"
      ? requests.answer(entry, request)
      : request.kind === "approval"
        ? requests.decide(entry, request, "decline", text)
        : requests.replyToPlan(entry, request, text));
    if (result === null || result === "busy" || result === "resolved") return;
    setLast({ target, outcome: result });
    if (result === "sent" && readHomeReply(typed.key) === "" && props.isShown(target))
      props.onClose();
  };
  const written = text.trim() !== "";
  const done = outcome === "sent" ? written : gone && !sending;
  const note =
    done && outcome === "sent"
      ? gt`This part was added after the answer went out, so it was not sent. It will wait in the conversation's message box.`
      : done
        ? written
          ? gt`This was already dealt with somewhere else, so your text was not sent. It will wait in the conversation's message box.`
          : gt`This was already dealt with somewhere else.`
        : outcome === "offline"
          ? gt`Not connected to that machine. Your text is kept.`
          : outcome === "failed"
            ? gt`It did not go through. Your text is kept, try again.`
            : null;
  const title =
    question?.question ??
    (request.kind === "plan"
      ? gt`What should change in the plan?`
      : gt`What should it do instead?`);
  return (
    <PhoneSheet open={props.open} label={title} onClose={props.onClose}>
      <SheetTitle>{title}</SheetTitle>
      <PhoneTextArea
        autoFocus
        value={text}
        placeholder={gt({ context: "placeholder where an answer is typed" })`Just say it`}
        accessibilityLabel={gt`Your answer`}
        onChangeText={change}
      />
      {note === null ? null : <SheetError>{note}</SheetError>}
      {done ? (
        <SheetAction
          label={labels.open}
          onPress={() => {
            props.onClose();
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
          disabled={sending || !written}
          onPress={() => void send()}
        />
      )}
    </PhoneSheet>
  );
}
