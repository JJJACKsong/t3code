import { useAtomValue } from "@effect/atom-react";
import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { ProjectFavicon } from "../../../components/ProjectFavicon";
import type { MenuAction } from "@react-native-menu/menu";
import { homeThreadRuns, seatNeedsUser } from "@t3tools/client-runtime/home-overview";
import {
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
} from "@t3tools/client-runtime/room-inbox";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { part, plural, useGT } from "gt-react-native";
import { memo, useMemo, type ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import {
  ProgressWave,
  ROW_MIN_HEIGHT,
  ROW_PADDING,
  RowText,
} from "../../../components/phone/PhoneRow";
import { PhoneText } from "../../../components/phone/PhoneText";
import {
  FAST_SPRING,
  ROW_GAP,
  rowCorners,
  tapHaptic,
  usePhoneColors,
} from "../../../components/phone/phoneTheme";
import { PressMorph } from "../../../components/phone/PressMorph";
import { WorkspaceIcon } from "../../../components/phone/WorkspaceIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import type { ThreadRowFace, ThreadRowFaceContentProps } from "../../threads/thread-list-items";
import type { ThreadListCardGroupPosition } from "../../threads/thread-list-row-appearance";
import { threadRowOverline, type ThreadRowPlace } from "../../threads/threadRowPlace";
import { awayEnvironmentIdsAtom } from "./useHomeOverview";
import type { HomeWorkspaceHeadingItem, HomeWorkspaceMoreItem } from "../homeGroupFirstList";

const ROW_ICON = 36;
const HEADING_GAP = 8;

const frame = (first: boolean, last: boolean): ViewStyle => ({
  ...rowCorners(first, last),
  marginHorizontal: 16,
  marginTop: first ? HEADING_GAP : ROW_GAP,
  overflow: "hidden",
});
const FRAMES: Readonly<Record<ThreadListCardGroupPosition, ViewStyle>> = {
  solo: frame(true, true),
  first: frame(true, false),
  middle: frame(false, false),
  last: frame(false, true),
};

/** What waits stands out in the accent color, for as long as it can be answered. */
const standsOut = (place: ThreadRowPlace | undefined) => place?.waits === true && !place.away;

function WaitingTag(props: { readonly away: boolean }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { away } = props;
  return (
    <View
      style={{
        flexShrink: 0,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 4,
        backgroundColor: away ? colors.raised : colors.primary,
      }}
    >
      <PhoneText
        size={13}
        weight="bold"
        inControl
        color={away ? colors.textMuted : colors.onPrimary}
      >
        {gt({ context: "tag on a conversation that waits for the user" })`Needs you`}
      </PhoneText>
    </View>
  );
}

function ChatLine(props: {
  /** Stands in for the icon while rows are being selected. */
  readonly checkbox?: ReactNode;
  readonly place: ThreadRowPlace | undefined;
  readonly title: string;
  readonly indicators?: ReactNode;
  readonly detail: string;
  readonly excerpt?: ReactNode;
  /** What the running work has come to, or null while it does not run. */
  readonly progressKey?: string | null;
  readonly unread?: boolean;
  readonly dimmed?: boolean;
  readonly time: string;
}) {
  const colors = usePhoneColors();
  const { place } = props;
  const waits = place?.waits === true;
  const overline = threadRowOverline(place);
  const accented = standsOut(place);
  const color = accented ? colors.onAccent : colors.text;
  const mutedColor = accented ? themeColorWithAlpha(colors.onAccent, 0.85) : colors.textMuted;
  return (
    <View
      style={{
        minHeight: ROW_MIN_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: ROW_PADDING.horizontal,
        paddingVertical: ROW_PADDING.vertical,
        opacity: props.dimmed ? 0.6 : 1,
      }}
    >
      {props.checkbox ??
        (place && overline !== null && !waits ? (
          <WorkspaceIcon
            workspaceKey={place.workspaceKey}
            title={place.workspaceTitle}
            size={ROW_ICON}
          />
        ) : null)}
      <View style={{ flex: 1, minWidth: 0 }}>
        <RowText
          overline={overline}
          title={props.title}
          indicators={props.indicators}
          detail={[overline === null ? place?.machine : null, props.detail]
            .filter(Boolean)
            .join(" · ")}
          excerpt={props.excerpt}
          color={color}
          mutedColor={mutedColor}
        />
      </View>
      {waits ? (
        <WaitingTag away={place.away} />
      ) : (
        <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
          {props.progressKey != null ? (
            <ProgressWave progressKey={props.progressKey} />
          ) : props.unread ? (
            <View
              style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary }}
            />
          ) : null}
          {props.time ? (
            <PhoneText
              size={13}
              inControl
              numberOfLines={1}
              color={mutedColor}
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
  const gt = useGT();
  const { statusLabel, thread } = props;
  const said = thread.source.replySummary ?? "";
  const running = homeThreadRuns(thread);
  // The answer is from before this run, so it must not read as what the run came to.
  const line = said && running ? gt`Last time: ${{ answer: said }}` : said || statusLabel;
  return (
    <ChatLine
      checkbox={props.checkbox}
      place={props.place}
      title={thread.title}
      indicators={props.indicators}
      detail={[props.roomTitle, line].filter(Boolean).join(" · ")}
      excerpt={props.searchExcerpt}
      progressKey={running ? String(thread.source.itemCount) : null}
      unread={props.unread}
      dimmed={props.dimmed}
      time={
        props.snoozeWakeLabel ?? (props.timeLabel || (said && !running ? (statusLabel ?? "") : ""))
      }
    />
  );
}

const PendingContent: ThreadRowFace["Pending"] = ({ title, detail, place }) => (
  <ChatLine place={place} title={title} detail={detail} time="" />
);

const ShelfHeading: ThreadRowFace["Shelf"] = (props) => {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View style={{ marginTop: 18, marginHorizontal: 16 }}>
      <PressMorph
        accessibilityLabel={props.accessibilityLabel}
        accessibilityHint={props.accessibilityHint}
        accessibilityState={{ expanded: props.expanded }}
        backgroundColor={colors.card}
        radius={25}
        pressedRadius={14}
        disabled={props.disabled}
        onPress={props.onToggle}
        contentStyle={{
          minHeight: 50,
          flexDirection: "row",
          justifyContent: "space-between",
          gap: 12,
          paddingHorizontal: 18,
        }}
      >
        <PhoneText
          size={14}
          weight="semibold"
          numberOfLines={1}
          color={colors.textMuted}
          style={{ flexShrink: 1 }}
        >
          {props.kind === "snoozed"
            ? gt({ context: "fold in the chat list, threads put off until later" })`For later`
            : gt({ context: "thread list section" })`Settled`}
        </PhoneText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <PhoneText size={14} weight="semibold" inControl color={colors.textMuted}>
            {gt`${plural(
              { count: props.count },
              {
                one: part`${{ count: props.count }} chat`,
                other: part`${{ count: props.count }} chats`,
              },
            )}`}
          </PhoneText>
          <FoldChevron open={props.expanded} />
        </View>
      </PressMorph>
    </View>
  );
};

const FolderRow: ThreadRowFace["Folder"] = memo(function FolderRow(props) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { folder } = props;
  const { project, statusDot } = folder;
  const away = useAtomValue(awayEnvironmentIdsAtom, (ids) => ids.has(project.environmentId));
  const status =
    statusDot === "attention"
      ? gt({ context: "tag on a conversation that waits for the user" })`Needs you`
      : statusDot === "failed"
        ? gt({ context: "thread status" })`Failed`
        : statusDot === "unread"
          ? gt({ context: "beside a project: a chat of it ended and was not looked at" })`Unseen`
          : statusDot === "working"
            ? gt({ context: "thread status" })`Working`
            : null;
  const holds = [
    folder.activeCount > 0
      ? gt`${plural(
          { count: folder.activeCount },
          {
            one: part`${{ count: folder.activeCount }} chat`,
            other: part`${{ count: folder.activeCount }} chats`,
          },
        )}`
      : null,
    folder.roomSeatCount > 0
      ? gt`${plural(
          { count: folder.roomSeatCount },
          {
            one: part`${{ count: folder.roomSeatCount }} room seat`,
            other: part`${{ count: folder.roomSeatCount }} room seats`,
          },
        )}`
      : null,
    folder.environmentLabel,
  ].filter(Boolean);
  return (
    <View
      style={[
        FRAMES[props.cardGroupPosition],
        { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.card },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          project.title,
          status,
          statusDot === "attention" && away ? gt`Not connected` : null,
          ...holds,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{ expanded: folder.expanded, disabled: props.disabled }}
        android_ripple={{ color: `${colors.text}22` }}
        disabled={props.disabled}
        onPress={() => {
          tapHaptic();
          props.onToggle(folder.key);
        }}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: ROW_MIN_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingLeft: ROW_PADDING.horizontal,
          paddingVertical: ROW_PADDING.vertical,
        }}
      >
        <ProjectFavicon
          environmentId={project.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          size={26}
          projectTitle={project.title}
          workspaceRoot={project.workspaceRoot}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <RowText
            title={project.title}
            detail={[statusDot === "attention" ? null : status, ...holds]
              .filter(Boolean)
              .join(" · ")}
            color={colors.text}
            mutedColor={colors.textMuted}
          />
        </View>
        {statusDot === "attention" ? <WaitingTag away={away} /> : null}
        <FoldChevron open={folder.expanded} />
      </Pressable>
      <View style={{ paddingHorizontal: 6 }}>
        <PhoneIconButton
          accessibilityLabel={gt`New thread in ${{ project: project.title }}`}
          icon="plus"
          onPress={() => props.onNewThreadInProject(project)}
        />
      </View>
    </View>
  );
});

/** How threads look in the phone's list; their swipes, menu and selection stay the list's. */
export function useChatRowFace(): ThreadRowFace {
  const { accent, card } = usePhoneColors();
  return useMemo(
    () => ({
      frame: FRAMES,
      backgroundColor: card,
      waitingBackgroundColor: accent,
      Content: ThreadContent,
      Pending: PendingContent,
      Shelf: ShelfHeading,
      Folder: FolderRow,
    }),
    [accent, card],
  );
}

function FoldChevron(props: { readonly open: boolean }) {
  return (
    <SymbolView
      name={props.open ? "chevron.down" : "chevron.right"}
      size={16}
      tintColor={usePhoneColors().textMuted}
    />
  );
}

export function ChatWaitingHeading() {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <PhoneText
      size={14}
      weight="bold"
      accessibilityRole="header"
      color={colors.textMuted}
      style={{ marginHorizontal: 22, paddingTop: 4 }}
    >
      {gt({ context: "tag on a conversation that waits for the user" })`Needs you`}
    </PhoneText>
  );
}

const WORKSPACE_ICON = 34;

/** Names a workspace over its conversations. A tap folds them, holding it offers what else to do. */
export const ChatWorkspaceHeading = memo(function ChatWorkspaceHeading(props: {
  readonly item: HomeWorkspaceHeadingItem;
  readonly actions: ReadonlyArray<MenuAction>;
  readonly onAction: (workspaceKey: string, action: string) => void;
  readonly onToggle: (item: HomeWorkspaceHeadingItem) => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { item } = props;
  const pop = useSharedValue(1);
  const popped = useAnimatedStyle(() => ({ transform: [{ scale: pop.get() }] }));
  const running =
    item.running > 0
      ? gt({ context: "line under what waits: how much work runs" })`${plural(
          { count: item.running },
          {
            one: part`${{ count: item.running }} running`,
            other: part`${{ count: item.running }} running`,
          },
        )}`
      : "";
  const total = gt`${plural(
    { count: item.total },
    {
      one: part`${{ count: item.total }} chat`,
      other: part`${{ count: item.total }} chats`,
    },
  )}`;
  // Closed, the rows that would show this are out of sight.
  const unseen =
    item.expanded === false && item.unseen > 0
      ? gt({
          context: "beside a closed workspace: chats that ended and were not looked at",
        })`${plural(
          { count: item.unseen },
          {
            one: part`${{ count: item.unseen }} unseen`,
            other: part`${{ count: item.unseen }} unseen`,
          },
        )}`
      : "";
  const news = [running, unseen].filter(Boolean);
  const count = item.expanded === false && news.length === 0 ? total : news.join(" · ");
  const heading = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[item.title, ...(item.expanded === false ? [total] : []), ...news].join(
        ", ",
      )}
      accessibilityState={item.expanded === null ? undefined : { expanded: item.expanded }}
      accessibilityActions={props.actions.map((action) => ({
        name: action.id ?? "",
        label: action.title,
      }))}
      onAccessibilityAction={(event) =>
        props.onAction(item.workspaceKey, event.nativeEvent.actionName)
      }
      onPress={
        item.expanded === null
          ? undefined
          : () => {
              tapHaptic();
              pop.set(withSequence(withTiming(0.6, { duration: 0 }), withSpring(1, FAST_SPRING)));
              props.onToggle(item);
            }
      }
      hitSlop={{ bottom: HEADING_GAP }}
      style={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingTop: item.first ? 6 : 18,
        paddingBottom: 1,
        paddingHorizontal: 22,
      }}
    >
      <Animated.View style={popped}>
        <WorkspaceIcon workspaceKey={item.workspaceKey} title={item.title} size={WORKSPACE_ICON} />
      </Animated.View>
      <PhoneText
        size={17}
        weight="bold"
        numberOfLines={1}
        color={colors.text}
        style={{ flex: 1, minWidth: 0 }}
      >
        {item.title}
      </PhoneText>
      {count ? (
        <PhoneText
          size={13}
          inControl
          color={colors.textMuted}
          style={{ flexShrink: 1, maxWidth: "45%", textAlign: "right" }}
        >
          {count}
        </PhoneText>
      ) : null}
      {item.expanded === null ? null : <FoldChevron open={item.expanded} />}
    </Pressable>
  );
  return props.actions.length === 0 ? (
    heading
  ) : (
    <Menu
      actions={[...props.actions]}
      title={item.title}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => props.onAction(item.workspaceKey, nativeEvent.event)}
    >
      {heading}
    </Menu>
  );
});

