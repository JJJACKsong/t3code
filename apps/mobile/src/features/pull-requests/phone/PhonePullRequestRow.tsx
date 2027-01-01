import { pullRequestListRowsAreEqual } from "@t3tools/client-runtime/pull-request-list";
import { pullRequestStanding } from "@t3tools/client-runtime/pull-request-standing";
import { useGT, useMessages } from "gt-react-native";
import { memo } from "react";
import { View, type GestureResponderEvent } from "react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneRow } from "../../../components/phone/PhoneRow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { ROW_GAP, usePhoneColors } from "../../../components/phone/phoneTheme";
import { StandingShape } from "../../../components/phone/StandingShape";
import { RelativeTime } from "../../../components/RelativeTime";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import type { MenuProps } from "../../../components/ui/Menu.types";
import type { EnvironmentPullRequestListEntry } from "../pullRequestList";
import { pullRequestStandingLook } from "./standing";

interface PhonePullRequestRowProps {
  readonly item: EnvironmentPullRequestListEntry;
  /** The workspace, as the other pages call it. */
  readonly place: string;
  readonly first: boolean;
  readonly last: boolean;
  readonly busy: boolean;
  readonly onSelect: (item: EnvironmentPullRequestListEntry) => void;
  readonly getActions: (item: EnvironmentPullRequestListEntry) => MenuProps["actions"];
  readonly onAction: (item: EnvironmentPullRequestListEntry, action: string) => void;
}

/** One pull request: how it stands, where it belongs, and a sentence on what is next. */
export const PhonePullRequestRow = memo(
  function PhonePullRequestRow(props: PhonePullRequestRowProps) {
    const { item } = props;
    return (
      <View
        style={{
          paddingHorizontal: 16,
          paddingBottom: props.last ? 0 : ROW_GAP,
          opacity: props.busy ? 0.5 : 1,
        }}
      >
        <Menu
          shouldOpenOnLongPress
          title={`#${item.number} · ${item.repository}`}
          actions={props.getActions(item)}
          onPressAction={({ nativeEvent }) => props.onAction(item, nativeEvent.event)}
        >
          <RowBody {...props} onPress={() => props.onSelect(item)} />
        </Menu>
      </View>
    );
  },
  (previous, next) =>
    pullRequestListRowsAreEqual(previous.item, next.item) &&
    previous.place === next.place &&
    previous.first === next.first &&
    previous.last === next.last &&
    previous.busy === next.busy &&
    previous.onSelect === next.onSelect &&
    previous.onAction === next.onAction &&
    previous.getActions === next.getActions,
);

function RowBody(
  props: PhonePullRequestRowProps & {
    readonly onPress: (event: GestureResponderEvent) => void;
    /** Opens the menu around the row, which hands this in. */
    readonly onLongPress?: () => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const { item } = props;
  const standing = pullRequestStanding(item);
  const look = pullRequestStandingLook(item, m);
  const waitingForYourReview =
    item.state === "open" &&
    item.provider !== "bitbucket" &&
    item.viewerReviewRequested === true &&
    item.reviewDecision !== "approved" &&
    standing !== "review-requested";
  const number = `#${item.number}`;
  const detail = [
    look.sentence,
    waitingForYourReview ? gt`Waiting for your review` : null,
    item.stack ? gt`${{ position: item.stack.position }} of ${{ size: item.stack.size }}` : null,
    item.visibility === "private" ? gt`Private` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <PhoneRow
      still
      leading={<StandingShape tone={look.tone} icon={look.icon} size={38} />}
      overline={props.place}
      overlineEnd={number}
      title={item.title}
      titleLines={2}
      detail={detail}
      detailLines={2}
      first={props.first}
      last={props.last}
      disabled={props.busy}
      accessibilityLabel={[
        `${props.place} ${number}`,
        item.title,
        detail,
        gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
      ].join(", ")}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      trailing={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginRight: -8 }}>
          <PhoneText size={12.5} color={colors.textMuted}>
            <RelativeTime timestamp={item.updatedAt} />
          </PhoneText>
          <PhoneIconButton
            accessibilityLabel={gt`More for #${{ number: item.number }}`}
            disabled={props.busy}
            onPress={() => props.onLongPress?.()}
          >
            <SymbolView name="ellipsis" size={20} type="monochrome" tintColor={colors.textMuted} />
          </PhoneIconButton>
        </View>
      }
    />
  );
}
