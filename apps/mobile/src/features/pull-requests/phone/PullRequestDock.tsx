import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import {
  DOCK_HEIGHT,
  DOCK_LABEL_SIZE,
  DOCK_MARGIN,
  DockButton,
  dockButtonBox,
  DockGroup,
  DockLabel,
  DockNote,
  PhoneDock,
} from "../../../components/phone/PhoneDock";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PressMorph } from "../../../components/phone/PressMorph";
import { useLabelWidth, usePhoneColors } from "../../../components/phone/phoneTheme";
import { AndroidAnchoredMenu } from "../../../components/ui/AndroidAnchoredMenu.android";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { MERGE_METHODS } from "../pullRequestActions";
import type { usePullRequestAgentActions } from "../usePullRequestAgentActions";
import type { PullRequestParams } from "../usePullRequestDiff";
import { usePullRequestReviewDraft } from "../usePullRequestReviewDraft";
import type { PullRequestStackState } from "../usePullRequestStack";
import { mainStepOf, type MainStep } from "./mainStep";
import { usePhoneMerge } from "./usePhoneMerge";

const MERGE_ANYWAY = "merge-anyway";
const WAITS: ReadonlyArray<MainStep> = ["sending", "checking", "working"];

interface MainAction {
  readonly label: string;
  /** Without it the button only says why it waits. */
  readonly onPress?: () => void;
  /** The conversations to pick from before it starts. */
  readonly choices?: {
    readonly actions: ReadonlyArray<MenuAction>;
    readonly onPick: (id: string) => void;
  };
}

function useMainAction(
  props: DockProps,
  merge: ReturnType<typeof usePhoneMerge>,
): MainAction & { readonly step: MainStep } {
  const { pr, agent } = props;
  const gt = useGT();
  const { status, stateAction, checkingStack } = merge;
  const askable = agent.canAsk && !agent.disabled;
  const step = mainStepOf({
    pr,
    stage: merge.stage,
    working: merge.busy || merge.reading || stateAction.busy || checkingStack,
    connected: merge.permissions.connected,
    canBringBack: status?.action !== undefined,
    canMerge: merge.canMerge,
    lacking: merge.problems.length > 0,
    canAsk: askable,
    canContinue: askable || agent.threads.length > 0,
  });
  const byAgent = (task: "conflicts" | "feedback" | "ask", label: string): MainAction =>
    agent.chooseThread
      ? { label, choices: { actions: agent.threadActions(task), onPick: agent.select } }
      : { label, onPress: () => agent.start(task) };
  const action = ((): MainAction => {
    switch (step) {
      case "undo":
        return {
          label: gt({
            context: "button, takes a merge back before it goes out",
          })`Undo, about to merge`,
          onPress: merge.undo,
        };
      case "sending":
        return { label: gt`Merging…` };
      case "checking":
        return { label: gt`Not sure yet, checking…` };
      case "merged":
        return { label: gt({ context: "the pull request has been merged" })`Merged ✓` };
      case "queued":
        return { label: status?.label ?? gt`Queued to merge` };
      case "working":
        return { label: checkingStack ? gt`Checking stack…` : gt`Working…` };
      case "offline":
        return { label: gt`Reconnect to merge` };
      case "bring-back":
        return {
          label: status?.label ?? "",
          onPress: () => void (status?.action && stateAction.perform(status.action)),
        };
      case "merge":
        return {
          label:
            merge.layers > 1
              ? gt({
                  context: "button, merges a stack of pull requests",
                })`Good, merge all ${{ count: merge.layers }}`
              : gt({ context: "button, merges the pull request" })`Good, merge it`,
          onPress: merge.press,
        };
      case "resolve-conflicts":
        return byAgent(
          "conflicts",
          gt({ context: "button, an agent fixes the pull request" })`Let it fix that`,
        );
      case "fix":
        return byAgent(
          "feedback",
          gt({ context: "button, an agent fixes the pull request" })`Let it fix that`,
        );
      case "wait-for-checks":
        return {
          label: gt({ context: "button that waits, checks are running" })`Waiting for checks`,
        };
      case "continue":
        return byAgent("ask", gt({ context: "button, goes on with the work" })`Keep going`);
      case "nothing":
        return {
          label: status?.label ?? merge.problems[0] ?? merge.reason ?? gt`Merge unavailable`,
        };
    }
  })();
  return { ...action, step };
}

interface DockProps {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
  readonly stack: PullRequestStackState;
  readonly agent: ReturnType<typeof usePullRequestAgentActions>;
  readonly onHeightChange: (height: number) => void;
}

