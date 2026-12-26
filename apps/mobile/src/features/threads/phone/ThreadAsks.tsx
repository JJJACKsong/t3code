import { useAtomValue } from "@effect/atom-react";
import {
  homeApprovalChoices,
  homeRequestContent,
  homeRequestsWith,
  type HomeActiveRequest,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import { PROJECT_APPROVAL_LABEL } from "@t3tools/client-runtime/state/thread-requests";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { markdownFieldsDirection } from "@t3tools/shared/textDirection";
import { useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore, type ComponentRef } from "react";
import { View } from "react-native";

import { FullTextSheet, type FullText } from "../../../components/phone/FullTextSheet";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetTitle } from "../../../components/phone/SheetAction";
import { SheetList, SheetScroll } from "../../../components/phone/SheetList";
import { useEnvironmentScope } from "../../../state/session";
import {
  Answer,
  AnsweringNote,
  ASK_CARD,
  useAnswering,
  type ApprovalRequest,
  type ReplyTarget,
} from "../../home/phone/AskCard";
import { homeAnswers, homeSendingAtom, homeSends } from "../../home/phone/homeRequests";
import { QuestionText } from "../PendingUserInputCard";
import { threadAsksAtom } from "./askEntry";
import { useMachine } from "./useMachine";

/** What the request is, in a few words, and the machine it is about. */
function useAskLine(request: HomeActiveRequest, machine: string) {
  const gt = useGT();
  if (request.kind === "question") {
    return request.question.questions.some((question) => question.options.length > 0)
      ? gt`Wants you to choose, on ${{ machine }}`
      : gt`Has a question for you, on ${{ machine }}`;
  }
  if (request.kind === "plan") return gt`Has a plan for you, on ${{ machine }}`;
  switch (request.approval.requestKind) {
    case "command":
      return gt`Wants to run a command on ${{ machine }}`;
    case "file-read":
      return gt`Wants to read a file on ${{ machine }}`;
    case "file-change":
      return gt`Wants to change files on ${{ machine }}`;
    default:
      return gt`Asks for permission on ${{ machine }}`;
  }
}

interface ThreadAsksProps {
  readonly entry: HomeWaitingEntry;
  readonly workspaceRoot: string | null;
  /** Takes the user's own words for this very request. */
  readonly onReply: (target: ReplyTarget) => void;
  /** Hears where each card is, for the ways that lead to it. */
  readonly cardRef?: (key: string, card: ComponentRef<typeof View> | null) => void;
  readonly onOpenThread: (thread: ScopedThreadRef) => void;
  /** The draft that is open in the message box below. */
  readonly openDraftKey?: string | null;
}

/** What the conversation waits for, at its end. */
export function ThreadAsks(props: ThreadAsksProps) {
  const { entry } = props;
  const open = useAtomValue(threadAsksAtom(entry)).get(entry.key)?.requests ?? [];
  const sending = useAtomValue(homeSendingAtom).get(entry.key);
  // One on its way stays until its machine shows that it took the answer.
  const requests = sending && sending.kind !== "plan" ? homeRequestsWith(open, sending) : open;
  return requests.map((request) => <ThreadAsk key={request.key} {...props} request={request} />);
}

export function ThreadAsk(
  props: ThreadAsksProps & {
    readonly request: HomeActiveRequest;
    /** Who asks, where several share the page. */
    readonly member?: string;
    readonly disabled?: boolean;
  },
) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { entry, request } = props;
  const states = useSyncExternalStore(homeSends.subscribe, homeSends.snapshot);
  const on = useMachine(request.thread.environmentId);
  const answering = useAnswering(request, on, states);
  const disabled = answering.disabled || props.disabled === true;
  const asking = [props.member, request.child?.title].filter(Boolean).join(" · ");
  const line = useAskLine(request, on.machine);
  const remembers = useEnvironmentScope(request.thread.environmentId, AuthSettingsWriteScope);
  const choices =
    request.kind === "approval"
      ? homeApprovalChoices(request.approval).others.filter(
          (option) => option.scope !== "project" || remembers,
        )
      : [];
  const [text, setText] = useState<{ readonly open: boolean; readonly content: FullText } | null>(
    null,
  );
  const content = homeRequestContent(request);
  /** What the choices were opened for; one that changed since has to be read first. */
  const [choosing, setChoosing] = useState<string | null>(null);
  const { cardRef } = props;
  return (
    <View
      collapsable={false}
      ref={(card) => cardRef?.(request.key, card)}
      style={{ ...ASK_CARD, backgroundColor: colors.accent, marginTop: 12 }}
    >
      <PhoneText size={13} color={colors.onAccent} style={{ opacity: 0.85 }}>
        {line}
      </PhoneText>
      {asking ? (
        <PhoneText size={13} weight="bold" color={colors.onAccent}>
          {gt`From ${{ name: asking }}`}
        </PhoneText>
      ) : null}
      <Answer
        entry={entry}
        request={request}
        answers={homeAnswers}
        disabled={disabled}
        openDraftKey={props.openDraftKey}
        renderMarkdown={(markdown) => (
          <QuestionText
            markdown={markdown}
            environmentId={request.thread.environmentId}
            threadId={request.thread.threadId}
            workspaceRoot={props.workspaceRoot}
            setDirection={markdownFieldsDirection([markdown])}
            color={colors.onAccent}
            preserveSoftBreaks
          />
        )}
        onOpen={() => props.onOpenThread(request.thread)}
        onReply={props.onReply}
        onShowText={(content) => setText({ open: true, content })}
        {...(choices.length > 0 ? { onMoreChoices: () => setChoosing(content) } : {})}
      />
      <AnsweringNote {...answering} />
      <FullTextSheet
        inWindow
        open={text?.open === true}
        content={text?.content ?? null}
        onClose={() => setText((shown) => shown && { ...shown, open: false })}
      />
      {request.kind === "approval" ? (
        <MoreChoices
          key={content}
          entry={entry}
          request={request}
          choices={choices}
          open={choosing === content && !disabled}
          onClose={() => setChoosing(null)}
        />
      ) : null}
    </View>
  );
}

/** The ways to allow more than this one request, away from the button that allows only it. */
function MoreChoices(props: {
  readonly entry: HomeWaitingEntry;
  readonly request: ApprovalRequest;
  readonly choices: ReturnType<typeof homeApprovalChoices>["others"];
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { entry, request } = props;
  const title = gt({ context: "button, shows further ways to allow a request" })`More choices`;
  return (
    <PhoneSheetWindow open={props.open} label={title} onClose={props.onClose}>
      <SheetTitle>{title}</SheetTitle>
      <SheetScroll>
        <SheetList
          rows={props.choices.map((option) => ({
            key: `${option.decision}:${option.scope ?? ""}:${option.label ?? ""}`,
            title:
              option.scope === "project"
                ? m(PROJECT_APPROVAL_LABEL)
                : (option.label ??
                  gt({
                    context: "choice, allows a request and all like it",
                  })`Allow all like it in this session`),
            detail: option.warning,
            onPress: () => {
              props.onClose();
              void homeAnswers.decide(entry, request, option.decision);
            },
          }))}
        />
      </SheetScroll>
    </PhoneSheetWindow>
  );
}
