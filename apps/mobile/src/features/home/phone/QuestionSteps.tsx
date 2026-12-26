import { useAtomValue } from "@effect/atom-react";
import type { HomeActiveRequest, HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import {
  isPendingUserInputOptionSelected,
  resolvePendingUserInputAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  userInputDraftKey,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
} from "../../../state/question-attachments";
import { questionAttachmentDraftsAtom } from "../../../state/use-composer-drafts";
import {
  chooseUserInputOption,
  userInputDraftsByRequestKeyAtom,
} from "../../../state/use-selected-thread-requests";
import {
  CardButton,
  CardButtons,
  CardQuestion,
  useAnswerLabels,
} from "../../../components/phone/CardParts";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PressMorph } from "../../../components/phone/PressMorph";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import type { HomeRequests } from "./useHomeRequests";

/** The agent's questions, one at a time. The last answer sends them all. */
export function QuestionSteps(props: {
  readonly entry: HomeWaitingEntry;
  readonly request: Extract<HomeActiveRequest, { kind: "question" }>;
  readonly requests: HomeRequests;
  readonly disabled: boolean;
  readonly onOpen: () => void;
  readonly onReply: (questionId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const labels = useAnswerLabels();
  const { entry, request, requests } = props;
  const { environmentId, threadId } = request.thread;
  const { questions, requestId } = request.question;
  const stored = useAtomValue(
    userInputDraftsByRequestKeyAtom,
    (all) => all[userInputDraftKey(environmentId, threadId, requestId)],
  );
  const drafts = seedUserInputDraftAnswers(questions, stored ?? {});
  const attachments = useAtomValue(
    questionAttachmentDraftsAtom(questionAttachmentDraftPrefix(environmentId, threadId)),
  );
  const [step, setStep] = useState(0);
  const question = questions[Math.min(step, questions.length - 1)];
  // Files attached to an answer upload from the thread, so the answer is sent from there too.
  const hasAttachments = questions.some(
    ({ id }) =>
      (attachments[questionAttachmentDraftKey(environmentId, threadId, requestId, id)]?.attachments
        .length ?? 0) > 0,
  );
  if (!question || hasAttachments || request.question.responseCapability === "not_resumable") {
    return (
      <>
        <CardQuestion>{question?.question ?? gt`It needs an answer from you.`}</CardQuestion>
        <CardButtons>
          <CardButton primary label={labels.open} onPress={props.onOpen} />
        </CardButtons>
      </>
    );
  }

  const last = step >= questions.length - 1;
  const answered = resolvePendingUserInputAnswer(question, drafts[question.id]) !== null;
  const advance = () => {
    if (!last) {
      setStep(step + 1);
      return;
    }
    if (requests.answer(entry, request) === null) {
      const open = questions.findIndex(
        (item) =>
          item.id !== question.id && resolvePendingUserInputAnswer(item, drafts[item.id]) === null,
      );
      setStep(Math.max(0, open));
    }
  };
  const choose = (value: string) => {
    const taken = chooseUserInputOption({ environmentId, threadId, requestId, question, value }, m);
    if (taken && !question.multiSelect) advance();
  };
  const takesText = question.allowCustomAnswer !== false;
  const typed = drafts[question.id]?.customAnswer?.trim() ?? "";
  // A choice advances by itself; checked boxes, typed text and a skipped question need a button.
  const needsNext =
    question.multiSelect || typed.length > 0 || question.options.length === 0 || !takesText;
  const optional = question.required === false;
  return (
    <>
      {questions.length > 1 ? (
        <PhoneText size={13} color={colors.onAccent} style={{ marginTop: 4, opacity: 0.85 }}>
          {gt`Question ${{ step: step + 1 }} of ${{ total: questions.length }}`}
        </PhoneText>
      ) : null}
      <CardQuestion>{question.question}</CardQuestion>
      {question.options.length > 0 ? (
        <View style={{ gap: 6, marginBottom: 6 }}>
          {question.options.map((option) => (
            <Option
              key={option.value ?? option.label}
              option={option}
              multiSelect={question.multiSelect}
              selected={isPendingUserInputOptionSelected(
                question,
                drafts[question.id],
                option.value ?? option.label.trim(),
              )}
              disabled={props.disabled}
              onPress={() => choose(option.value ?? option.label.trim())}
            />
          ))}
        </View>
      ) : null}
      {typed ? (
        <PhoneText
          size={14}
          numberOfLines={3}
          color={colors.onAccent}
          style={{ marginBottom: 10, marginHorizontal: 4 }}
        >
          {typed}
        </PhoneText>
      ) : null}
      <CardButtons>
        {needsNext && (question.multiSelect || typed || optional) ? (
          <CardButton
            primary
            label={
              last
                ? gt({ context: "button, sends the answers" })`Send`
                : gt({ context: "button, goes to the next question" })`Next`
            }
            disabled={props.disabled || !(answered || optional)}
            onPress={advance}
          />
        ) : null}
        {takesText ? (
          <CardButton
            primary={question.options.length === 0 && !typed}
            label={labels.reply}
            disabled={props.disabled}
            onPress={() => props.onReply(question.id)}
          />
        ) : null}
        {request.question.dismissible ? (
          <CardButton
            label={labels.no}
            disabled={props.disabled}
            onPress={() => void requests.dismiss(entry, request)}
          />
        ) : null}
        {step > 0 ? (
          <CardButton
            label={gt({ context: "button, goes to the previous question" })`Back`}
            onPress={() => setStep(step - 1)}
          />
        ) : null}
      </CardButtons>
    </>
  );
}

function Option(props: {
  readonly option: ThreadUserInputQuestion["options"][number];
  readonly multiSelect: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  const { option, selected } = props;
  const text = selected ? colors.onPrimary : colors.onAccent;
  return (
    <PressMorph
      accessibilityRole={props.multiSelect ? "checkbox" : "button"}
      accessibilityState={props.multiSelect ? { checked: selected } : { selected }}
      backgroundColor={selected ? colors.primary : themeColorWithAlpha(colors.onAccent, 0.13)}
      radius={25}
      pressedRadius={13}
      disabled={props.disabled}
      onPress={props.onPress}
      contentStyle={{
        minHeight: 50,
        alignItems: "flex-start",
        paddingHorizontal: 18,
        paddingVertical: 10,
      }}
    >
      <PhoneText size={15} weight="bold" color={text}>
        {option.label}
      </PhoneText>
      {option.description && option.description !== option.label ? (
        <PhoneText size={13} color={text} style={{ opacity: 0.85 }}>
          {option.description}
        </PhoneText>
      ) : null}
    </PressMorph>
  );
}
