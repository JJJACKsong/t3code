import {
  homeApprovalChoices,
  type HomeActiveRequest,
  type HomeEnvironmentLink,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import { formatElapsedDurationLabel } from "@t3tools/client-runtime/relative-time";
import {
  approvalTextParts,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
  type ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";
import Animated, { type EntryExitAnimationFunction } from "react-native-reanimated";

import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { useEnvironmentScope } from "../../../state/session";
import type { FullText } from "./FullTextSheet";
import { APPEAR, collapse, REFLOW } from "./motion";
import { CardButton, CardButtons, CardQuestion, useAnswerLabels } from "./CardParts";
import { PhoneText } from "./PhoneText";
import { usePhoneColors } from "./phoneTheme";
import { QuestionSteps } from "./QuestionSteps";
import type { HomeRequests } from "./useHomeRequests";

/** A reply the user types for a request, sent from the sheet. */
export interface ReplyTarget {
  readonly entry: HomeWaitingEntry;
  readonly request: HomeActiveRequest;
  /** Set when the reply answers one question of several. */
  readonly questionId?: string;
}

export interface AskCardProps {
  readonly entry: HomeWaitingEntry;
  readonly requests: HomeRequests;
  readonly link: HomeEnvironmentLink;
  readonly machine: string;
  /** Names the machine on the card, where several are shown together. */
  readonly showsMachine: boolean;
  readonly nowMs: number;
  readonly entering?: EntryExitAnimationFunction;
  readonly onOpen: () => void;
  /** Takes a plan off the page without an answer. */
  readonly onPutAway: (thread: EnvironmentThreadShell) => void;
  readonly onReply: (target: ReplyTarget) => void;
  readonly onShowText: (content: FullText) => void;
}

export function entryName(entry: HomeWaitingEntry): string {
  if (entry.room === null) return entry.thread?.title ?? "";
  return [entry.room.title, entry.room.seatName].filter(Boolean).join(" · ");
}

export function useWaitingLine(entry: HomeWaitingEntry, nowMs: number, machine: string | null) {
  const gt = useGT();
  const m = useMessages();
  const name = [entryName(entry), machine].filter(Boolean).join(" · ");
  if (entry.sinceMs === null || nowMs - entry.sinceMs < 60_000) return gt`${{ name }}, just now`;
  const elapsed = formatElapsedDurationLabel(new Date(entry.sinceMs).toISOString(), nowMs, m);
  return gt`${{ name }}, waiting ${{ elapsed }}`;
}

/** One thing that waits on the user, with the ways to deal with it right there. */
export function AskCard(props: AskCardProps) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { entry, requests } = props;
  const loaded = requests.requests.get(entry.key);
  const request = loaded?.request ?? null;
  const environmentId = request?.thread.environmentId ?? entry.environmentId;
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const state = request ? requests.states.get(request.key) : undefined;
  const who = useWaitingLine(entry, props.nowMs, props.showsMachine ? props.machine : null);
  const online = props.link === "live";
  const sending = state === "sending" || state === "sent";
  const disabled = !online || !permitted || sending;
  const note = !online
    ? props.link === "syncing"
      ? gt`Connecting to ${{ machine: props.machine }}…`
      : gt`${{ machine: props.machine }} is not connected. You can answer once it is back.`
    : !permitted && request !== null
      ? gt`This connection cannot answer for you.`
      : state === "failed"
        ? gt`It did not go through. Try again.`
        : null;
  return (
    <Animated.View
      layout={REFLOW}
      entering={props.entering ?? APPEAR}
      exiting={collapse}
      style={{
        backgroundColor: colors.accent,
        borderRadius: 28,
        padding: 16,
        marginBottom: 8,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Opens the conversation`}
        onPress={props.onOpen}
      >
        <PhoneText size={13} numberOfLines={2} color={colors.onAccent} style={{ opacity: 0.85 }}>
          {who}
        </PhoneText>
      </Pressable>
      {request?.kind === "question" ? (
        <QuestionSteps
          key={request.key}
          entry={entry}
          request={request}
          requests={requests}
          disabled={disabled}
          onOpen={props.onOpen}
          onReply={(questionId) => props.onReply({ entry, request, questionId })}
        />
      ) : request?.kind === "approval" ? (
        <Approval {...props} request={request} disabled={disabled} />
      ) : request?.kind === "plan" ? (
        <Plan {...props} request={request} disabled={disabled} />
      ) : (
        <Unanswerable entry={entry} loading={loaded?.loaded === false} onOpen={props.onOpen} />
      )}
      {note ? (
        <PhoneText
          size={13}
          accessibilityLiveRegion="polite"
          accessibilityRole={state === "failed" ? "alert" : undefined}
          weight={state === "failed" ? "bold" : "regular"}
          color={colors.onAccent}
          style={{ marginTop: 10 }}
        >
          {note}
        </PhoneText>
      ) : null}
    </Animated.View>
  );
}

function useApprovalQuestion(approval: ThreadPendingApproval) {
  const gt = useGT();
  const m = useMessages();
  if (approval.pushHooks) return m(PUSH_HOOKS_APPROVAL_QUESTION);
  switch (approval.requestKind) {
    case "command":
      return gt`Run this command?`;
    case "file-read":
      return gt`Read this file?`;
    case "file-change":
      return gt`Make this change?`;
    case "mcp-elicitation":
    case "permission":
      return approval.appName ? gt`Let ${{ app: approval.appName }} do this?` : gt`Allow this?`;
  }
}

const PREVIEW = { length: 600, namedRuns: 40, tailLength: 0, tailNamedRuns: 0 };
/** Past this a preview may be cut on a narrow phone, so the whole text is one tap away. */
const FITS_PREVIEW = 90;

function Approval(
  props: AskCardProps & {
    readonly request: Extract<HomeActiveRequest, { kind: "approval" }>;
    readonly disabled: boolean;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const labels = useAnswerLabels();
  const { entry, request, requests } = props;
  const { approval } = request;
  const choices = homeApprovalChoices(approval);
  const question = useApprovalQuestion(approval);
  const rows = approval.pushHooks ? pushHooksApprovalRows(approval.pushHooks, m) : null;
  const detail = rows
    ? rows.map((row) => `${row.label}: ${row.name ? `${row.name}  ` : ""}${row.code}`).join("\n")
    : (approval.detail ?? "");
  const isCode = approval.requestKind === "command" || rows !== null;
  const why = approval.fullAccessOverride
    ? fullAccessOverrideExplanation(approval.fullAccessOverride, m)
    : null;
  const disabled = props.disabled || approval.responseCapability !== "live";
  return (
    <>
      <CardQuestion>{question}</CardQuestion>
      {detail ? (
        <TextPreview
          text={detail}
          code={isCode}
          moreLabel={isCode ? gt`See the full command` : gt`See all of it`}
          onShow={() => props.onShowText({ title: question, text: detail, code: isCode })}
        />
      ) : null}
      {[approval.reason, choices.acceptWarning, why].map((line) =>
        line ? (
          <PhoneText key={line} size={13} color={colors.onAccent} style={{ marginBottom: 10 }}>
            {line}
          </PhoneText>
        ) : null,
      )}
      {approval.responseCapability === "live" ? null : (
        <PhoneText size={13} color={colors.onAccent} style={{ marginBottom: 10 }}>
          {gt`The agent stopped before you answered. Open the conversation to start it again.`}
        </PhoneText>
      )}
      <CardButtons>
        {choices.accept === null ? (
          <CardButton primary label={labels.open} onPress={props.onOpen} />
        ) : (
          <CardButton
            primary
            label={labels.yes}
            disabled={disabled}
            onPress={() => void requests.decide(entry, request, "accept")}
          />
        )}
        {choices.decline === null ? null : (
          <CardButton
            label={labels.no}
            disabled={disabled}
            onPress={() => void requests.decide(entry, request, choices.decline!)}
          />
        )}
        <CardButton
          label={labels.reply}
          disabled={choices.takesFeedback && disabled}
          onPress={() =>
            choices.takesFeedback ? props.onReply({ entry, request }) : props.onOpen()
          }
        />
      </CardButtons>
    </>
  );
}

function Plan(
  props: AskCardProps & {
    readonly request: Extract<HomeActiveRequest, { kind: "plan" }>;
    readonly disabled: boolean;
  },
) {
  const gt = useGT();
  const labels = useAnswerLabels();
  const { entry, request, requests } = props;
  const { markdown } = request.plan;
  const title = proposedPlanTitle(markdown) ?? gt`Proposed plan`;
  return (
    <>
      <CardQuestion>{gt`The plan is ready. Go with it?`}</CardQuestion>
      <TextPreview
        text={title}
        code={false}
        moreLabel={gt`See the full plan`}
        alwaysOffersMore
        onShow={() => props.onShowText({ title, text: markdown, code: false })}
      />
      <CardButtons>
        <CardButton
          primary
          label={labels.yes}
          disabled={props.disabled}
          onPress={() => void requests.answerPlan(entry, request)}
        />
        <CardButton
          label={labels.no}
          disabled={props.disabled}
          onPress={() => {
            if (entry.thread) props.onPutAway(entry.thread);
          }}
        />
        <CardButton
          label={labels.reply}
          disabled={props.disabled}
          onPress={() => props.onReply({ entry, request })}
        />
      </CardButtons>
    </>
  );
}

function Unanswerable(props: {
  readonly entry: HomeWaitingEntry;
  readonly loading: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const labels = useAnswerLabels();
  const { request } = props.entry;
  return (
    <>
      <CardQuestion>
        {props.loading
          ? gt`Loading what it asks…`
          : request === "request"
            ? gt`A guest's message waits for your approval.`
            : request === "action"
              ? gt`One step here only you can do.`
              : request === "plan"
                ? gt`The plan is ready. Go with it?`
                : gt`It needs an answer from you.`}
      </CardQuestion>
      <CardButtons>
        <CardButton primary label={labels.open} onPress={props.onOpen} />
      </CardButtons>
    </>
  );
}

function TextPreview(props: {
  readonly text: string;
  readonly code: boolean;
  readonly moreLabel: string;
  readonly alwaysOffersMore?: boolean;
  readonly onShow: () => void;
}) {
  const colors = usePhoneColors();
  const { text } = props;
  const { parts } = approvalTextParts(text, PREVIEW);
  const offersMore = props.alwaysOffersMore || text.length > FITS_PREVIEW || text.includes("\n");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={offersMore ? props.moreLabel : undefined}
      onPress={props.onShow}
      style={{
        marginBottom: 14,
        borderRadius: 16,
        paddingHorizontal: 12,
        paddingVertical: 10,
        backgroundColor: themeColorWithAlpha(colors.onAccent, 0.08),
      }}
    >
      <PhoneText
        size={13}
        lineHeight={1.45}
        numberOfLines={6}
        className={props.code ? "font-mono" : undefined}
        color={colors.onAccent}
      >
        {parts.map((part) => part.text).join("")}
      </PhoneText>
      {offersMore ? (
        <PhoneText size={13} weight="bold" color={colors.onAccent} style={{ marginTop: 8 }}>
          {props.moreLabel}
        </PhoneText>
      ) : null}
    </Pressable>
  );
}
