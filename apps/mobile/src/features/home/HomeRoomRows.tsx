import { selectWorkspaceDetail } from "../layout/workspace/workspace-detail-selection";
import { useNavigation } from "@react-navigation/native";
import {
  roomCardSeats,
  type RoomCard,
  type RoomCardSeat,
  type RoomCardStatus,
  type RoomSeatTone,
} from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { scopedProjectKey } from "../../lib/scopedEntities";
import {
  ThreadRowStatus,
  threadRowStatusLabel,
  useThreadListCardFrame,
  useThreadRowMetrics,
  type ThreadRowStatusValue,
} from "../threads/thread-list-items";
import {
  THREAD_LIST_ROW_CONTENT_CLASS_NAME,
  type ThreadListCardGroupPosition,
} from "../threads/thread-list-row-appearance";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import { threadHasUnseenCompletion } from "@t3tools/client-runtime/state/thread-list";
import { RoomMemberRow } from "./RoomMemberRow";
import { roomOverview } from "./homeRoomActivity";
import type { HomeSection } from "./homeGroupFirstList";

const MAX_PROJECT_BADGES = 3;
const BADGE_SIZE = 16;
const TOGGLE_TOUCH_SLOP = { top: 4, bottom: 4, left: 4 };

const SECTION_LABELS: Readonly<Record<HomeSection, string | Msg>> = {
  rooms: msg({ context: "home section, multi-agent project rooms" })`Rooms`,
  standalone: msg({ context: "home section, threads outside any room" })`Standalone threads`,
  "room-seats": msg({
    context: "home section, threads that belong to a room",
  })`Room member threads`,
};

type StatusLook = Extract<ThreadRowStatusValue, { kind: "run" }>["label"];

const WORKING_LOOK: StatusLook = {
  label: msg({ context: "thread status" })`Working`,
  icon: "circle.dashed",
  className: "text-adaptive-sky-600-400",
  iconTintClassName: "accent-adaptive-sky-600-400",
};
const FAILED_LOOK: StatusLook = {
  label: msg({ context: "thread status" })`Failed`,
  icon: "exclamationmark.circle.fill",
  className: "text-danger-foreground",
  iconTintClassName: "accent-danger-foreground",
};
const ATTENTION_LOOK: StatusLook = {
  label: msg({ context: "room status, waiting for the user to confirm" })`Needs you`,
  icon: "exclamationmark.shield.fill",
  className: "text-warning-foreground",
  iconTintClassName: "accent-warning-foreground",
};
const DONE_LOOK: StatusLook = {
  label: msg({ context: "thread status, turn finished" })`Done`,
  icon: "checkmark.circle.fill",
  className: "text-adaptive-emerald-700-300",
  iconTintClassName: "accent-adaptive-emerald-700-300",
};
const IDLE_LABEL = msg({ context: "room status, nothing running" })`Idle`;

