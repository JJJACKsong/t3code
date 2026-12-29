import { useReduceMotionEnabled } from "../../../lib/appState";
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
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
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
import { RoomMark, usePeopleLabel, useRoomLabel } from "../../../components/phone/RoomMark";
import { WorkspaceIcon } from "../../../components/phone/WorkspaceIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import type { ThreadRowFace, ThreadRowFaceContentProps } from "../../threads/thread-list-items";
import type { ThreadListCardGroupPosition } from "../../threads/thread-list-row-appearance";
import { threadRowOverline, type ThreadRowPlace } from "../../threads/threadRowPlace";
import { awayEnvironmentIdsAtom } from "./useHomeOverview";
import type {
  HomeRoomsHeadingItem,
  HomeWorkspaceHeadingItem,
  HomeWorkspaceMoreItem,
} from "../homeGroupFirstList";
import { ROOMS_KEY } from "./phoneChatItems";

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
  /** The mark of a room, or the box that selects a row. A single chat has nothing here. */
  readonly leading?: ReactNode;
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
  /** The line itself says who waits, and the row has a button after it. */
  readonly beforeButton?: boolean;
}) {
  const colors = usePhoneColors();
  const { place } = props;
  const waits = place?.waits === true;
  const overline = threadRowOverline(place);
  const accented = standsOut(place);
  const color = accented ? colors.onAccent : colors.text;
  const mutedColor = accented ? themeColorWithAlpha(colors.onAccent, 0.85) : colors.textMuted;
  return (
    // The machine can go and return at any moment. See FoldBox for why the view must outlast that.
    <View
      collapsable={false}
      style={{
        minHeight: ROW_MIN_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingLeft: ROW_PADDING.horizontal,
        paddingRight: props.beforeButton ? 4 : ROW_PADDING.horizontal,
        paddingVertical: ROW_PADDING.vertical,
        opacity: props.dimmed ? 0.6 : 1,
      }}
    >
      {props.leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <RowText
          overline={overline}
          title={props.title}
          titleLines={2}
          indicators={props.indicators}
          detail={[overline === null ? place?.machine : null, props.detail]
            .filter(Boolean)
            .join(" · ")}
          detailLines={2}
          excerpt={props.excerpt}
          color={color}
          mutedColor={mutedColor}
        />
      </View>
      {waits ? (
        props.beforeButton ? null : (
          <WaitingTag away={place.away} />
        )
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
  const colors = usePhoneColors();
  const { statusLabel, thread } = props;
  const said = thread.source.replySummary ?? "";
  const running = homeThreadRuns(thread);
  const rowStatus = resolveThreadListRowStatus(thread);
  const urgentStatus = rowStatus === "failed" || rowStatus === "limited";
  const hasExcerpt = props.searchExcerpt != null;
  // A previous answer must not hide a run that failed or hit a usage limit.
  // When a search excerpt replaces `detail`, keep the urgent status in the trailing slot.
  const line =
    urgentStatus && statusLabel && !hasExcerpt
      ? said
        ? `${statusLabel} · ${said}`
        : statusLabel
      : said && running
        ? gt`Last time: ${{ answer: said }}`
        : said || statusLabel;
  return (
    <ChatLine
      leading={
        props.checkbox ??
        (props.roomTitle ? (
          <RoomMark color={standsOut(props.place) ? colors.onAccent : undefined} />
        ) : null)
      }
      place={props.place}
      title={thread.title}
      indicators={props.indicators}
      detail={[props.roomTitle, line].filter(Boolean).join(" · ")}
      excerpt={props.searchExcerpt}
      progressKey={running ? String(thread.source.itemCount) : null}
      unread={props.unread}
      dimmed={props.dimmed}
      time={
        urgentStatus && statusLabel && hasExcerpt
          ? statusLabel
          : (props.snoozeWakeLabel ??
            (props.timeLabel || (said && !running && !urgentStatus ? (statusLabel ?? "") : "")))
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
        { flexDirection: "row", alignItems: "center", backgroundColor: colors.card },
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
            titleLines={2}
            detail={[statusDot === "attention" ? null : status, ...holds]
              .filter(Boolean)
              .join(" · ")}
            detailLines={2}
            color={colors.text}
            mutedColor={colors.textMuted}
          />
        </View>
        {statusDot === "attention" ? <WaitingTag away={away} /> : null}
        <FoldChevron open={folder.expanded} />
      </Pressable>
      <View style={{ paddingRight: 6 }}>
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

function FoldChevron(props: { readonly open: boolean; readonly color?: string | undefined }) {
  const { textMuted } = usePhoneColors();
  return (
    <SymbolView
      name={props.open ? "chevron.down" : "chevron.right"}
      size={16}
      tintColor={props.color ?? textMuted}
    />
  );
}

export function ChatWaitingHeading(props: { readonly first: boolean }) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <PhoneText
      size={14}
      weight="bold"
      accessibilityRole="header"
      color={colors.textMuted}
      style={{ marginHorizontal: 22, paddingTop: props.first ? 4 : 18 }}
    >
      {gt({ context: "tag on a conversation that waits for the user" })`Needs you`}
    </PhoneText>
  );
}

const HEADING_ICON = 34;

/** How much runs and what was not looked at, or how much there is where a closed section is quiet. */
function useSectionNews() {
  const gt = useGT();
  return (
    { expanded, running, unseen }: Pick<HomeRoomsHeadingItem, "expanded" | "running" | "unseen">,
    waiting: number,
    total: string,
  ) => {
    // Closed, the rows that would show this are out of sight.
    const closed = expanded === false;
    const news = [
      waiting > 0
        ? gt({
            context: "beside the heading of the group chats: how many wait for the user",
          })`${plural(
            { count: waiting },
            {
              one: part`${{ count: waiting }} needs you`,
              other: part`${{ count: waiting }} need you`,
            },
          )}`
        : "",
      running > 0
        ? gt({ context: "line under what waits: how much work runs" })`${plural(
            { count: running },
            {
              one: part`${{ count: running }} running`,
              other: part`${{ count: running }} running`,
            },
          )}`
        : "",
      closed && unseen > 0
        ? gt({
            context: "beside a closed workspace: chats that ended and were not looked at",
          })`${plural(
            { count: unseen },
            {
              one: part`${{ count: unseen }} unseen`,
              other: part`${{ count: unseen }} unseen`,
            },
          )}`
        : "",
    ].filter(Boolean);
    return {
      count: closed && news.length === 0 ? total : news.join(" · "),
      spoken: [...(closed ? [total] : []), ...news],
    };
  };
}

const NO_ACTIONS: ReadonlyArray<MenuAction> = [];

/** Names the rows below it. A tap folds them, holding it offers what else to do. */
function SectionHeading(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly first: boolean;
  /** Null where the section stays open. */
  readonly expanded: boolean | null;
  readonly count: string;
  readonly spoken: ReadonlyArray<string>;
  readonly actions?: ReadonlyArray<MenuAction>;
  readonly onAction?: (action: string) => void;
  readonly onToggle: () => void;
}) {
  const colors = usePhoneColors();
  const { actions = NO_ACTIONS, count, expanded, onAction, title } = props;
  const reduceMotion = useReduceMotionEnabled();
  const pop = useSharedValue(1);
  const popped = useAnimatedStyle(() => ({ transform: [{ scale: pop.get() }] }));
  const heading = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, ...props.spoken].join(", ")}
      accessibilityState={expanded === null ? undefined : { expanded }}
      accessibilityActions={actions.map((action) => ({
        name: action.id ?? "",
        label: action.title,
      }))}
      onAccessibilityAction={(event) => onAction?.(event.nativeEvent.actionName)}
      onPress={
        expanded === null
          ? undefined
          : () => {
              tapHaptic();
              pop.set(
                reduceMotion
                  ? 1
                  : withSequence(withTiming(0.6, { duration: 0 }), withSpring(1, FAST_SPRING)),
              );
              props.onToggle();
            }
      }
      hitSlop={{ bottom: HEADING_GAP }}
      style={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingTop: props.first ? 6 : 18,
        paddingBottom: 1,
        paddingHorizontal: 22,
      }}
    >
      <Animated.View style={popped}>{props.icon}</Animated.View>
      <PhoneText
        size={17}
        weight="bold"
        numberOfLines={1}
        color={colors.text}
        style={{ flex: 1, minWidth: 0 }}
      >
        {title}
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
      {expanded === null ? null : <FoldChevron open={expanded} />}
    </Pressable>
  );
  return actions.length === 0 ? (
    heading
  ) : (
    <Menu
      actions={[...actions]}
      title={title}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => onAction?.(nativeEvent.event)}
    >
      {heading}
    </Menu>
  );
}