/** What a pull request asks of the user, always within reach at the bottom of its page. */
export function PullRequestDock(props: DockProps) {
  const { pr, params, stack } = props;
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const navigation = useNavigation();
  const merge = usePhoneMerge(props);
  const main = useMainAction(props, merge);
  const { draft } = usePullRequestReviewDraft(params);
  const { permissions, method, stage } = merge;
  const written = draft.comments.length;
  const open = (mode: "review" | "comment") =>
    navigation.navigate("PullRequestReview", { ...params, mode, reviewedHeadSha: pr.headSha });
  const says = [
    ...(permissions.canComment
      ? [
          {
            key: "comment",
            label: gt({ context: "button, writes a comment" })`Say something`,
            onPress: () => open("comment"),
          },
        ]
      : []),
    ...(permissions.verdicts.length > 0
      ? [
          {
            key: "review",
            label:
              written > 0
                ? gt({
                    context: "button, hands in a code review with the comments written so far",
                  })`Review · ${{ count: written }}`
                : gt({ context: "button, hands in a code review" })`Review`,
            onPress: () => open("review"),
          },
        ]
      : []),
  ];
  const ways: ReadonlyArray<MenuAction> =
    stage === null || stage === "queued"
      ? [
          ...merge.menuActions,
          ...(merge.canMerge && merge.problems.length > 0
            ? [
                {
                  id: MERGE_ANYWAY,
                  title: gt({
                    context: "button, merges although something is missing",
                  })`Merge anyway`,
                  image: "exclamationmark.triangle",
                },
              ]
            : []),
        ]
      : [];
  const canPick = ways.some((action) => !action.attributes?.disabled);
  const mainWidth = useMainWidth(main.label, WAITS.includes(main.step), canPick);
  const trouble = merge.ended ?? null;
  const why =
    permissions.connected && merge.status === null && stage === null && !merge.checkingStack
      ? merge.reason
      : null;
  return (
    <PhoneDock
      onHeightChange={props.onHeightChange}
      above={
        pr.state === "open" ? (
          <DockNote>
            <PhoneText
              size={12.5}
              weight="semibold"
              color={colors.textMuted}
              style={{ textAlign: "center" }}
            >
              {`${pr.repository} → ${pr.baseBranch}${method ? ` · ${m(MERGE_METHODS[method].title)}` : ""}`}
            </PhoneText>
            {trouble ? (
              <PhoneText size={13} color={colors.danger} style={{ textAlign: "center" }}>
                {trouble}
              </PhoneText>
            ) : why ? (
              <PhoneText size={13} color={colors.textMuted} style={{ textAlign: "center" }}>
                {why}
              </PhoneText>
            ) : null}
          </DockNote>
        ) : null
      }
      below={
        stack.error && stack.supportsStackActions ? (
          <View style={{ alignSelf: "center" }}>
            <PressMorph
              backgroundColor={colors.raised}
              radius={24}
              pressedRadius={13}
              onPress={stack.refresh}
              contentStyle={{ minHeight: 48, paddingHorizontal: 18 }}
            >
              <PhoneText size={14} weight="bold" color={colors.text}>
                {gt`Retry stack lookup`}
              </PhoneText>
            </PressMorph>
          </View>
        ) : null
      }
    >
      {says.length > 0 ? <DockGroup choices={says} /> : null}
      {/* The row asks a growing child for its width before it breaks lines, and the button inside
          would claim the whole line: an empty second one under the buttons. */}
      <View
        style={{
          flexDirection: "row",
          gap: MENU_GAP,
          flexGrow: 1,
          flexBasis: 0,
          minWidth: mainWidth,
        }}
      >
        <MainButton action={main} waiting={WAITS.includes(main.step)} joined={canPick} />
        {canPick ? (
          <AndroidAnchoredMenu
            title={gt`Merge options`}
            actions={ways}
            onPressAction={({ nativeEvent: { event } }) =>
              event === MERGE_ANYWAY ? merge.press() : merge.selectMenuAction(event)
            }
          >
            {(openMenu) => (
              <PressMorph
                accessibilityLabel={gt`Merge options`}
                backgroundColor={colors.raised}
                radius={18}
                pressedRadius={28}
                onPress={openMenu}
                style={{ boxShadow: colors.shadow }}
                contentStyle={{ width: MENU_WIDTH, minHeight: DOCK_HEIGHT }}
              >
                <SymbolView name="chevron.up" size={18} tintColor={colors.text} />
              </PressMorph>
            )}
          </AndroidAnchoredMenu>
        ) : null}
      </View>
    </PhoneDock>
  );
}

const MENU_WIDTH = 48;
const MENU_GAP = 4;
const SPINNER_ROOM = 28;

/** Less than this and the main button goes under the others. */
function useMainWidth(label: string, waiting: boolean, joined: boolean) {
  const { width } = useWindowDimensions();
  const text = useLabelWidth(label, DOCK_LABEL_SIZE);
  return Math.min(
    width - 2 * DOCK_MARGIN,
    text +
      2 * dockButtonBox(joined).paddingHorizontal +
      (waiting ? SPINNER_ROOM : 0) +
      (joined ? MENU_GAP + MENU_WIDTH : 0),
  );
}

function MainButton(props: {
  readonly action: MainAction;
  readonly waiting: boolean;
  /** Another button sits right beside it. */
  readonly joined: boolean;
}) {
  const { action } = props;
  const colors = usePhoneColors();
  const content = (color: string): ReactNode => (
    <>
      {props.waiting ? <AppActivityIndicator size={20} color={color} /> : null}
      <DockLabel color={color}>{action.label}</DockLabel>
    </>
  );
  if (!action.onPress && !action.choices)
    return (
      <View
        accessible
        accessibilityRole="button"
        accessibilityState={{ disabled: true, busy: props.waiting }}
        accessibilityLabel={action.label}
        accessibilityLiveRegion="polite"
        style={{
          ...dockButtonBox(props.joined),
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: DOCK_HEIGHT / 2,
          backgroundColor: colors.card,
          boxShadow: colors.shadow,
        }}
      >
        {content(colors.textMuted)}
      </View>
    );
  const button = (press: () => void) => (
    <DockButton accessibilityLabel={action.label} joined={props.joined} onPress={press}>
      {content(colors.onPrimary)}
    </DockButton>
  );
  return action.choices ? (
    <AndroidAnchoredMenu
      title={action.label}
      actions={action.choices.actions}
      onPressAction={({ nativeEvent }) => action.choices?.onPick(nativeEvent.event)}
      style={{ flex: 1 }}
    >
      {button}
    </AndroidAnchoredMenu>
  ) : (
    button(() => action.onPress?.())
  );
}
