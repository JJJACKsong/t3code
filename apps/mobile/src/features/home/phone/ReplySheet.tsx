import { useAtomValue } from "@effect/atom-react";
import { seedUserInputDraftAnswers } from "@t3tools/client-runtime/state/thread-requests";
import { homeApprovalChoices, homeRequestRef } from "@t3tools/client-runtime/home-overview";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";
import { composerContextImportsAtom, composerDraftsAtom } from "../../../state/use-composer-drafts";
import { userInputDraftsByRequestKeyAtom } from "../../../state/use-selected-thread-requests";
import { useSecurePastedKeys } from "../../threads/useSecurePastedKeys";
import type { ReplyTarget } from "./AskCard";
import { useAnswerLabels } from "../../../components/phone/CardParts";
import { readHomeReply } from "./homeReplies";
import {
  answerDraftKey,
  homeChangedAtom,
  homeStandingAtom,
  typedHomeReply,
  type TypedReplyOutcome,
} from "./homeRequests";
import { PhoneSheet } from "../../../components/phone/PhoneSheet";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { PhoneTextArea } from "../../../components/phone/PhoneTextArea";
import { SheetAction, SheetError, SheetTitle } from "../../../components/phone/SheetAction";
import type { HomeRequests } from "./useHomeRequests";
import { useReplyProblem } from "./useReplyProblem";

/**
 * Types an answer in the user's own words. `homeReplies` holds the text until its machine has it,
 * so the sheet can close, or open for another request, while a reply is on its way.
 */
export function ReplySheet(props: {
  readonly target: ReplyTarget | null;
  readonly open: boolean;
  readonly requests: Pick<HomeRequests, "states" | "say">;
  readonly onClose: () => void;
  readonly onClosed?: (target: ReplyTarget) => void;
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
  const colors = usePhoneColors();
  const problem = useReplyProblem();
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
  const changed = useAtomValue(homeChangedAtom(entry, request));
  const gone = useAtomValue(homeStandingAtom(request)) === "resolved";
  const sending = requests.states.get(request.key) === "sending";
  // The last try belongs to this opening of the sheet, not to a later one for the same request.
  const [last, setLast] = useState<{
    readonly target: ReplyTarget;
    readonly outcome: TypedReplyOutcome;
  } | null>(null);
  const outcome = last?.target === target ? last.outcome : null;
  const { environmentId, threadId } = request.thread;
  const storesKeys = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.pastedSecretFiles === true,
  );
  const mayStoreKeys = useAtomValue(
    serverEnvironment.storePastedSecret.permissionAtom(environmentId),
  );
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const savingKeys = useAtomValue(composerContextImportsAtom, (all) => all[typed.key] === true);
  const withoutKeys = useSecurePastedKeys({
    environmentId,
    threadId,
    draftKey: typed.key,
    canStore: canOperate && mayStoreKeys && storesKeys,
    canFill: canOperate,
    asksFirst: true,
  });
  const change = (value: string) => {
    if (outcome !== "sent") setLast(null);
    typed.store(withoutKeys(text, value));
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
    const result = await requests.say(entry, request, question?.id ?? null);
    if (result === "busy" || result === "resolved") return;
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
        : changed && !sending
          ? problem("changed")
          : outcome === null
            ? null
            : problem(outcome);
  const title = question?.question ?? gt`What should it do instead?`;
  const wordsFollow =
    request.kind === "approval" && !homeApprovalChoices(request.approval).takesFeedback;
  return (
    <PhoneSheet
      open={props.open}
      label={title}
      closesKeyboard
      onClose={props.onClose}
      onClosed={() => props.onClosed?.(target)}
      header={<SheetTitle>{title}</SheetTitle>}
    >
      {request.kind === "approval" ? (
        <PhoneText size={13} color={colors.textMuted} style={{ marginBottom: 10 }}>
          {wordsFollow
            ? gt`This request takes no words. It is refused, and what you write goes out right after as an ordinary message.`
            : gt`Sending declines this request and passes your note to the agent.`}
        </PhoneText>
      ) : null}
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
      ) : changed && !sending ? (
        <SheetAction
          label={gt({ context: "button, goes back to the changed request" })`See what it asks now`}
          onPress={props.onClose}
        />
      ) : (
        <SheetAction
          label={
            several
              ? gt({ context: "button, keeps the typed answer" })`Done`
              : request.kind === "approval"
                ? labels.refuseAndTell
                : gt({ context: "button, sends the answers" })`Send`
          }
          disabled={sending || savingKeys || !written}
          onPress={() => void send()}
        />
      )}
    </PhoneSheet>
  );
}
