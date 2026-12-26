import type { MenuAction } from "@react-native-menu/menu";
import { homeRequest, messageHeadline, seatNeedsUser } from "@t3tools/client-runtime/home-overview";
import {
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
} from "@t3tools/client-runtime/room-inbox";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { useGT } from "gt-react-native";
import { memo, useMemo, type ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";

import { Menu } from "../../../components/ui/Menu";
import type { ThreadRowFace, ThreadRowFaceContentProps } from "../../threads/thread-list-items";
import type { ThreadListCardGroupPosition } from "../../threads/thread-list-row-appearance";
import { ROOM_AVATAR_PATH, THREAD_AVATAR_PATH } from "./expressiveShapes";
import { ROW_GAP, rowCorners } from "./HomeRow";
import { PhoneText } from "./PhoneText";
import { usePhoneColors } from "./phoneTheme";

const AVATAR = 42;

const frame = (first: boolean, last: boolean): ViewStyle => ({
  ...rowCorners(first, last),
  marginHorizontal: 16,
  marginTop: first ? 0 : ROW_GAP,
  overflow: "hidden",
});
const FRAMES: Readonly<Record<ThreadListCardGroupPosition, ViewStyle>> = {
  solo: frame(true, true),
  first: frame(true, false),
  middle: frame(false, false),
  last: frame(false, true),
};

/** A short code such as "T3" stays whole; any other name gives its first character. */
export function avatarLetters(name: string): string {
  const title = name.trim();
  const code = /^[A-Z][A-Z0-9](?![A-Za-z0-9])/.exec(title);
  if (code) return code[0];
  return (
    [...title].find((char) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(char)) ?? "·"
  ).toLocaleUpperCase();
}

function Avatar(props: { readonly name: string; readonly room?: boolean }) {
  const colors = usePhoneColors();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: AVATAR, height: AVATAR, alignItems: "center", justifyContent: "center" }}
    >
      <Svg
        width={AVATAR}
        height={AVATAR}
        viewBox="-60 -60 120 120"
        style={{ position: "absolute" }}
      >
        <Path
          d={props.room ? ROOM_AVATAR_PATH : THREAD_AVATAR_PATH}
          fill={props.room ? colors.accent : colors.raised}
        />
      </Svg>
      <PhoneText
        size={15}
        weight="bold"
        allowFontScaling={false}
        color={props.room ? colors.onAccent : colors.text}
      >
        {avatarLetters(props.name)}
      </PhoneText>
    </View>
  );
}

function WaitingTag() {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View
      style={{
        flexShrink: 0,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 4,
        backgroundColor: colors.primary,
      }}
    >
      <PhoneText size={13} weight="bold" inControl color={colors.onPrimary}>
        {gt({ context: "tag on a conversation that waits for the user" })`Needs you`}
      </PhoneText>
    </View>
  );
}

function ChatLine(props: {
  readonly avatar: ReactNode;
  readonly title: string;
  readonly indicators?: ReactNode;
  readonly detail: string;
  readonly excerpt?: ReactNode;
  readonly waits: boolean;
  readonly unread?: boolean;
  readonly dimmed?: boolean;
  readonly time: string;
}) {
  const colors = usePhoneColors();
  return (
    <View
      style={{
        minHeight: 56,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 8,
        opacity: props.dimmed ? 0.6 : 1,
      }}
    >
      {props.avatar}
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <PhoneText
            size={15}
            weight="semibold"
            numberOfLines={1}
            color={colors.text}
            style={{ flexShrink: 1 }}
          >
            {props.title}
          </PhoneText>
          {props.indicators}
        </View>
        {props.excerpt ??
          (props.detail ? (
            <PhoneText size={13} numberOfLines={1} color={colors.textMuted}>
              {props.detail}
            </PhoneText>
          ) : null)}
      </View>
      {props.waits ? (
        <WaitingTag />
      ) : (
        <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
          {props.unread ? (
            <View
              style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary }}
            />
          ) : null}
          {props.time ? (
            <PhoneText
              size={13}
              inControl
              numberOfLines={1}
              color={colors.textMuted}
              style={{ maxWidth: 120 }}
            >
              {props.time}
            </PhoneText>
          ) : null}
        </View>
      )}
    </View>
  );
}

