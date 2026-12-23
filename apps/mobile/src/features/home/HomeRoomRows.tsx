import type {
  RoomCard,
  RoomCardSeat,
  RoomCardStatus,
  RoomSeatTone,
} from "@t3tools/client-runtime/room-inbox";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { ThreadListSection } from "../threads/thread-list-items";
import type { HomeSection } from "./homeGroupFirstList";

const MAX_PROJECT_BADGES = 3;

const SECTION_LABELS: Readonly<Record<HomeSection, string | Msg>> = {
  rooms: msg({ context: "home section, multi-agent project rooms" })`Rooms`,
  standalone: msg({ context: "home section, threads outside any room" })`Standalone threads`,
  "room-seats": msg({
    context: "home section, threads that belong to a room",
  })`Room member threads`,
};

interface StatusLook {
  readonly label: string | Msg;
  readonly icon: AppSymbolName | null;
  readonly textClassName: string;
  readonly tintClassName: string;
}

const WORKING_LOOK: StatusLook = {
  label: msg({ context: "thread status" })`Working`,
  icon: "circle.dashed",
  textClassName: "text-adaptive-sky-600-400",
  tintClassName: "accent-adaptive-sky-600-400",
};
const FAILED_LOOK: StatusLook = {
  label: msg({ context: "thread status" })`Failed`,
  icon: "exclamationmark.circle.fill",
  textClassName: "text-danger-foreground",
  tintClassName: "accent-danger-foreground",
};
const IDLE_LOOK: StatusLook = {
  label: msg({ context: "room status, nothing running" })`Idle`,
  icon: null,
  textClassName: "text-foreground-muted",
  tintClassName: "accent-foreground-muted",
};
const ATTENTION_LOOK: StatusLook = {
  label: msg({ context: "room status, waiting for the user to confirm" })`Needs you`,
  icon: "exclamationmark.shield.fill",
  textClassName: "text-warning-foreground",
  tintClassName: "accent-warning-foreground",
};

const CARD_LOOKS: Readonly<Record<RoomCardStatus, StatusLook>> = {
  attention: ATTENTION_LOOK,
  working: WORKING_LOOK,
  failed: FAILED_LOOK,
  paused: {
    ...IDLE_LOOK,
    label: msg({ context: "room status" })`Paused`,
  },
  idle: IDLE_LOOK,
};

const SEAT_LOOKS: Readonly<Record<RoomSeatTone, StatusLook>> = {
  attention: ATTENTION_LOOK,
  working: WORKING_LOOK,
  failed: FAILED_LOOK,
  done: {
    label: msg({ context: "thread status, turn finished" })`Done`,
    icon: "checkmark.circle.fill",
    textClassName: "text-adaptive-emerald-700-300",
    tintClassName: "accent-adaptive-emerald-700-300",
  },
  idle: IDLE_LOOK,
};

const TONE_COUNT_LABELS: Readonly<Record<RoomSeatTone, (count: number) => string | Msg>> = {
  attention: (count) =>
    msg`${plural({ count }, { one: part`${{ count }} seat needs you`, other: part`${{ count }} seats need you` })}`,
  failed: (count) =>
    msg`${plural({ count }, { one: part`${{ count }} seat failed`, other: part`${{ count }} seats failed` })}`,
  working: (count) =>
    msg`${plural({ count }, { one: part`${{ count }} seat working`, other: part`${{ count }} seats working` })}`,
  done: (count) =>
    msg`${plural({ count }, { one: part`${{ count }} seat done`, other: part`${{ count }} seats done` })}`,
  idle: (count) =>
    msg`${plural({ count }, { one: part`${{ count }} seat idle`, other: part`${{ count }} seats idle` })}`,
};
const TONE_ORDER = ["attention", "failed", "working", "done", "idle"] as const;

function StatusTag(props: { readonly look: StatusLook }) {
  const m = useMessages();
  const { look } = props;
  return (
    <View className="shrink-0 flex-row items-center gap-1">
      {look.icon ? (
        <SymbolView
          name={look.icon}
          size={13}
          tintColorClassName={look.tintClassName}
          type="monochrome"
          weight="semibold"
        />
      ) : null}
      <AppText className={cn("text-xs font-t3-bold", look.textClassName)}>{m(look.label)}</AppText>
    </View>
  );
}

export const HomeSectionHeader = memo(function HomeSectionHeader(props: {
  readonly section: HomeSection;
}) {
  const m = useMessages();
  return <ThreadListSection label={m(SECTION_LABELS[props.section])} />;
});

