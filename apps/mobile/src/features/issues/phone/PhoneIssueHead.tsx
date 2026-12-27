import type { IssueState, IssueSummary } from "@t3tools/contracts/issue";
import { closedAgo, openedAgo } from "@t3tools/client-runtime/relative-time";
import { issueStateName } from "@t3tools/client-runtime/issue-presentation";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { PhoneRows, type PhoneRowSpec } from "../../../components/phone/PhoneRows";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { StandingShape, type StandingTone } from "../../../components/phone/StandingShape";
import { RelativeTime } from "../../../components/RelativeTime";
import { issueStatus } from "../issuePresentation";
import { useIssueSentence } from "./useIssueSentence";

const toneOf = (state: IssueState): StandingTone =>
  state.category === "open"
    ? "good"
    : state.closeReason === undefined || state.closeReason === "completed"
      ? "done"
      : "calm";

/** What an issue is about and how it stands, then its state, who has it and its labels. */
export function PhoneIssueHead(props: {
  readonly issue: IssueSummary;
  /** The states it can move to from here. */
  readonly states: ReadonlyArray<IssueState>;
  readonly busy: boolean;
  readonly onMove: (state: string) => void;
  /** Absent where the user may not change them. */
  readonly onEditLabels: (() => void) | undefined;
  readonly onEditAssignees: (() => void) | undefined;
}) {
  const { issue, states, busy, onEditLabels, onEditAssignees } = props;
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const sentence = useIssueSentence(issue);
  const labels = issue.labels.map(({ name }) => name).join(", ");
  const people = issue.assignees.map((person) => person.name ?? person.login).join(", ");
  const rows: ReadonlyArray<PhoneRowSpec> = [
    {
      key: "state",
      title:
        states.length > 0
          ? gt`Change its status`
          : gt({ context: "row, how an issue stands" })`Status`,
      detail: busy ? gt`Saving…` : issueStateName(issue.state.name, m),
      ...(states.length > 0 && !busy
        ? {
            menu: {
              actions: states.map(({ name }) => ({ id: name, title: issueStateName(name, m) })),
              onPick: (picked: string) => {
                if (states.some(({ name }) => name === picked)) props.onMove(picked);
              },
            },
          }
        : {}),
    },
    {
      key: "assignees",
      title: gt`Assignees`,
      detail: people || gt({ context: "an issue nobody is assigned to" })`Nobody has it yet`,
      ...(onEditAssignees ? { onPress: onEditAssignees } : {}),
    },
    ...(labels || onEditLabels
      ? [
          {
            key: "labels",
            title: gt`Labels`,
            detail: labels || gt({ context: "an issue without labels" })`None yet`,
            ...(onEditLabels ? { onPress: onEditLabels } : {}),
          },
        ]
      : []),
  ];
  return (
    <View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
          paddingTop: 6,
          paddingHorizontal: 6,
          paddingBottom: 16,
        }}
      >
        <StandingShape
          tone={toneOf(issue.state)}
          icon={issueStatus(issue.state, m).icon}
          size={84}
        />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <PhoneText
            size={20}
            weight="bold"
            selectable
            accessibilityRole="header"
            color={colors.text}
          >
            {issue.title}
          </PhoneText>
          <PhoneText size={14} color={colors.textMuted}>
            {sentence}
          </PhoneText>
          <PhoneText size={12.5} color={colors.textMuted}>
            {issue.author?.login ?? gt`Unknown author`}
            {" · "}
            {issue.closedAt ? (
              <RelativeTime timestamp={issue.closedAt} sentence={closedAgo} />
            ) : (
              <RelativeTime timestamp={issue.createdAt} sentence={openedAgo} />
            )}
          </PhoneText>
        </View>
      </View>
      <PhoneRows rows={rows} />
    </View>
  );
}
