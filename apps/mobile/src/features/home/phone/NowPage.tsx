import {
  homeEntriesByRoom,
  type HomeEnvironmentLink,
  type HomeFinishedEntry,
  type HomeOverview,
  type HomeRunningEntry,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import {
  formatElapsedDurationLabel,
  formatRelativeTimeLabel,
} from "@t3tools/client-runtime/relative-time";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { ScrollView, View, type ScrollViewInstance } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../../lib/appState";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import type { PendingQueuedTask } from "../../../state/use-pending-new-tasks";
import {
  AskCard,
  entryName,
  useWaitingLine,
  useWaitingQuestion,
  type ReplyTarget,
} from "./AskCard";
import type { FullText } from "../../../components/phone/FullTextSheet";
import { HomeHero } from "./HomeHero";
import { ThreadProgress } from "./ThreadProgress";
import { PhoneRow, SectionTitle } from "../../../components/phone/PhoneRow";
import { landFrom, usePhoneMotion, slideIn } from "../../../components/phone/motion";
import { RoomMark, useRoomLabel } from "../../../components/phone/RoomMark";
import { ShowMore } from "../../../components/phone/ShowMore";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PressMorph } from "../../../components/phone/PressMorph";
import { ROW_GAP, usePhoneColors } from "../../../components/phone/phoneTheme";
import type { WorkspaceNames } from "../../../state/workspaces";
import { WorkspaceIcon } from "../../../components/phone/WorkspaceIcon";
import type { PageScroller } from "./ChatsPage";
import type { HomeEntry } from "./homeEntryDetail";
import { useHeldWhileTouched } from "./useHeldWhileTouched";
import { useFabScroll } from "../FabScrollContext";
import type { HomeRequests } from "./useHomeRequests";

const PAGE_ROWS = 20;
const ROW_ICON = 36;
/** How long a running thread says that the user just let it go on. */
const JUST_NOW_MS = 120_000;

export interface NowPageProps {
  readonly visible?: boolean;
  readonly overview: HomeOverview;
  readonly requests: HomeRequests;
  /** Results on their way off the page, by `env:thread`. */
  readonly leaving: ReadonlySet<string>;
  /** Tasks sent from here that their machine does not have yet. */
  readonly unsent: ReadonlyArray<PendingQueuedTask>;
  readonly environmentId: EnvironmentId | null;
  readonly machineName: (environmentId: EnvironmentId) => string;
  readonly machineLink: (environmentId: EnvironmentId) => HomeEnvironmentLink;
  readonly machineCount: number;
  readonly names: WorkspaceNames;
  /** The workspace an entry belongs to, by the key every page uses. */
  readonly workspaceOf: (entry: HomeEntry | PendingQueuedTask) => string;
  readonly nowMs: number;
  /** The side this tab came from, or null when it was simply there. */
  readonly arrival: 1 | -1 | null;
  readonly celebration: number;
  /** The task just sent from the sheet, `env:thread`. */
  readonly launchedKey: string | null;
  readonly paddingBottom: number;
  readonly scrollerRef: Ref<PageScroller>;
  readonly onOpen: (entry: HomeEntry) => void;
  readonly onOpenUnsent: (task: PendingQueuedTask) => void;
  readonly onOpenEnvironments: () => void;
  readonly onOpenThread: (thread: ScopedThreadRef) => void;
  readonly onSeen: (
    entries: readonly [HomeFinishedEntry, ...HomeFinishedEntry[]],
    options?: { readonly quiet?: boolean },
  ) => void;
  readonly onReply: (target: ReplyTarget) => void;
  readonly onShowText: (content: FullText) => void;
}

