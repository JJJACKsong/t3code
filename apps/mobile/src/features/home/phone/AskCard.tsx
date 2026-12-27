import { useAtom } from "@effect/atom-react";
import {
  homeApprovalChoices,
  homeRequestContent,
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
  type ApprovalTextScan,
  type ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { markdownPreview } from "@t3tools/shared/messageSummary";
import { proposedPlanTitle, stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { type EntryExitAnimationFunction } from "react-native-reanimated";

import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { useEnvironmentServerConfig } from "../../../state/entities";
import { useEnvironmentScope } from "../../../state/session";
import type { FullText } from "../../../components/phone/FullTextSheet";
import { collapse, REFLOW, useEntering } from "../../../components/phone/motion";
import {
  CardButton,
  CardButtons,
  CardQuestion,
  useAnswerLabels,
} from "../../../components/phone/CardParts";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { RoomMark } from "../../../components/phone/RoomMark";
import { QuestionSteps } from "./QuestionSteps";
import { useCardsAtRest } from "./useCardsAtRest";
import type { HomeRequests } from "./useHomeRequests";

export type ApprovalRequest = Extract<HomeActiveRequest, { kind: "approval" }>;

/** A reply the user types for a request, sent from the sheet. */
export interface ReplyTarget {
  readonly entry: HomeWaitingEntry;
  readonly request: Exclude<HomeActiveRequest, { kind: "plan" }>;
  /** Set when the reply answers one question of several. */
  readonly questionId?: string;
}

export interface AskCardProps {
  readonly entry: HomeWaitingEntry;
  readonly requests: HomeRequests;
  readonly workspace: string;
  readonly machineName: (environmentId: EnvironmentId) => string;
  readonly machineLink: (environmentId: EnvironmentId) => HomeEnvironmentLink;
  /** Names the machine on the card, where several are shown together. */
  readonly showsMachine: boolean;
  /** The cards on the page and what each asks, in order. */
  readonly arrangement: string;
  /** Nothing else that waits comes after it. */
  readonly last: boolean;
  readonly nowMs: number;
  readonly entering?: EntryExitAnimationFunction;
  readonly onOpen: () => void;
  readonly onOpenThread: (thread: ScopedThreadRef) => void;
  readonly onReply: (target: ReplyTarget) => void;
  readonly onShowText: (content: FullText) => void;
}

export function entryName(entry: HomeWaitingEntry): string {
  if (entry.room === null) return entry.thread?.title ?? "";
  return [entry.room.title, entry.room.seatName].filter(Boolean).join(" · ");
}

export function useWaitingLine(name: string, sinceMs: number | null, nowMs: number) {
  const gt = useGT();
  const m = useMessages();
  if (sinceMs === null || nowMs - sinceMs < 60_000) return gt`${{ name }}, just now`;
  const elapsed = formatElapsedDurationLabel(new Date(sinceMs).toISOString(), nowMs, m);
  return gt`${{ name }}, waiting ${{ elapsed }}`;
}

/** What an entry waits for, in a sentence, before or without the request itself. */
export function useWaitingQuestion(request: HomeWaitingEntry["request"]) {
  const gt = useGT();
  switch (request) {
    case "request":
      return gt`A guest's message waits for your approval.`;
    case "action":
      return gt`One step here only you can do.`;
    case "plan":
      return gt`The plan is ready. Take a look?`;
    default:
      return gt`It needs an answer from you.`;
  }
}

/**
 * Whether the card showed another request before and lost it to an answer given elsewhere, so the
 * user does not take this one for the one they were reading.
 */
function useReplacedElsewhere(request: HomeActiveRequest | null, states: HomeRequests["states"]) {
  const [shown, setShown] = useState({ key: request?.key ?? null, replaced: false });
  if (request === null || request.key === shown.key) return shown.replaced;
  const state = shown.key === null ? "sent" : states.get(shown.key);
  const replaced = state !== "sent" && state !== "sending";
  setShown({ key: request.key, replaced });
  return replaced;
}

export const ASK_CARD = { borderRadius: 28, padding: 16, overflow: "hidden" } as const;

/** Whether a request can be answered right now, and what to say when it cannot. */
export function useAnswering(
  request: HomeActiveRequest | null,
  on: {
    readonly environmentId: EnvironmentId;
    readonly machine: string;
    readonly link: HomeEnvironmentLink;
  },
  states: HomeRequests["states"],
) {
  const gt = useGT();
  const { link, machine } = on;
  const permitted = useEnvironmentScope(on.environmentId, AuthOrchestrationOperateScope);
  const state = request ? states.get(request.key) : undefined;
  const sending = state === "sending";
  const failed = state === "failed";
  const note =
    link === "syncing"
      ? gt`Connecting to ${{ machine }}…`
      : link === "offline"
        ? gt`${{ machine }} is not connected. You can answer once it is back.`
        : !permitted && request !== null
          ? gt`This connection cannot answer for you.`
          : failed
            ? gt`It did not go through. Try again.`
            : null;
  return { disabled: link !== "live" || !permitted || sending, sending, failed, note };
}

export function AnsweringNote(props: Omit<ReturnType<typeof useAnswering>, "disabled">) {
  const colors = usePhoneColors();
  return (
    <>
      {props.sending ? <SendingNote /> : null}
      {props.note ? (
        <PhoneText
          size={13}
          accessibilityLiveRegion="polite"
          accessibilityRole={props.failed ? "alert" : undefined}
          weight={props.failed ? "bold" : "regular"}
          color={colors.onAccent}
          style={{ marginTop: 10 }}
        >
          {props.note}
        </PhoneText>
      ) : null}
    </>
  );
}

const SENDING_NOTE_MS = 500;

/** One thing that waits on the user, with the ways to deal with it right there. */
export function AskCard(props: AskCardProps) {
  const gt = useGT();
  const colors = usePhoneColors();
  const entering = useEntering(props.entering);
  const atRest = useCardsAtRest(props.arrangement);
  const { entry, requests } = props;
  const loaded = requests.requests.get(entry.key);
  const request = loaded?.request ?? null;
  // The card speaks for the thread an answer reaches, which may be a subagent on another machine.
  const { environmentId } = request?.thread ?? entry;
  const child = request?.child ?? null;
  const machine = props.machineName(environmentId);
  const link = props.machineLink(environmentId);
  const answering = useAnswering(request, { environmentId, machine, link }, requests.states);
  const elsewhere = environmentId !== entry.environmentId;
  const who = useWaitingLine(
    [props.workspace, child === null ? entryName(entry) : child.title].join(" · "),
    child !== null && request?.kind === "approval"
      ? Date.parse(request.approval.createdAt)
      : entry.sinceMs,
    props.nowMs,
  );
  const replaced = useReplacedElsewhere(request, requests.states);
  const onOpen = () =>
    child !== null && request !== null ? props.onOpenThread(request.thread) : props.onOpen();
  return (
    <Animated.View
      pointerEvents={atRest ? "auto" : "none"}
      layout={REFLOW}
      entering={entering}
      exiting={collapse}
      style={{
        ...ASK_CARD,
        backgroundColor: colors.accent,
        marginBottom: props.last ? 0 : 8,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Opens the conversation`}
        onPress={onOpen}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {entry.room ? (
            <RoomMark people={entry.room.seatCount} size={26} color={colors.onAccent} />
          ) : null}
          <PhoneText
            size={13}
            numberOfLines={4}
            color={colors.onAccent}
            style={{ flexShrink: 1, opacity: 0.85 }}
          >
            {who}
          </PhoneText>
        </View>
        {props.showsMachine || elsewhere ? (
          <PhoneText size={13} weight="bold" color={colors.onAccent}>
            {gt`Runs on ${{ machine }}`}
          </PhoneText>
        ) : null}
        {child === null ? null : (
          <PhoneText size={13} numberOfLines={2} color={colors.onAccent} style={{ opacity: 0.85 }}>
            {elsewhere
              ? gt`Handed over by ${{ name: entryName(entry) }} on ${{ machine: props.machineName(entry.environmentId) }}`
              : gt`Handed over by ${{ name: entryName(entry) }}`}
          </PhoneText>
        )}
      </Pressable>
      {replaced ? (
        <PhoneText
          size={13}
          weight="bold"
          accessibilityLiveRegion="polite"
          color={colors.onAccent}
          style={{ marginTop: 6 }}
        >
          {gt`The last one was already dealt with. This is a new one.`}
        </PhoneText>
      ) : null}
      {request === null ? (
        <Unanswerable entry={entry} loading={loaded?.loaded === false} onOpen={onOpen} />
      ) : (
        <Answer
          entry={entry}
          request={request}
          answers={requests}
          disabled={answering.disabled}
          onOpen={onOpen}
          onReply={props.onReply}
          onShowText={props.onShowText}
        />
      )}
      <AnsweringNote {...answering} />
    </Animated.View>
  );
}

/** Says that an answer is on its way, once it takes long enough to wonder. */
function SendingNote() {
  const gt = useGT();
  const colors = usePhoneColors();
  const [late, setLate] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits on the clock, so an answer that lands at once does not make the card jump
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SENDING_NOTE_MS);
    return () => clearTimeout(timer);
  }, []);
  return late ? (
    <PhoneText
      size={13}
      accessibilityLiveRegion="polite"
      color={colors.onAccent}
      style={{ marginTop: 10 }}
    >
      {gt`Sending…`}
    </PhoneText>
  ) : null;
}

interface AnswerProps<R extends HomeActiveRequest = HomeActiveRequest> {
  readonly entry: HomeWaitingEntry;
  readonly request: R;
  readonly answers: Pick<HomeRequests, "decide" | "advance" | "dismiss" | "confirmPlan">;
  readonly disabled: boolean;
  /**
   * Set where the card is in the conversation it asks from: it has the room to show everything,
   * and draws the agent's markdown with this.
   */
  readonly renderMarkdown?: (markdown: string) => ReactNode;
  /** The draft that is open in a message box under the card, which already shows its words. */
  readonly openDraftKey?: string | null | undefined;
  readonly onOpen: () => void;
  readonly onReply: (target: ReplyTarget) => void;
  readonly onShowText: (content: FullText) => void;
  /** Shows the choices that cover more than this one request. */
  readonly onMoreChoices?: (request: ApprovalRequest) => void;
}

/** What a request asks and the buttons that answer it. */
export function Answer(props: AnswerProps) {
  // Keyed, so a press that began on what it asked before never answers what it asks now.
  return <AnswerNow key={homeRequestContent(props.request)} {...props} />;
}

function AnswerNow(props: AnswerProps) {
  const { entry, request } = props;
  switch (request.kind) {
    case "question":
      return (
        <QuestionSteps
          entry={entry}
          request={request}
          answers={props.answers}
          disabled={props.disabled}
          renderMarkdown={props.renderMarkdown}
          openDraftKey={props.openDraftKey}
          onOpen={props.onOpen}
          onReply={(questionId) => props.onReply({ entry, request, questionId })}
        />
      );
    case "approval":
      return <Approval {...props} request={request} />;
    case "plan":
      return <Plan {...props} request={request} />;
  }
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

const IN_THREAD = { length: 4_000, namedRuns: 200, tailLength: 1_000, tailNamedRuns: 50 };
/** What Home's card shows of a text that is too long for it: how it begins and how it ends. */
const BEGINNING = { length: 160, lines: 4 };
const END = { length: 80, lines: 2 };

function homeTextLimit(text: string) {
  const lines = (part: string) => part.split("\n");
  const length = BEGINNING.length + END.length;
  const fits = text.length <= length && lines(text).length <= BEGINNING.lines + END.lines;
  const beginning = lines(text.slice(0, BEGINNING.length)).slice(0, BEGINNING.lines);
  const end = lines(text.slice(-END.length)).slice(-END.lines);
  const tailLength = end.join("\n").length;
  return {
    length: fits ? length : beginning.join("\n").length + tailLength,
    namedRuns: 20,
    tailLength,
    tailNamedRuns: 10,
  };
}

/** The last text of a request that was opened in full, on Home or in its conversation. */
const readTextAtom = Atom.family((_requestKey: string) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive),
);

function Approval(props: AnswerProps<ApprovalRequest>) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const labels = useAnswerLabels();
  const { answers, entry, onMoreChoices, request } = props;
  const inThread = props.renderMarkdown !== undefined;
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
  const [readText, setReadText] = useAtom(readTextAtom(request.key));
  const scan = approvalTextParts(detail, inThread ? IN_THREAD : homeTextLimit(detail));
  const seeAll = isCode ? gt`See the full command` : gt`See all of it`;
  const showAll = () =>
    props.onShowText({
      title: question,
      text: detail,
      code: isCode,
      onRead: () => setReadText(detail),
    });
  const offersMore = onMoreChoices !== undefined && choices.others.length > 0;
  // Nothing is allowed on the strength of a text that was only shown in part.
  const mustRead =
    scan.hiddenLength > 0 && readText !== detail && (choices.accept !== null || offersMore);
  // The message box of a conversation speaks to that conversation, not to its subagents, and
  // where a refusal takes no words they follow as a message, which only that conversation gets.
  const takesReply =
    choices.decline !== null &&
    (request.child === null ? entry.thread !== null : choices.takesFeedback && !inThread);
  const refuse =
    choices.decline === null ? null : (
      <CardButton
        label={labels.no}
        disabled={disabled}
        onPress={() => void answers.decide(entry, request, choices.decline!)}
      />
    );
  const showsMore = offersMore && !mustRead;
  const moreIsMain = showsMore && choices.accept === null;
  const moreChoices = showsMore ? (
    <CardButton
      primary={moreIsMain}
      even
      label={gt({ context: "button, shows further ways to allow a request" })`More choices`}
      disabled={disabled}
      onPress={() => onMoreChoices?.(request)}
    />
  ) : null;
  const main = mustRead ? (
    <CardButton primary even label={seeAll} onPress={showAll} />
  ) : choices.accept !== null ? (
    <CardButton
      primary
      even
      label={labels.yes}
      disabled={disabled}
      onPress={() => void answers.decide(entry, request, "accept")}
    />
  ) : moreIsMain ? (
    moreChoices
  ) : inThread ? null : (
    <CardButton primary even label={labels.open} onPress={props.onOpen} />
  );
  const more = moreIsMain ? null : moreChoices;
  const reply =
    inThread && request.child === null && choices.decline === null ? null : (
      <CardButton
        label={
          takesReply
            ? choices.takesFeedback
              ? labels.reply
              : labels.refuseAndTell
            : gt({ context: "button, opens the conversation to reply" })`Reply`
        }
        disabled={takesReply && disabled}
        onPress={() => (takesReply ? props.onReply({ entry, request }) : props.onOpen())}
      />
    );
  return (
    <>
      <CardQuestion>{question}</CardQuestion>
      {detail ? (
        <TextPreview
          code={isCode}
          moreLabel={scan.hiddenLength > 0 && !mustRead ? seeAll : undefined}
          hint={seeAll}
          onPress={showAll}
          text={wordsOf(scan.parts)}
          leftOut={scan.hiddenLength}
          end={wordsOf(scan.tail)}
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
          {inThread
            ? gt`The agent stopped before you answered. Send it a message to start it again.`
            : gt`The agent stopped before you answered. Open the conversation to start it again.`}
        </PhoneText>
      )}
      <View style={{ gap: 6 }}>
        {main || refuse ? (
          <CardButtons>
            {main}
            {refuse}
          </CardButtons>
        ) : null}
        {reply || more ? (
          <CardButtons>
            {reply}
            {more}
          </CardButtons>
        ) : null}
      </View>
    </>
  );
}

const PLAN = { length: 600, namedRuns: 40, tailLength: 0, tailNamedRuns: 0 };

/** The card shows how a plan begins; all of it is in the conversation. */
function Plan(props: AnswerProps<Extract<HomeActiveRequest, { kind: "plan" }>>) {
  const gt = useGT();
  const labels = useAnswerLabels();
  const { answers, entry, request } = props;
  const { markdown } = request.plan;
  const startsPlans =
    useEnvironmentServerConfig(request.thread.environmentId)?.environment.capabilities
      .planImplement === true;
  const title = proposedPlanTitle(markdown);
  return (
    <>
      <CardQuestion>{gt`The plan is ready. Take a look?`}</CardQuestion>
      <TextPreview
        title={title ?? gt`Proposed plan`}
        text={wordsOf(
          approvalTextParts(markdownPreview(stripDisplayedPlanMarkdown(markdown)), PLAN).parts,
        )}
        lines={6}
        code={false}
        hint={gt`Opens the conversation`}
        onPress={props.onOpen}
      />
      <CardButtons>
        {startsPlans ? (
          <CardButton
            primary
            label={labels.startPlan}
            disabled={props.disabled}
            onPress={() => void answers.confirmPlan(entry, request)}
          />
        ) : null}
        <CardButton primary={!startsPlans} label={labels.open} onPress={props.onOpen} />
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
  const asks = useWaitingQuestion(props.entry.request);
  return (
    <>
      <CardQuestion>{props.loading ? gt`Loading what it asks…` : asks}</CardQuestion>
      <CardButtons>
        <CardButton primary label={labels.open} onPress={props.onOpen} />
      </CardButtons>
    </>
  );
}

const wordsOf = (parts: ApprovalTextScan["parts"]) => parts.map((part) => part.text).join("");

function TextPreview(props: {
  readonly title?: string;
  readonly text: string;
  /** Characters missing between `text` and `end`. */
  readonly leftOut?: number;
  readonly end?: string;
  readonly code: boolean;
  readonly lines?: number;
  readonly moreLabel?: string | undefined;
  readonly hint: string;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { leftOut = 0, moreLabel, text } = props;
  const words = {
    size: 13,
    lineHeight: 1.45,
    className: props.code ? "font-mono" : undefined,
    color: colors.onAccent,
  } as const;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={props.hint}
      onPress={props.onPress}
      style={{
        marginBottom: 14,
        borderRadius: 16,
        paddingHorizontal: 12,
        paddingVertical: 10,
        backgroundColor: themeColorWithAlpha(colors.onAccent, 0.08),
      }}
    >
      {props.title ? (
        <PhoneText size={13} weight="bold" lineHeight={1.45} color={colors.onAccent}>
          {props.title}
        </PhoneText>
      ) : null}
      {text ? (
        <PhoneText {...words} numberOfLines={props.lines}>
          {text}
        </PhoneText>
      ) : null}
      {leftOut > 0 ? (
        <>
          <PhoneText
            size={13}
            weight="bold"
            color={colors.onAccent}
            style={{ marginVertical: 4, opacity: 0.85 }}
          >
            {gt`${plural(
              { count: leftOut },
              {
                one: part`${{ count: leftOut }} character left out`,
                other: part`${{ count: leftOut }} characters left out`,
              },
            )}`}
          </PhoneText>
          <PhoneText {...words}>{props.end}</PhoneText>
        </>
      ) : null}
      {moreLabel ? (
        <PhoneText size={13} weight="bold" color={colors.onAccent} style={{ marginTop: 8 }}>
          {moreLabel}
        </PhoneText>
      ) : null}
    </Pressable>
  );
}
