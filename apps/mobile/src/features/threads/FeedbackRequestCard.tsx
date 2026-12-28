import { T, msg, useMessages, useGT } from "gt-react-native";
import * as Function from "effect/Function";
import {
  feedbackCardPreview,
  feedbackConversationHint,
  feedbackPreviewFields,
  feedbackRequestDisplay,
  feedbackRequestFailureMessage,
  type FeedbackRequestItem,
  feedbackTraceLines,
  feedbackTraceSummary,
} from "@t3tools/client-runtime/feedback-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentFeedbackPreview } from "@t3tools/contracts/agentFeedback";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { RequestCard, SettledRequest } from "./RequestCard";

const TITLE = msg("Feedback for the T3 team");
const LOCK_SYMBOL: AppSymbolName = { ios: "lock", android: "lock" };

export function FeedbackRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
}) {
  const m = useMessages();
  const { item, visibility } = props.projectedItem;
  const [open, setOpen] = useState(false);
  if (item.type !== "feedback_request") return null;
  const display = feedbackRequestDisplay(item, visibility, m);
  if (display.kind === "pending") {
    return <PendingFeedbackRequest environmentId={props.environmentId} item={item} />;
  }
  const icon: AppSymbolName =
    display.kind === "pending-elsewhere"
      ? LOCK_SYMBOL
      : display.outcome === "sent"
        ? "checkmark"
        : "minus";
  return (
    <SettledRequest
      icon={icon}
      iconColor={props.iconColor}
      label={`${m(TITLE)} · ${display.label}`}
      expanded={open}
      onToggle={() => setOpen((value) => !value)}
    >
      {open ? <FeedbackPreview preview={item.preview} /> : null}
    </SettledRequest>
  );
}

function PendingFeedbackRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: FeedbackRequestItem;
}) {
  const m = useMessages();
  const gt = useGT();
  const answer = useAtomCommand(serverEnvironment.answerFeedbackRequest, {
    label: "answer feedback request",
    reportFailure: false,
  });
  const canAnswer = useAtomValue(
    serverEnvironment.answerFeedbackRequest.permissionAtom(props.environmentId),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [includeConversation, setIncludeConversation] = useState(false);
  // Two taps can land before a re-render; this guard is synchronous.
  const inFlight = useRef(false);

  const send = async (reply: "send" | "decline") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const result = await answer({
      environmentId: props.environmentId,
      input: {
        threadId: props.item.threadId,
        turnItemId: props.item.id,
        answer: reply,
        includeConversation,
      },
    }).finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    Function.pipe(
      squashAtomCommandFailure(result),
      (failure) => feedbackRequestFailureMessage(failure, m),
      setError,
    );
  };

  return (
    <RequestCard
      environmentId={props.environmentId}
      asks="feedback"
      title={gt`Send this report to the T3 team?`}
      effect={gt`This is everything that leaves your machine. Nothing is sent unless you tap Send.`}
      answers={{
        yes: {
          label: gt`Send`,
          disabled: submitting || !canAnswer,
          onPress: () => void send("send"),
        },
        no: {
          label: gt`Don't send`,
          disabled: submitting || !canAnswer,
          onPress: () => void send("decline"),
        },
        sending: submitting,
      }}
    >
      {props.item.conversationTrace !== undefined ? (
        <View className="flex-row items-center gap-3">
          <View className="flex-1 gap-0.5">
            <Text className="font-sans text-sm text-foreground">
              <T>Include the conversation</T>
            </Text>
            <Text className="font-sans text-xs text-foreground-muted">
              {feedbackConversationHint(props.item.conversationTrace, m)}
            </Text>
          </View>
          <ThemedSwitch
            accessibilityLabel={gt`Include the conversation`}
            disabled={submitting || !canAnswer}
            onValueChange={setIncludeConversation}
            value={includeConversation}
          />
        </View>
      ) : null}
      <FeedbackPreview preview={feedbackCardPreview(props.item, includeConversation)} />
      {error !== null ? (
        <Text accessibilityRole="alert" className="font-sans text-sm text-danger-foreground">
          {error}
        </Text>
      ) : !canAnswer ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>Only someone who can run agents on this machine can send or decline it.</T>
        </Text>
      ) : null}
    </RequestCard>
  );
}

function FeedbackPreview({ preview }: { readonly preview: AgentFeedbackPreview }) {
  const m = useMessages();
  const gt = useGT();

  const [outlineOpen, setOutlineOpen] = useState(false);
  return (
    <View className="gap-2">
      {feedbackPreviewFields(preview, m).map((field) => (
        <View key={field.label} className="gap-0.5">
          <Text className="font-sans text-xs text-foreground-muted">{field.label}</Text>
          <Text selectable className="font-sans text-sm text-foreground">
            {field.value}
          </Text>
        </View>
      ))}
      {preview.trace !== null ? (
        <View className="gap-1">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: outlineOpen }}
            onPress={() => setOutlineOpen((value) => !value)}
          >
            <Text className="font-sans text-xs text-foreground-muted">
              {feedbackTraceSummary(preview.trace, m)} · {outlineOpen ? gt`Hide` : gt`Show`}
            </Text>
          </Pressable>
          {outlineOpen
            ? feedbackTraceLines(preview.trace, m).map((entry) => (
                <View key={entry.key} className="gap-0.5">
                  <Text className="font-mono text-xs text-foreground-muted">{entry.line}</Text>
                  {entry.text !== undefined ? (
                    <Text selectable className="font-mono text-xs text-foreground">
                      {entry.text}
                    </Text>
                  ) : null}
                </View>
              ))
            : null}
        </View>
      ) : null}
    </View>
  );
}