export const HomeRoomCardRow = memo(function HomeRoomCardRow(props: {
  readonly card: RoomCard;
  readonly expanded: boolean;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
  readonly onToggle: (roomKey: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { card, expanded } = props;
  const look = CARD_LOOKS[card.status];
  const summary = TONE_ORDER.flatMap((tone) =>
    card.toneCounts[tone] > 0 ? [m(TONE_COUNT_LABELS[tone](card.toneCounts[tone]))] : [],
  ).join(" · ");
  const badges = card.projectTitles.slice(0, MAX_PROJECT_BADGES);
  const hiddenBadges = card.projectTitles.length - badges.length;
  const memberCount = card.members.length;
  const open = () => props.onOpenSeat(card.lead);
  return (
    <View
      testID={`home-room-card-${card.key}`}
      className={cn(
        "mx-4 my-1 rounded-2xl border",
        card.status === "attention"
          ? "border-warning-border bg-warning-surface"
          : "border-border-subtle bg-card",
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[card.title, m(look.label), summary].join(", ")}
        onPress={open}
        className="gap-2 px-3.5 pt-3 active:opacity-70"
      >
        <View className="flex-row items-center gap-2">
          <SymbolView
            name="person.2"
            size={16}
            type="monochrome"
            tintColorClassName={
              card.status === "attention" ? "accent-warning-foreground" : "accent-foreground-muted"
            }
          />
          <AppText
            numberOfLines={1}
            className="min-w-0 flex-1 text-base font-t3-medium text-foreground"
          >
            {card.title}
          </AppText>
          <StatusTag look={look} />
        </View>
        {badges.length > 0 ? (
          <View className="flex-row items-center gap-1.5">
            {badges.map((title) => (
              <View key={title} className="shrink rounded-md bg-subtle px-1.5 py-0.5">
                <AppText
                  numberOfLines={1}
                  className="max-w-[104px] text-3xs text-foreground-secondary"
                >
                  {title}
                </AppText>
              </View>
            ))}
            {hiddenBadges > 0 ? (
              <AppText className="shrink-0 text-3xs tabular-nums text-foreground-muted">
                {`+${hiddenBadges}`}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </Pressable>
      {/* Beside the open button, not inside it, so screen readers reach both. */}
      <View className="min-h-11 flex-row items-center">
        <Pressable
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onPress={open}
          className="min-w-0 flex-1 justify-center self-stretch pl-3.5 active:opacity-70"
        >
          <AppText numberOfLines={1} className="text-xs text-foreground-muted">
            {summary}
          </AppText>
        </Pressable>
        {memberCount > 0 ? (
          <Pressable
            testID={`home-room-toggle-${card.key}`}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => props.onToggle(card.key)}
            className="shrink-0 flex-row items-center gap-1 self-stretch pl-3 pr-3.5 active:opacity-60"
          >
            <AppText className="text-xs font-t3-medium text-foreground-secondary">
              {expanded
                ? gt({ context: "verb, hides a room's member threads" })`Collapse`
                : gt`${plural(
                    { count: memberCount },
                    {
                      one: part`Show ${{ count: memberCount }} seat`,
                      other: part`Show ${{ count: memberCount }} seats`,
                    },
                  )}`}
            </AppText>
            <SymbolView
              name="chevron.down"
              size={11}
              type="monochrome"
              tintColorClassName="accent-foreground-muted"
              style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

export const HomeRoomSeatRow = memo(function HomeRoomSeatRow(props: {
  readonly seat: RoomCardSeat;
  readonly roomTitle: string | null;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { seat } = props;
  const name = seat.name || gt`Room member`;
  const look = SEAT_LOOKS[seat.tone];
  const detail = [props.roomTitle, seat.projectTitle].filter(Boolean).join(" · ");
  return (
    <Pressable
      testID={`home-room-seat-${seat.key}`}
      accessibilityRole="button"
      accessibilityLabel={[name, m(look.label), detail].filter(Boolean).join(", ")}
      onPress={() => props.onOpenSeat(seat)}
      className={cn(
        "min-h-11 flex-row items-center gap-2 py-1.5 pr-5 active:opacity-70",
        props.roomTitle === null ? "ml-7 border-l border-border pl-3" : "pl-5",
      )}
    >
      <View className="min-w-0 flex-1">
        <AppText numberOfLines={1} className="text-sm font-t3-medium text-foreground">
          {name}
        </AppText>
        {detail ? (
          <AppText numberOfLines={1} className="text-xs text-foreground-muted">
            {detail}
          </AppText>
        ) : null}
      </View>
      <StatusTag look={look} />
    </Pressable>
  );
});