/** An idle room or seat shows when it was last active instead of a status. */
const CARD_LOOKS: Readonly<Record<RoomCardStatus, StatusLook | null>> = {
  attention: ATTENTION_LOOK,
  working: WORKING_LOOK,
  failed: FAILED_LOOK,
  paused: {
    label: msg({ context: "room status" })`Paused`,
    icon: "pause.fill",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  idle: null,
};

const SEAT_LOOKS: Readonly<Record<RoomSeatTone, StatusLook | null>> = {
  attention: ATTENTION_LOOK,
  working: WORKING_LOOK,
  failed: FAILED_LOOK,
  done: DONE_LOOK,
  idle: null,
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

function TimeText(props: { readonly label: string }) {
  if (props.label.length === 0) return null;
  return (
    <AppText className="shrink-0 text-xs tabular-nums text-foreground-tertiary">
      {props.label}
    </AppText>
  );
}

/** A thread row's status, down to its live timer; a completion already seen keeps a quiet check. */
function SeatStatus(props: { readonly seat: RoomCardSeat; readonly timeLabel: string }) {
  const { seat, timeLabel } = props;
  const { thread } = seat;
  const status = thread === null ? null : resolveThreadListRowStatus(thread);
  const look =
    thread === null || status === null
      ? SEAT_LOOKS[seat.tone]
      : threadRowStatusLabel(status, {
          goalActive: thread.goal?.status === "active",
          unread: status === "ready" && threadHasUnseenCompletion(thread),
        });
  if (look) {
    return (
      <ThreadRowStatus
        environmentId={seat.environmentId}
        selected={false}
        value={{
          kind: "run",
          label: look,
          timerStartedAt:
            thread !== null && (status === "working" || status === "preparing")
              ? resolveThreadWorkingStartedAt(thread)
              : null,
        }}
      />
    );
  }
  return (
    <View className="flex-row items-center gap-1">
      {seat.tone === "done" ? (
        <SymbolView
          name="checkmark"
          size={12}
          type="monochrome"
          tintColorClassName="accent-foreground-tertiary"
        />
      ) : null}
      <TimeText label={timeLabel} />
    </View>
  );
}

export const HomeSectionHeader = memo(function HomeSectionHeader(props: {
  readonly section: HomeSection;
  readonly count: number | null;
}) {
  const m = useMessages();
  return (
    <View
      accessible
      accessibilityRole="header"
      className="mb-2 mt-3 flex-row items-center gap-1.5 px-5 android:px-6"
    >
      <AppText className="text-xs font-t3-medium text-foreground-secondary">
        {m(SECTION_LABELS[props.section])}
      </AppText>
      {props.count === null ? null : <TimeText label={String(props.count)} />}
    </View>
  );
});

function RoomProjectBadges(props: {
  readonly card: RoomCard;
  readonly projectByKey: ReadonlyMap<string, EnvironmentProject>;
}) {
  // The same repository on two machines is two projects with one name; one badge says it.
  const byTitle = new Map<string, EnvironmentProject>();
  for (const { thread } of roomCardSeats(props.card)) {
    const project =
      thread && props.projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId));
    if (project && !byTitle.has(project.title)) byTitle.set(project.title, project);
  }
  const projects = [...byTitle.values()];
  if (projects.length === 0) return null;
  const hiddenCount = projects.length - MAX_PROJECT_BADGES;
  return (
    <View className="shrink-0 flex-row items-center gap-1">
      {projects.slice(0, MAX_PROJECT_BADGES).map((project) => (
        <ProjectFavicon
          key={scopedProjectKey(project.environmentId, project.id)}
          environmentId={project.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          projectTitle={project.title}
          workspaceRoot={project.workspaceRoot}
          size={BADGE_SIZE}
        />
      ))}
      {hiddenCount > 0 ? (
        <AppText className="text-3xs tabular-nums text-foreground-tertiary">
          {`+${hiddenCount}`}
        </AppText>
      ) : null}
    </View>
  );
}

export const HomeRoomCardRow = memo(function HomeRoomCardRow(props: {
  readonly card: RoomCard;
  readonly expanded: boolean;
  readonly timeLabel: string;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
  readonly projectByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
  readonly onToggle: (roomKey: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { card, expanded, timeLabel } = props;
  const navigation = useNavigation();
  const chatLabel = gt`Process`;
  const openChat = () =>
    navigation.dispatch(
      selectWorkspaceDetail({
        name: "RoomChat",
        params: {
          environmentId: card.environmentId,
          roomId: card.roomId,
          title: card.title,
        },
      }),
    );
  const look = CARD_LOOKS[card.status];
  const summary = expanded
    ? [roomOverview(card, m)]
    : TONE_ORDER.flatMap((tone) =>
        card.toneCounts[tone] > 0 ? [m(TONE_COUNT_LABELS[tone](card.toneCounts[tone]))] : [],
      );
  const seatCount = card.members.length + 1;
  const toggleLabel = expanded
    ? gt({ context: "verb, hides a room's member threads" })`Collapse`
    : gt`${plural(
        { count: seatCount },
        {
          one: part`Show ${{ count: seatCount }} seat`,
          other: part`Show ${{ count: seatCount }} seats`,
        },
      )}`;
  const toggle = () => props.onToggle(card.key);
  return (
    <View
      testID={`home-room-card-${card.key}`}
      className={cn(
        "mx-3 mt-3 overflow-hidden rounded-t-2xl border border-border-subtle",
        props.cardGroupPosition === "solo" ? "rounded-b-2xl" : "border-b-0",
        card.status === "attention" && "border-warning-border",
      )}
    >
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[card.title, m(look?.label ?? IDLE_LABEL), ...summary, timeLabel]
          .filter(Boolean)
          .join(", ")}
        // VoiceOver cannot focus the toggle inside the accessible row.
        accessibilityActions={[
          { name: "process", label: chatLabel },
          { name: "toggleSeats", label: toggleLabel },
        ]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "process") props.onOpenSeat(card.lead);
          if (event.nativeEvent.actionName === "toggleSeats") toggle();
        }}
        onPress={openChat}
        className="bg-card active:opacity-70"
      >
        <View className={THREAD_LIST_ROW_CONTENT_CLASS_NAME}>
          <View className="flex-row items-center gap-2">
            <AppText
              numberOfLines={1}
              className="min-w-0 shrink text-base font-t3-medium text-foreground"
            >
              {card.title}
            </AppText>
            <RoomProjectBadges card={card} projectByKey={props.projectByKey} />
            <View className="ml-auto shrink-0">
              {look ? (
                <ThreadRowStatus
                  environmentId={card.environmentId}
                  selected={false}
                  value={{ kind: "run", label: look, timerStartedAt: null }}
                />
              ) : (
                <TimeText label={timeLabel} />
              )}
            </View>
          </View>
          <View className="mt-1 flex-row items-center">
            <AppText
              numberOfLines={1}
              className="min-w-0 flex-1 text-xs tabular-nums text-foreground-muted"
            >
              {[...summary, look ? timeLabel : ""].filter(Boolean).join(" · ")}
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => props.onOpenSeat(card.lead)}
              className="-my-2.5 px-2 py-2.5 active:opacity-60"
            >
              <AppText className="text-xs font-t3-medium text-link">{chatLabel}</AppText>
            </Pressable>
            <Pressable
              testID={`home-room-toggle-${card.key}`}
              accessibilityRole="button"
              accessibilityLabel={toggleLabel}
              accessibilityState={{ expanded }}
              onPress={toggle}
              // Reaches into the row's padding for a full touch target without adding height.
              className="-my-3 -mr-3 min-h-12 min-w-12 shrink-0 items-center justify-center active:opacity-60"
              hitSlop={TOGGLE_TOUCH_SLOP}
            >
              <SymbolView
                name="chevron.down"
                size={12}
                type="monochrome"
                tintColorClassName="accent-foreground-muted"
                style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
              />
            </Pressable>
          </View>
        </View>
      </RowPressable>
    </View>
  );
});