function ThreadContent(props: ThreadRowFaceContentProps) {
  const { statusLabel, thread } = props;
  const said = messageHeadline(thread.source.latestVisibleMessage?.text ?? "");
  const line = [props.roomTitle, said || statusLabel].filter(Boolean).join(" · ");
  return (
    <ChatLine
      avatar={props.checkbox ?? <Avatar name={thread.title} />}
      title={thread.title}
      indicators={props.indicators}
      detail={line}
      excerpt={props.searchExcerpt}
      waits={homeRequest(thread) !== null}
      unread={props.unread}
      dimmed={props.dimmed}
      time={props.snoozeWakeLabel ?? (props.timeLabel || (said ? (statusLabel ?? "") : ""))}
    />
  );
}

/** How threads look in the phone's list; their swipes, menu and selection stay the list's. */
export function useChatRowFace(): ThreadRowFace {
  const { card } = usePhoneColors();
  return useMemo(() => ({ frame: FRAMES, backgroundColor: card, Content: ThreadContent }), [card]);
}

const activityOf = (seat: RoomCardSeat) =>
  (seat.thread && resolveThreadActivityTimestamp(seat.thread)) ?? "";

/** The seat a room's line speaks for: one that waits, else the one that moved last. */
function speakingSeat(card: RoomCard, now: string): RoomCardSeat {
  const seats = roomCardSeats(card);
  return (
    seats.find((seat) => seatNeedsUser(seat, now)) ??
    seats.reduce((latest, seat) => (activityOf(seat) > activityOf(latest) ? seat : latest))
  );
}

export const ChatRoomRow = memo(function ChatRoomRow(props: {
  readonly card: RoomCard;
  readonly now: string;
  readonly timeLabel: string;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
  readonly onOpen: (card: RoomCard) => void;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { card } = props;
  const seat = speakingSeat(card, props.now);
  const said = messageHeadline(seat.thread?.source.latestVisibleMessage?.text ?? "");
  const detail = !said
    ? card.projectTitles.join(" · ")
    : seat.name
      ? gt`${{ name: seat.name }}: ${{ text: said }}`
      : said;
  const waits = seatNeedsUser(seat, props.now);
  const time =
    card.status === "paused"
      ? gt({ context: "room status" })`Paused`
      : card.status === "failed"
        ? gt({ context: "thread status" })`Failed`
        : props.timeLabel;
  const seatName = (member: RoomCardSeat) => member.name || gt`Room member`;
  const actions: MenuAction[] = [
    { id: card.lead.key, title: gt`Process`, subtitle: seatName(card.lead) },
    ...card.members.map((member) => ({ id: member.key, title: seatName(member) })),
  ];
  const openSeat = (key: string) => {
    const member = roomCardSeats(card).find((candidate) => candidate.key === key);
    if (member) props.onOpenSeat(member);
  };
  return (
    <View
      testID={`home-room-card-${card.key}`}
      style={[FRAMES[props.cardGroupPosition], { backgroundColor: colors.card }]}
    >
      <Menu
        actions={actions}
        title={card.title}
        shouldOpenOnLongPress
        onPressAction={({ nativeEvent }) => openSeat(nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            card.title,
            waits
              ? gt({ context: "tag on a conversation that waits for the user" })`Needs you`
              : "",
            detail,
            time,
          ]
            .filter(Boolean)
            .join(", ")}
          accessibilityActions={actions.map((action) => ({
            name: action.id ?? "",
            label: action.title,
          }))}
          onAccessibilityAction={(event) => openSeat(event.nativeEvent.actionName)}
          android_ripple={{ color: `${colors.text}22` }}
          onPress={() => props.onOpen(card)}
        >
          <ChatLine
            avatar={<Avatar name={card.title} room />}
            title={card.title}
            detail={detail}
            waits={waits}
            time={time}
          />
        </Pressable>
      </Menu>
    </View>
  );
});

/** A member whose thread this phone does not hold, such as on a machine it is not connected to. */
export const ChatSeatRow = memo(function ChatSeatRow(props: {
  readonly seat: RoomCardSeat;
  readonly roomTitle: string | null;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const name = props.seat.name || gt`Room member`;
  return (
    <View style={[FRAMES[props.cardGroupPosition], { backgroundColor: colors.card }]}>
      <Pressable
        accessibilityRole="button"
        android_ripple={{ color: `${colors.text}22` }}
        onPress={() => props.onOpenSeat(props.seat)}
      >
        <ChatLine
          avatar={<Avatar name={name} />}
          title={name}
          detail={props.roomTitle ?? ""}
          waits={props.seat.tone === "attention"}
          time=""
        />
      </Pressable>
    </View>
  );
});
