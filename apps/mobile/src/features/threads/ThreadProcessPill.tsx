import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ThreadFeedEntry,
  ThreadFeedWorkSummary,
} from "@t3tools/client-runtime/work-log/thread-feed";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { part, plural, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { PhoneText } from "../../components/phone/PhoneText";
import { usePhoneColors } from "../../components/phone/phoneTheme";
import { PressMorph } from "../../components/phone/PressMorph";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ThreadDisclosureChevron } from "./thread-work-log";
import { useRunFoldToggle } from "./useRunFoldToggle";
import { useVisibleSecondClock } from "./use-visible-second-clock";

type RunFold = Extract<ThreadFeedEntry, { type: "run-fold" }>;

const PILL_HEIGHT = 36;
const TOUCH_REACH = 6;
export const PROCESS_PILL_ROW_HEIGHT = PILL_HEIGHT + 2 * TOUCH_REACH;

/** What a turn did, on one line that opens its steps. */
export function ThreadProcessPill(props: {
  readonly entry: RunFold;
  /** Left out where the turn has nothing but its agents to show. */
  readonly work: ThreadFeedWorkSummary | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onToggle: (runId: RunId) => void;
  readonly onOpenAgents: (() => void) | undefined;
  readonly agentsLabel: string | null;
  /** Lets large text take a second line; the row is measured then instead of assumed. */
  readonly wraps: boolean;
  /** Something else that goes on beside the turn. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { entry } = props;
  const { loadFailed, loading, toggle } = useRunFoldToggle(props);
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 6,
        rowGap: 2 * TOUCH_REACH,
        paddingVertical: TOUCH_REACH,
      }}
    >
      {props.work ? (
        <Pill expanded={entry.expanded} busy={loading} wraps={props.wraps} onPress={toggle}>
          {entry.workingSince ? (
            <LiveWords
              environmentId={props.environmentId}
              startedAt={entry.workingSince}
              work={props.work}
            />
          ) : (
            <SettledWords
              label={entry.label}
              work={props.work}
              problem={loadFailed ? gt`Couldn't load work. Tap to retry.` : null}
            />
          )}
          {loading ? (
            <AppActivityIndicator size={14} color={colors.textMuted} />
          ) : (
            <ThreadDisclosureChevron
              expanded={entry.expanded}
              collapsedDirection="right"
              size={14}
              tintColor={colors.textMuted}
            />
          )}
        </Pill>
      ) : null}
      {props.agentsLabel && props.onOpenAgents ? (
        <Pill
          accessibilityLabel={gt`Open agents, ${{ agents: props.agentsLabel }}`}
          onPress={props.onOpenAgents}
        >
          <Words>{props.agentsLabel}</Words>
        </Pill>
      ) : null}
      {props.children}
    </View>
  );
}

/** The steps the reader's setting leaves out of the turn opened above, and a way to see them. */
export function StepsLeftOut(props: { readonly count: number; readonly onShow: () => void }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { count } = props;
  return (
    <PressMorph
      backgroundColor="transparent"
      radius={18}
      pressedRadius={11}
      onPress={props.onShow}
      style={{ alignSelf: "flex-start", maxWidth: "100%" }}
      contentStyle={{ minHeight: 48, flexDirection: "row", flexWrap: "wrap", columnGap: 6 }}
    >
      <PhoneText size={13} inControl color={colors.textMuted} style={{ flexShrink: 1 }}>
        {gt`${plural({ count }, { one: part`${{ count }} step not shown by your setting`, other: part`${{ count }} steps not shown by your setting` })}`}
      </PhoneText>
      <PhoneText size={13} weight="semibold" inControl color={colors.primaryText}>
        {`· ${gt({ context: "reveal the steps left out of a list" })`Show`}`}
      </PhoneText>
    </PressMorph>
  );
}

/** Holds the pill's place while the message is on its way. */
export function PendingProcessPill(props: { readonly children: string }) {
  const colors = usePhoneColors();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        justifyContent: "center",
        minHeight: PILL_HEIGHT,
        marginVertical: TOUCH_REACH,
        paddingHorizontal: 14,
        borderRadius: 18,
        backgroundColor: colors.card,
      }}
    >
      <Words>{props.children}</Words>
    </View>
  );
}

function Pill(props: {
  readonly accessibilityLabel?: string;
  readonly expanded?: boolean;
  readonly busy?: boolean;
  readonly wraps?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      {...(props.accessibilityLabel ? { accessibilityLabel: props.accessibilityLabel } : {})}
      accessibilityState={{
        ...(props.expanded === undefined ? {} : { expanded: props.expanded }),
        busy: props.busy === true,
      }}
      backgroundColor={colors.card}
      radius={18}
      pressedRadius={11}
      hitSlop={{ top: TOUCH_REACH, bottom: TOUCH_REACH }}
      onPress={props.onPress}
      style={{ maxWidth: "100%" }}
      contentStyle={{
        minHeight: PILL_HEIGHT,
        minWidth: 48,
        flexDirection: "row",
        flexWrap: props.wraps ? "wrap" : "nowrap",
        columnGap: 6,
        paddingHorizontal: 14,
        paddingVertical: 4,
      }}
    >
      {props.children}
    </PressMorph>
  );
}

function Words(props: { readonly shrinks?: boolean; readonly children: string }) {
  const colors = usePhoneColors();
  return (
    <PhoneText
      size={13}
      weight="semibold"
      inControl
      numberOfLines={1}
      color={colors.textMuted}
      style={{ flexShrink: props.shrinks ? 1 : 0, fontVariant: ["tabular-nums"] }}
    >
      {props.children}
    </PhoneText>
  );
}

function useCounts(work: ThreadFeedWorkSummary): ReadonlyArray<string> {
  const gt = useGT();
  const { failed, steps } = work;
  return [
    ...(steps
      ? [
          gt`${plural({ count: steps }, { one: part`${{ count: steps }} step`, other: part`${{ count: steps }} steps` })}`,
        ]
      : []),
    ...(failed > 0 ? [gt`${{ failed }} failed`] : []),
  ];
}

const joined = (parts: ReadonlyArray<string>) => parts.join(" · ");

function LiveWords(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string;
  readonly work: ThreadFeedWorkSummary;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = toServerClock(props.environmentId, useVisibleSecondClock(true));
  const seconds = Math.max(0, Math.floor((nowMs - Date.parse(props.startedAt)) / 1_000));
  const counts = useCounts(props.work);
  const elapsed = seconds > 0 ? [formatDuration(seconds * 1_000, messages)] : [];
  return (
    <>
      <Words shrinks>{props.work.doing ?? gt({ context: "the agent works" })`At work`}</Words>
      {elapsed.length + counts.length > 0 ? <Words>{joined([...elapsed, ...counts])}</Words> : null}
    </>
  );
}

function SettledWords(props: {
  readonly label: string;
  readonly work: ThreadFeedWorkSummary;
  readonly problem: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { elapsedMs } = props.work;
  const lead =
    props.work.part === "whole" && elapsedMs !== null
      ? gt({
          context: "an agent's finished turn",
        })`Worked for ${{ duration: formatDuration(elapsedMs, messages) }}`
      : props.label;
  const counts = useCounts(props.work);
  if (props.problem) return <Words shrinks>{joined([lead, props.problem])}</Words>;
  return (
    <>
      <Words shrinks>{lead}</Words>
      {counts.length > 0 ? <Words>{`· ${joined(counts)}`}</Words> : null}
    </>
  );
}