export const ChatWorkspaceHeading = memo(function ChatWorkspaceHeading(props: {
  readonly item: HomeWorkspaceHeadingItem;
  readonly actions: ReadonlyArray<MenuAction>;
  readonly onAction: (workspaceKey: string, action: string) => void;
  readonly onToggle: (item: HomeWorkspaceHeadingItem) => void;
}) {
  const gt = useGT();
  const { item } = props;
  const total = gt`${plural(
    { count: item.total },
    {
      one: part`${{ count: item.total }} chat`,
      other: part`${{ count: item.total }} chats`,
    },
  )}`;
  return (
    <SectionHeading
      {...useSectionNews()(item, 0, total)}
      icon={
        <WorkspaceIcon workspaceKey={item.workspaceKey} title={item.title} size={HEADING_ICON} />
      }
      title={item.title}
      first={item.first}
      expanded={item.expanded}
      actions={props.actions}
      onAction={(action) => props.onAction(item.workspaceKey, action)}
      onToggle={() => props.onToggle(item)}
    />
  );
});

export function ChatRoomsHeading(props: {
  readonly item: HomeRoomsHeadingItem;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const total = gt({ context: "how many group chats there are" })`${plural(
    { count: item.total },
    {
      one: part`${{ count: item.total }} group`,
      other: part`${{ count: item.total }} groups`,
    },
  )}`;
  return (
    <SectionHeading
      {...useSectionNews()(item, item.waiting, total)}
      icon={
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <RoomMark size={HEADING_ICON} />
        </View>
      }
      title={gt({ context: "heading over the group chats in the chat list" })`Group chats`}
      first
      expanded={item.expanded}
      onToggle={props.onToggle}
    />
  );
}

export function ChatShowMoreRow(props: {
  readonly item: HomeWorkspaceMoreItem;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { cardGroupPosition, hidden, workspaceKey } = props.item;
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
            : workspaceKey === ROOMS_KEY
              ? gt({ context: "row that lists the rest of the group chats" })`${plural(
                  { count: hidden },
                  {
                    one: part`${{ count: hidden }} more group`,
                    other: part`${{ count: hidden }} more groups`,
                  },
                )}`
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

/** Says why the chats of a machine are not listed: any of them may belong to a group. */
export function ChatUnreadRoomsRow(props: { readonly machine: string }) {
  const gt = useGT();
  const colors = usePhoneColors();
  return (
    <View
      style={{
        minHeight: 48,
        justifyContent: "center",
        paddingHorizontal: ROW_PADDING.horizontal,
      }}
    >
      <PhoneText size={14} color={colors.textMuted}>
        {gt({
          context: "in the chat list: a computer that this phone has not reached yet",
        })`Chats on ${{ machine: props.machine }} show up once it is connected.`}
      </PhoneText>
    </View>
  );
}

/** Past the mark of the room above, so its members never read as chats of their own. */
const SEAT_INDENT = 48;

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

const seatRuns = (seat: RoomCardSeat) =>
  seat.thread ? homeThreadRuns(seat.thread) : seat.tone === "working";

/** A room: a tap opens it, the button after it lists its members below. */
export const ChatRoomRow = memo(function ChatRoomRow(props: {
  readonly card: RoomCard;
  readonly now: string;
  readonly timeLabel: string;
  readonly expanded: boolean;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
  readonly place: ThreadRowPlace | undefined;
  readonly offline: boolean;
  readonly onOpen: (card: RoomCard) => void;
  /** Left out where the members are listed anyway, or not at all. */
  readonly onToggleSeats: ((card: RoomCard) => void) | undefined;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const peopleLabel = usePeopleLabel();
  const roomLabel = useRoomLabel();
  const { card, offline, onToggleSeats, place } = props;
  const seats = roomCardSeats(card);
  const seat = speakingSeat(card, props.now);
  const name = seat.name || gt`Room member`;
  const said = seat.thread?.source.replySummary ?? "";
  const waits = place?.waits === true;
  const line = waits
    ? gt({
        context: "in the row of a group chat: which member waits for the user",
      })`${{ name }} is waiting for you`
    : said
      ? gt`${{ name }}: ${{ text: said }}`
      : card.members.flatMap((member) => member.name || []).join(" · ");
  const time =
    card.status === "paused"
      ? gt({ context: "room status" })`Paused`
      : card.status === "failed"
        ? gt({ context: "thread status" })`Failed`
        : props.timeLabel;
  const away = offline || place?.away ? gt`Not connected` : "";
  return (
    <View
      testID={`home-room-card-${card.key}`}
      style={[
        FRAMES[props.cardGroupPosition],
        {
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: standsOut(place) ? colors.accent : colors.card,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          roomLabel(seats.length),
          card.title,
          line,
          away,
          time,
          threadRowOverline(place),
        ]
          .filter(Boolean)
          .join(", ")}
        android_ripple={{ color: `${colors.text}22` }}
        onPress={() => props.onOpen(card)}
        style={{ flex: 1, minWidth: 0 }}
      >
        <ChatLine
          leading={<RoomMark color={standsOut(place) ? colors.onAccent : undefined} />}
          place={place}
          title={card.title}
          detail={[peopleLabel(seats.length), line, away].filter(Boolean).join(" · ")}
          progressKey={!offline && seats.some(seatRuns) ? String(card.latestActivityMs) : null}
          unread={card.unread}
          dimmed={offline}
          time={time}
          beforeButton={onToggleSeats !== undefined}
        />
      </Pressable>
      {onToggleSeats ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Members of ${{ room: card.title }}`}
          accessibilityState={{ expanded: props.expanded }}
          android_ripple={{ color: `${colors.text}22` }}
          onPress={() => {
            tapHaptic();
            onToggleSeats(card);
          }}
          style={{
            width: 48,
            minHeight: 48,
            alignSelf: "stretch",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <FoldChevron
            open={props.expanded}
            color={standsOut(place) ? colors.onAccent : undefined}
          />
        </Pressable>
      ) : null}
    </View>
  );
});

/** A member of a room: below the room it is indented, apart from it the room is named. */
export const ChatSeatRow = memo(function ChatSeatRow(props: {
  readonly seat: RoomCardSeat;
  readonly roomTitle: string | null;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
  readonly place: ThreadRowPlace | undefined;
  readonly offline: boolean;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { offline, place, roomTitle, seat } = props;
  const { thread } = seat;
  const running = !offline && seatRuns(seat);
  const said = thread?.source.replySummary ?? "";
  const state =
    seat.tone === "failed"
      ? gt({ context: "thread status" })`Failed`
      : said
        ? running
          ? gt`Last time: ${{ answer: said }}`
          : said
        : running
          ? gt({ context: "thread status" })`Working`
          : "";
  return (
    <View
      style={[
        FRAMES[props.cardGroupPosition],
        { backgroundColor: standsOut(place) ? colors.accent : colors.card },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityHint={offline || place?.away ? gt`Not connected` : undefined}
        android_ripple={{ color: `${colors.text}22` }}
        onPress={() => props.onOpenSeat(seat)}
        style={roomTitle === null ? { paddingLeft: SEAT_INDENT } : undefined}
      >
        <ChatLine
          leading={
            roomTitle === null ? null : (
              <RoomMark color={standsOut(place) ? colors.onAccent : undefined} />
            )
          }
          place={place}
          title={seat.name || gt`Room member`}
          detail={
            roomTitle ??
            [seat.isLead ? gt({ context: "who runs a group chat" })`Lead` : null, state]
              .filter(Boolean)
              .join(" · ")
          }
          progressKey={running ? String(thread?.source.itemCount ?? 0) : null}
          dimmed={offline}
          time=""
        />
      </Pressable>
    </View>
  );
});
