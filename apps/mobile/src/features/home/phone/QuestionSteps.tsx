import { markdownPreview } from "@t3tools/shared/messageSummary";
import { useAtom } from "@effect/atom-react";
import {
  homeRequestRef,
  type HomeActiveRequest,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import {
  isPendingUserInputOptionSelected,
  resolvePendingUserInputAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import { part, plural, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import {
  chooseUserInputOption,
  useUserInputDrafts,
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
import { homeReplyKey } from "./homeReplies";
import { questionStepAtom } from "./homeRequests";
import type { HomeRequests } from "./useHomeRequests";

/** The agent's questions, one at a time. The last answer sends them all. */
export function QuestionSteps(props: {
  readonly entry: HomeWaitingEntry;
  readonly request: Extract<HomeActiveRequest, { kind: "question" }>;
  readonly answers: Pick<HomeRequests, "advance" | "dismiss">;
  readonly disabled: boolean;
  /** Set in the conversation, where a choice is confirmed before it goes out. */
  readonly renderMarkdown: ((markdown: string) => ReactNode) | undefined;
  readonly openDraftKey: string | null | undefined;
  readonly onOpen: () => void;
  readonly onReply: (questionId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const labels = useAnswerLabels();
  const { answers, entry, renderMarkdown, request } = props;
  const inThread = renderMarkdown !== undefined;
  const { environmentId, threadId } = request.thread;
  const { questions, requestId } = request.question;
  const drafts = useUserInputDrafts(request.thread, request.question);
  const [step, setStep] = useAtom(questionStepAtom(request.key));
  const question = questions[Math.min(step, questions.length - 1)];
  // Files attached to an answer show in the conversation, so it is sent from there too.
  const hasAttachments =
    !inThread && questions.some(({ id }) => (drafts[id]?.attachmentCount ?? 0) > 0);
  // It takes no answer any more, but what it asked can still be read and put away.
  const stopped = request.question.responseCapability === "not_resumable";
  if (!question || (hasAttachments && !stopped)) {
    return (
      <>
        <CardQuestion>{question?.question ?? gt`It needs an answer from you.`}</CardQuestion>
        {inThread ? null : (
          <CardButtons>
            <CardButton primary label={labels.open} onPress={props.onOpen} />
          </CardButtons>
        )}
      </>
    );
  }

  const next = gt({ context: "button, goes to the next question" })`Next`;
  const last = step >= questions.length - 1;
  const answered = resolvePendingUserInputAnswer(question, drafts[question.id]) !== null;
  const advance = () => void answers.advance(entry, request);
  const choose = (value: string) => {
    const taken = chooseUserInputOption({ environmentId, threadId, requestId, question, value }, m);
    if (taken && !question.multiSelect && !inThread) advance();
  };
  const takesText = question.allowCustomAnswer !== false;
  const typed = drafts[question.id]?.customAnswer?.trim() ?? "";
  const files = drafts[question.id]?.attachmentCount ?? 0;
  const inBox = props.openDraftKey === homeReplyKey(homeRequestRef(request), question.id);
  const optional = question.required === false;
  const written = typed.length > 0 || files > 0;
  // On Home a choice advances by itself; checked boxes, words and a skipped question need a button.
  const offersNext =
    written ||
    question.multiSelect ||
    (optional && (inThread || question.options.length === 0 || !takesText)) ||
    (inThread && question.options.length > 0);
  return (
    <>
      {questions.length > 1 ? (
        <PhoneText size={13} color={colors.onAccent} style={{ marginTop: 4, opacity: 0.85 }}>
          {gt`Question ${{ step: step + 1 }} of ${{ total: questions.length }}`}
        </PhoneText>
      ) : null}
      {renderMarkdown ? (
        <View style={{ marginTop: 3, marginBottom: 14 }}>
          {renderMarkdown(question.question)}
          {question.header.trim() && question.header.trim() !== question.question.trim() ? (
            <PhoneText size={13} color={colors.onAccent} style={{ marginTop: 4, opacity: 0.85 }}>
              {question.header}
            </PhoneText>
          ) : null}
          {question.multiSelect ? (
            <PhoneText size={13} color={colors.onAccent} style={{ marginTop: 4, opacity: 0.85 }}>
              {gt`Select all that apply`}
            </PhoneText>
          ) : null}
        </View>
      ) : (
        <CardQuestion>{markdownPreview(question.question) || question.question}</CardQuestion>
      )}
      {question.options.length > 0 ? (
        <View style={{ gap: 6, marginBottom: 6 }}>
          {question.options.map((option) => (
            <Option
              key={option.value ?? option.label}
              option={option}
              multiSelect={question.multiSelect}
              renderMarkdown={renderMarkdown}
              selected={isPendingUserInputOptionSelected(
                question,
                drafts[question.id],
                option.value ?? option.label.trim(),
              )}
              disabled={props.disabled || stopped}
              onPress={() => choose(option.value ?? option.label.trim())}
            />
          ))}
        </View>
      ) : null}
      {typed && !inBox ? (
        <PhoneText
          size={14}
          numberOfLines={inThread ? undefined : 3}
          color={colors.onAccent}
          style={{ marginBottom: 10, marginHorizontal: 4 }}
        >
          {typed}
        </PhoneText>
      ) : null}
      {files > 0 && !inBox ? (
        <PhoneText
          size={13}
          weight="bold"
          color={colors.onAccent}
          style={{ marginBottom: 10, marginHorizontal: 4 }}
        >
          {gt`${plural(
            { count: files },
            {
              one: part`${{ count: files }} attachment`,
              other: part`${{ count: files }} attachments`,
            },
          )}`}
        </PhoneText>
      ) : null}
      {stopped ? (
        <PhoneText size={13} color={colors.onAccent} style={{ marginBottom: 10 }}>
          {inThread
            ? gt`The agent stopped before you answered. Send it a message to start it again.`
            : gt`The agent stopped before you answered. Open the conversation to start it again.`}
        </PhoneText>
      ) : null}
      <CardButtons>
        {stopped && !inThread ? (
          <CardButton primary label={labels.open} onPress={props.onOpen} />
        ) : null}
        {stopped && !last ? <CardButton label={next} onPress={() => setStep(step + 1)} /> : null}
        {offersNext && !stopped ? (
          <CardButton
            primary
            label={
              last
                ? inThread && question.options.length > 0 && !written
                  ? gt({ context: "button, sends the choice that is marked" })`This one`
                  : gt({ context: "button, sends the answers" })`Send`
                : next
            }
            disabled={props.disabled || !(answered || optional)}
            onPress={advance}
          />
        ) : null}
        {takesText && !stopped ? (
          <CardButton
            primary={question.options.length === 0 && !written}
            label={labels.reply}
            disabled={props.disabled}
            onPress={() => props.onReply(question.id)}
          />
        ) : null}
        {request.question.dismissible ? (
          <CardButton
            label={
              request.question.questions.length > 1
                ? gt({ context: "button, dismisses all questions in the group" })`Not now`
                : gt({ context: "button, dismisses the agent's question" })`Not now`
            }
            disabled={props.disabled}
            onPress={() => void answers.dismiss(entry, request)}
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
  readonly renderMarkdown: ((markdown: string) => ReactNode) | undefined;
  readonly onPress: () => void;
}) {
  const colors = usePhoneColors();
  const { option, renderMarkdown, selected } = props;
  const text = selected ? colors.onPrimary : colors.onAccent;
  const button = (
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
  if (!renderMarkdown || !option.preview) return button;
  return (
    <View style={{ gap: 6 }}>
      {button}
      <View style={{ paddingHorizontal: 10, paddingBottom: 6 }}>
        {renderMarkdown(option.preview)}
      </View>
    </View>
  );
}