export function ChatShowMoreRow(props: {
  readonly item: HomeWorkspaceMoreItem;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { cardGroupPosition, hidden } = props.item;
  return (
    <View style={[FRAMES[cardGroupPosition], { backgroundColor: colors.card }]}>
      <Pressable
        accessibilityRole="button"
        android_ripple={{ color: `${colors.text}22` }}
        onPress={props.onPress}
        style={{
          minHeight: 48,
          justifyContent: "center",
          paddingHorizontal: ROW_PADDING.horizontal,
        }}
      >
        <PhoneText size={14} weight="semibold" color={colors.textMuted}>
          {hidden === 0
            ? gt`Show fewer`
            : gt`${plural(
                { count: hidden },
                {
                  one: part`${{ count: hidden }} more chat`,
                  other: part`${{ count: hidden }} more chats`,
                },
              )}`}
        </PhoneText>
      </Pressable>
    </View>
  );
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
  readonly place: ThreadRowPlace | undefined;
  readonly onOpen: (card: RoomCard) => void;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { card } = props;
  const seat = speakingSeat(card, props.now);
  const said = seat.thread?.source.replySummary ?? "";
  const detail = !said
    ? card.members.flatMap((member) => member.name || []).join(" · ")
    : seat.name
      ? gt`${{ name: seat.name }}: ${{ text: said }}`
      : said;
  const waits = props.place?.waits === true;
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
      style={[
        FRAMES[props.cardGroupPosition],
        { backgroundColor: standsOut(props.place) ? colors.accent : colors.card },
      ]}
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
            threadRowOverline(props.place),
            card.title,
            waits
              ? gt({ context: "tag on a conversation that waits for the user" })`Needs you`
              : "",
            props.place?.away ? gt`Not connected` : "",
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
            place={props.place}
            title={card.title}
            detail={detail}
            progressKey={card.status === "working" ? String(card.latestActivityMs) : null}
            unread={card.unread}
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
  readonly place: ThreadRowPlace | undefined;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const name = props.seat.name || gt`Room member`;
  return (
    <View
      style={[
        FRAMES[props.cardGroupPosition],
        { backgroundColor: standsOut(props.place) ? colors.accent : colors.card },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityHint={props.place?.away ? gt`Not connected` : undefined}
        android_ripple={{ color: `${colors.text}22` }}
        onPress={() => props.onOpenSeat(props.seat)}
      >
        <ChatLine place={props.place} title={name} detail={props.roomTitle ?? ""} time="" />
      </Pressable>
    </View>
  );
});