export const HomeRoomSeatRow = memo(function HomeRoomSeatRow(props: {
  readonly seat: RoomCardSeat;
  readonly roomTitle: string | null;
  readonly roomNeedsUser: boolean;
  readonly timeLabel: string;
  readonly cardGroupPosition: ThreadListCardGroupPosition;
  readonly projectByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly onOpenSeat: (seat: RoomCardSeat) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { seat, timeLabel } = props;
  const { projectIconSize } = useThreadRowMetrics();
  const frame = useThreadListCardFrame(props.cardGroupPosition, props.roomNeedsUser);
  if (props.roomTitle === null) {
    return (
      <View
        className={cn(
          "mx-3 overflow-hidden border-x border-border-subtle",
          props.cardGroupPosition === "last" && "rounded-b-2xl border-b",
          props.roomNeedsUser && "border-warning-border",
        )}
      >
        <RoomMemberRow seat={seat} onOpenSeat={props.onOpenSeat} />
      </View>
    );
  }
  const project =
    seat.thread &&
    props.projectByKey.get(scopedProjectKey(seat.thread.environmentId, seat.thread.projectId));
  const name = seat.name || gt`Room member`;
  const detail = [props.roomTitle, seat.projectTitle].filter(Boolean).join(" · ");
  const leadLabel = seat.isLead ? gt`Lead` : null;
  return (
    <View testID={`home-room-seat-${seat.key}`} style={frame.containerStyle}>
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[
          name,
          leadLabel,
          m(SEAT_LOOKS[seat.tone]?.label ?? IDLE_LABEL),
          detail,
          timeLabel,
        ]
          .filter(Boolean)
          .join(", ")}
        onPress={() => props.onOpenSeat(seat)}
        className={cn(frame.className, "active:opacity-70")}
        style={frame.style}
      >
        <View
          className={cn(
            "min-h-13 flex-row items-center gap-2",
            THREAD_LIST_ROW_CONTENT_CLASS_NAME,
            "py-2",
          )}
        >
          {project ? (
            <ProjectFavicon
              environmentId={project.environmentId}
              faviconPath={project.faviconPath}
              projectIcon={project.projectIcon}
              projectTitle={project.title}
              workspaceRoot={project.workspaceRoot}
              size={projectIconSize}
            />
          ) : (
            <SymbolView
              name="person.crop.circle"
              size={projectIconSize}
              type="monochrome"
              tintColorClassName="accent-foreground-tertiary"
            />
          )}
          <View className="min-w-0 flex-1">
            <View className="flex-row items-center gap-1.5">
              <AppText
                numberOfLines={1}
                className="min-w-0 shrink text-sm font-t3-medium text-foreground"
              >
                {name}
              </AppText>
              {leadLabel ? (
                <View className="shrink-0 rounded bg-grouped-card px-1 py-px">
                  <AppText className="text-3xs text-foreground-muted">{leadLabel}</AppText>
                </View>
              ) : null}
            </View>
            {detail ? (
              <AppText numberOfLines={1} className="text-xs text-foreground-tertiary">
                {detail}
              </AppText>
            ) : null}
          </View>
          <SeatStatus seat={seat} timeLabel={timeLabel} />
        </View>
        {frame.divider}
      </RowPressable>
    </View>
  );
});