export function NowPage(props: NowPageProps) {
  const [arrived, setArrived] = useState(props.arrival === null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- blocks mounted after the page's first frame must not slide in with it
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), 0);
    return () => clearTimeout(timer);
  }, []);
  const { environmentId, overview, requests } = props;
  const onFabScroll = useFabScroll();
  const reduceMotion = useReduceMotionEnabled();
  const scroller = useRef<ScrollViewInstance>(null);
  useImperativeHandle(
    props.scrollerRef,
    () => ({ toTop: () => scroller.current?.scrollTo({ y: 0, animated: !reduceMotion }) }),
    [reduceMotion],
  );
  const current = {
    environmentId,
    overview,
    cardKeys: new Set(
      overview.waiting.flatMap(({ key }) => (requests.requests.has(key) ? [key] : [])),
    ),
  };
  const held = useHeldWhileTouched(current);
  const shown = held.value.environmentId === environmentId ? held.value : current;
  return (
    <ScrollView
      ref={scroller}
      {...held.touchProps}
      {...held.scrollProps}
      onScroll={(event) => {
        held.scrollProps.onScroll();
        onFabScroll?.(event);
      }}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: props.paddingBottom }}
    >
      {/* Keyed by machine: the page moves as a whole then, so its rows neither arrive nor leave. */}
      <LayoutAnimationConfig key={props.environmentId ?? "all"} skipExiting skipEntering={arrived}>
        <View>
          <NowContent
            {...props}
            overview={shown.overview}
            cardKeys={shown.cardKeys}
            arrival={arrived ? null : props.arrival}
          />
        </View>
      </LayoutAnimationConfig>
    </ScrollView>
  );
}

function NowContent(
  props: NowPageProps & {
    /** What waits and can be answered right here. */
    readonly cardKeys: ReadonlySet<string>;
  },
) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { arrival, cardKeys, names, overview, requests, workspaceOf } = props;
  const { running: work, finished: results } = homeEntriesByRoom(overview);
  const failedByRoomKey = new Map<string, number>();
  for (const item of overview.finished) {
    if (item.outcome !== "failed" || item.room === null) continue;
    const roomKey = `room:${item.room.environmentId}:${item.room.roomId}`;
    failedByRoomKey.set(roomKey, (failedByRoomKey.get(roomKey) ?? 0) + 1);
  }
  const roomFailedCount = (entry: HomeEntry) =>
    entry.room === null
      ? 0
      : (failedByRoomKey.get(`room:${entry.room.environmentId}:${entry.room.roomId}`) ?? 0);
  const { reduceMotion: still, reflow } = usePhoneMotion();
  const [limits, setLimits] = useState({
    waiting: PAGE_ROWS,
    running: PAGE_ROWS,
    results: PAGE_ROWS,
  });
  const slide = (index: number) =>
    arrival === null || still ? undefined : index < 8 ? slideIn(arrival, index) : false;
  const cards = overview.waiting.filter((entry) => cardKeys.has(entry.key));
  const arrangement = cards
    .map(({ key }) => `${key} ${requests.requests.get(key)?.request?.key ?? ""}`)
    .join();
  const others = overview.waiting.filter((entry) => !cardKeys.has(entry.key));
  const rest = others.slice(0, limits.waiting);
  const hiddenWaiting = others.length - rest.length;
  const unsent = props.unsent.slice(0, limits.running);
  const running = work.slice(0, limits.running);
  const shownResults = results.slice(0, limits.results);
  const hiddenRunning = props.unsent.length + work.length - unsent.length - running.length;
  const hiddenResults = results.length - shownResults.length;
  const runningFrom = 1 + cards.length + rest.length;
  const resultsFrom = runningFrom + 1 + unsent.length + running.length;
  const showsMachine = props.environmentId === null && props.machineCount > 1;
  const placeOf = (entry: HomeEntry | PendingQueuedTask) => {
    const workspaceKey = workspaceOf(entry);
    const title = names.titleOf(workspaceKey);
    const machine = names.machineOf(workspaceKey, entry.environmentId);
    return {
      leading:
        "room" in entry && entry.room ? (
          <RoomMark
            people={entry.room.seatCount}
            color={
              "finishedMs" in entry
                ? entry.outcome === "failed"
                  ? colors.onAccent
                  : colors.onTertiary
                : undefined
            }
          />
        ) : (
          <WorkspaceIcon workspaceKey={workspaceKey} title={title} size={ROW_ICON} />
        ),
      overline: [machine, title].filter(Boolean).join(" · "),
    };
  };
  return (
    <>
      <Animated.View layout={reflow} entering={slide(0) || undefined}>
        <Hero {...props} />
      </Animated.View>
      {cards.map((entry, index) => {
        const failedInRoom = roomFailedCount(entry);
        return (
          <View key={entry.key}>
            <AskCard
              entry={entry}
              requests={requests}
              workspace={names.titleOf(workspaceOf(entry))}
              machineName={props.machineName}
              machineLink={props.machineLink}
              showsMachine={showsMachine}
              arrangement={arrangement}
              last={rest.length === 0 && index === cards.length - 1}
              nowMs={props.nowMs}
              entering={slide(1 + index)}
              onOpen={() => props.onOpen(entry)}
              onOpenThread={props.onOpenThread}
              onReply={props.onReply}
              onShowText={props.onShowText}
            />
            {failedInRoom > 0 ? (
              <PhoneText
                size={12.5}
                weight="semibold"
                color={colors.textMuted}
                style={{ paddingHorizontal: 14, marginBottom: 6 }}
              >
                {gt`${plural(
                  { count: failedInRoom },
                  {
                    one: part`${{ count: failedInRoom }} failed`,
                    other: part`${{ count: failedInRoom }} failed`,
                  },
                )}`}
              </PhoneText>
            ) : null}
          </View>
        );
      })}
      {rest.length > 0 ? (
        <Animated.View layout={reflow} style={{ gap: ROW_GAP }}>
          {rest.map((entry, index) => (
            <WaitingRow
              entering={slide(1 + cards.length + index)}
              key={entry.key}
              entry={entry}
              failedCount={roomFailedCount(entry)}
              first={index === 0}
              last={index === rest.length - 1}
              overline={[
                showsMachine ? props.machineName(entry.environmentId) : null,
                names.titleOf(workspaceOf(entry)),
              ]
                .filter(Boolean)
                .join(" · ")}
              nowMs={props.nowMs}
              onPress={() => props.onOpen(entry)}
            />
          ))}
        </Animated.View>
      ) : null}
      {hiddenWaiting > 0 ? (
        <ShowMore
          count={hiddenWaiting}
          onPress={() => setLimits({ ...limits, waiting: limits.waiting + PAGE_ROWS })}
        />
      ) : null}
      {running.length + unsent.length > 0 ? (
        <>
          <SectionTitle entering={slide(runningFrom)}>{gt({
            context: "heading over the work that runs right now",
          })`In progress`}</SectionTitle>
          <Animated.View layout={reflow} style={{ gap: ROW_GAP }}>
            {unsent.map((task, index) => (
              <PhoneRow
                key={task.key}
                {...placeOf(task)}
                title={task.title}
                titleLines={2}
                detail={
                  props.machineLink(task.environmentId) === "live"
                    ? gt`Not sent yet`
                    : gt`Sends once ${{ machine: props.machineName(task.environmentId) }} is back`
                }
                detailLines={2}
                first={index === 0}
                last={index === unsent.length - 1 && running.length === 0}
                entering={slide(runningFrom + 1 + index) ?? landFrom(30)}
                onPress={() => props.onOpenUnsent(task)}
              />
            ))}
            {running.map(({ key, entry, entries }, index) => (
              <RunningRow
                visible={props.visible ?? true}
                key={key}
                {...placeOf(entry)}
                entry={entry}
                count={entries.length}
                failedCount={failedByRoomKey.get(key) ?? 0}
                nodded={entries.find(
                  (item) => props.nowMs - (requests.nods.get(item.key) ?? 0) < JUST_NOW_MS,
                )}
                nowMs={props.nowMs}
                first={index === 0 && unsent.length === 0}
                last={index === running.length - 1}
                entering={
                  slide(runningFrom + 1 + unsent.length + index) ??
                  (entry.key === props.launchedKey
                    ? landFrom(30)
                    : entries.some((item) => requests.nods.has(item.key))
                      ? landFrom(-26)
                      : undefined)
                }
                onPress={() => props.onOpen(entry)}
              />
            ))}
          </Animated.View>
          {hiddenRunning > 0 ? (
            <ShowMore
              count={hiddenRunning}
              onPress={() => setLimits({ ...limits, running: limits.running + PAGE_ROWS })}
            />
          ) : null}
        </>
      ) : null}
      {shownResults.length > 0 ? (
        <>
          <SectionTitle entering={slide(resultsFrom)}>{gt`Just finished, no hurry`}</SectionTitle>
          <Animated.View layout={reflow} style={{ gap: ROW_GAP }}>
            {shownResults.map(({ key, entry, entries }, index) => {
              const failedEntries = entries.filter((item) => item.outcome === "failed");
              const shownEntry = failedEntries[0] ?? entry;
              return (
                <ResultRow
                  key={`${key}:${shownEntry.finishedMs}`}
                  {...placeOf(shownEntry)}
                  entry={shownEntry}
                  groupSize={entries.length}
                  failedCount={failedEntries.length}
                  leaving={entries.some((item) => props.leaving.has(item.key))}
                  nowMs={props.nowMs}
                  first={index === 0}
                  last={index === shownResults.length - 1}
                  entering={slide(resultsFrom + 1 + index)}
                  onPress={() => {
                    props.onSeen(entries, { quiet: true });
                    props.onOpen(shownEntry);
                  }}
                  onSeen={() => props.onSeen(entries)}
                />
              );
            })}
          </Animated.View>
          {hiddenResults > 0 ? (
            <ShowMore
              count={hiddenResults}
              onPress={() => setLimits({ ...limits, results: limits.results + PAGE_ROWS })}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function Hero(props: NowPageProps) {
  const gt = useGT();
  const { overview } = props;
  const waiting = overview.waiting.length;
  const running = overview.running.length;
  const offline = overview.unreachableEnvironmentIds;
  const offlineLine =
    offline.length === 0
      ? null
      : offline.length === 1
        ? gt`${{ machine: props.machineName(offline[0]!) }} is not connected`
        : gt`${plural(
            { count: offline.length },
            {
              one: part`${{ count: offline.length }} machine is not connected`,
              other: part`${{ count: offline.length }} machines are not connected`,
            },
          )}`;
  const failedCount = overview.finished.filter((entry) => entry.outcome === "failed").length;
  const failedLine =
    failedCount === 0
      ? null
      : gt`${plural(
          { count: failedCount },
          {
            one: part`${{ count: failedCount }} failed`,
            other: part`${{ count: failedCount }} failed`,
          },
        )}`;
  const calm = offlineLine === null && failedCount === 0;
  const runningLine =
    running === 0
      ? gt`Nothing running`
      : calm
        ? gt`${plural(
            { count: running },
            {
              one: part`${{ count: running }} running, all fine`,
              other: part`${{ count: running }} running, all fine`,
            },
          )}`
        : gt({ context: "line under what waits: how much work runs" })`${plural(
            { count: running },
            {
              one: part`${{ count: running }} running`,
              other: part`${{ count: running }} running`,
            },
          )}`;
  const shared = { standing: overview.standing, celebration: props.celebration };
  if (props.machineCount === 0) {
    return (
      <HomeHero
        {...shared}
        standing="syncing"
        mark="…"
        title={gt`No machine yet`}
        detail={gt`Connect one to see its work here.`}
        onPress={props.onOpenEnvironments}
      />
    );
  }
  switch (overview.standing) {
    case "waiting":
      return (
        <HomeHero
          {...shared}
          mark={String(waiting)}
          title={gt`${plural(
            { count: waiting },
            {
              one: part`${{ count: waiting }} thing waits for you`,
              other: part`${{ count: waiting }} things wait for you`,
            },
          )}`}
          detail={[runningLine, failedLine, offlineLine].filter(Boolean).join(" · ")}
        />
      );
    case "unreachable":
      return (
        <HomeHero
          {...shared}
          mark="?"
          title={offline.length === 1 ? gt`Not connected` : (offlineLine ?? "")}
          subtitle={offline.length === 1 ? props.machineName(offline[0]!) : undefined}
          detail={gt`Whether something waits there shows once it is back.`}
          onPress={props.onOpenEnvironments}
        />
      );
    case "syncing":
      return (
        <HomeHero
          {...shared}
          mark="…"
          title={gt`Connecting…`}
          detail={gt`Checking whether something waits for you.`}
        />
      );
    case "clear":
      return failedCount > 0 ? (
        <HomeHero
          {...shared}
          warning
          mark="!"
          title={failedLine ?? ""}
          detail={[runningLine, offlineLine].filter(Boolean).join(" · ")}
        />
      ) : (
        <HomeHero {...shared} mark="✓" title={gt`All dealt with`} detail={runningLine} />
      );
  }
}

function WaitingRow(props: {
  readonly entering?: false | ReturnType<typeof landFrom> | undefined;
  readonly entry: HomeWaitingEntry;
  readonly failedCount: number;
  readonly overline: string;
  readonly nowMs: number;
  readonly first: boolean;
  readonly last: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { entry, failedCount } = props;
  const colors = usePhoneColors();
  const line = useWaitingLine(entryName(entry), entry.sinceMs, props.nowMs);
  const asks = useWaitingQuestion(entry.request);
  const failedNote =
    failedCount > 0
      ? gt`${plural(
          { count: failedCount },
          {
            one: part`${{ count: failedCount }} failed`,
            other: part`${{ count: failedCount }} failed`,
          },
        )}`
      : null;
  return (
    <PhoneRow
      entering={props.entering}
      tone="accent"
      leading={
        entry.room ? <RoomMark people={entry.room.seatCount} color={colors.onAccent} /> : undefined
      }
      overline={props.overline}
      title={line}
      titleLines={3}
      detail={[failedNote, entry.thread?.source.replySummary ?? asks].filter(Boolean).join(" · ")}
      detailLines={2}
      first={props.first}
      last={props.last}
      onPress={props.onPress}
    />
  );
}

/** What comes from a room carries the room's name, and says which member it is about. */
function useEntryText(entry: HomeRunningEntry | HomeFinishedEntry, line: string) {
  const gt = useGT();
  const { room, thread } = entry;
  return room === null
    ? { title: thread.title, detail: line }
    : {
        title: room.title,
        detail: room.seatName ? gt`${{ name: room.seatName }}: ${{ text: line }}` : line,
      };
}

function RunningRow(props: {
  readonly visible: boolean;
  readonly entry: HomeRunningEntry;
  /** How many work at once, where the row stands for a room. */
  readonly count: number;
  /** Unread failed results in the same room, kept visible while another member runs. */
  readonly failedCount: number;
  readonly leading: ReactNode;
  readonly overline: string;
  /** The one the user just let go on. */
  readonly nodded: HomeRunningEntry | undefined;
  readonly nowMs: number;
  readonly first: boolean;
  readonly last: boolean;
  readonly entering?: false | ReturnType<typeof landFrom> | undefined;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const roomLabel = useRoomLabel();
  const { count, entry, failedCount, overline } = props;
  const { thread } = entry;
  const { replySummary } = thread.source;
  // The answer is from before this run, so it must not read as what the run came to.
  const line = props.nodded
    ? gt`Got your answer, continuing`
    : replySummary
      ? gt`Last time: ${{ answer: replySummary }}`
      : gt`On it`;
  const { detail: ofOne, title } = useEntryText(props.nodded ?? entry, line);
  const failedNote =
    failedCount > 0
      ? gt`${plural(
          { count: failedCount },
          {
            one: part`${{ count: failedCount }} failed`,
            other: part`${{ count: failedCount }} failed`,
          },
        )}`
      : null;
  const baseDetail =
    count === 1 || props.nodded
      ? ofOne
      : gt({ context: "line under what waits: how much work runs" })`${plural(
          { count },
          { one: part`${{ count }} running`, other: part`${{ count }} running` },
        )}`;
  const detail = [failedNote, baseDetail].filter(Boolean).join(" · ");
  const time =
    entry.startedMs === null
      ? gt`just now`
      : formatElapsedDurationLabel(new Date(entry.startedMs).toISOString(), props.nowMs, m);
  return (
    <PhoneRow
      leading={props.leading}
      overline={overline}
      title={title}
      titleLines={2}
      detail={detail}
      detailLines={2}
      first={props.first}
      last={props.last}
      entering={props.entering}
      accessibilityLabel={[
        entry.room ? roomLabel(entry.room.seatCount) : null,
        overline,
        title,
        detail,
        time,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={props.onPress}
      trailing={
        <>
          <ThreadProgress visible={props.visible} thread={thread} />
          <PhoneText size={13} inControl color={colors.textMuted}>
            {time}
          </PhoneText>
        </>
      }
    />
  );
}

function ResultRow(props: {
  readonly leading: ReactNode;
  readonly overline: string;
  readonly entry: HomeFinishedEntry;
  readonly groupSize: number;
  readonly failedCount: number;
  readonly leaving: boolean;
  readonly nowMs: number;
  readonly first: boolean;
  readonly last: boolean;
  readonly entering?: false | ReturnType<typeof landFrom> | undefined;
  readonly onPress: () => void;
  readonly onSeen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const { entry, failedCount, groupSize } = props;
  const ago = formatRelativeTimeLabel(new Date(entry.finishedMs).toISOString(), m, props.nowMs);
  const failed = entry.outcome === "failed" || failedCount > 0;
  const groupSummary =
    groupSize > 1
      ? failedCount > 0
        ? gt`${{ failed: failedCount }} failed · ${{ count: groupSize }} results`
        : gt`${{ count: groupSize }} results`
      : null;
  const { detail, title } = useEntryText(
    entry,
    failed
      ? gt`Stopped with an error`
      : (entry.thread.source.replySummary ??
          gt({ context: "what a thread that finished its work says" })`Done`),
  );
  return (
    <PhoneRow
      tone={failed ? "accent" : "tertiary"}
      leading={props.leading}
      overline={props.overline}
      title={title}
      titleLines={2}
      // The answer goes last, as the one part that may be long.
      detail={(failed ? [groupSummary, detail, ago] : [ago, groupSummary, detail])
        .filter(Boolean)
        .join(" · ")}
      detailLines={2}
      first={props.first}
      last={props.last}
      entering={props.entering}
      onPress={props.onPress}
      trailing={
        <PressMorph
          accessibilityLabel={
            groupSize > 1
              ? gt`Mark all ${{ count: groupSize }} results in ${{ title }} as read`
              : gt`Put away ${{ title }}`
          }
          backgroundColor={themeColorWithAlpha(failed ? colors.onAccent : colors.onTertiary, 0.13)}
          radius={20}
          pressedRadius={11}
          disabled={props.leaving}
          onPress={props.onSeen}
          contentStyle={{ minHeight: 40, paddingHorizontal: 14 }}
        >
          <PhoneText
            size={13}
            weight="semibold"
            inControl
            color={failed ? colors.onAccent : colors.onTertiary}
          >
            {groupSize > 1
              ? gt`Mark all read`
              : gt({ context: "button, takes a finished result off the page" })`Put away`}
          </PhoneText>
        </PressMorph>
      }
    />
  );
}
