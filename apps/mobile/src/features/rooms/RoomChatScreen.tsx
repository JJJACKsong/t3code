import { useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRef, useViewabilityAmount } from "@legendapp/list/react-native";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  canMarkRoomRead,
  initialRoomHistory,
  prependRoomPage,
  ROOM_HISTORY_PAGE_SIZE,
  ROOM_READ_DELAY_MS,
  roomDayBreaks,
  roomHistoryView,
  roomRequestKey,
  roomApprovalHint,
  selectRunningSeats,
  syncRoomHistory,
  validRoomPage,
} from "@t3tools/client-runtime/room-inbox";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  RoomId,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
} from "@t3tools/contracts/room";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { isAppActive, useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadShells, unconfirmedEnvironmentAtom } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMessageTimeFormatter } from "../threads/useMessageTimeFormatter";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import {
  PendingRoomRequestItem,
  useRoomApprovals,
  mountedApprovalDetail,
} from "./PendingRoomRequestItem";
import { RoomMessage } from "./RoomMessage";

type Params = { environmentId: string; roomId: string; title: string };
type Target = { environmentId: EnvironmentId; threadId: ThreadId };
export function RoomChatScreen({ route }: StaticScreenProps<Params>) {
  const { params } = route;
  return <RoomChat key={JSON.stringify([params.environmentId, params.roomId])} {...params} />;
}

function Working({ seat, count }: { seat: ProjectRoomSeatView; count: number }) {
  const gt = useGT();
  const m = useMessages();
  const thread = useAtomValue(
    environmentThreadShells.threadShellAtom(scopeThreadRef(seat.environmentId, seat.threadId)),
  );
  const start = thread && resolveThreadWorkingStartedAt(thread);
  const now = toServerClock(seat.environmentId, useVisibleSecondClock(Boolean(start)));
  const name = seat.name || seat.handle;
  const label =
    count === 1
      ? gt`${{ name }} is working`
      : gt`${{ name }} and others are working (${{ count }} total)`;
  return (
    <AppText
      numberOfLines={1}
      className="text-center text-sm tabular-nums text-foreground-secondary"
    >
      {start ? `${label} · ${formatDuration(now - Date.parse(start), m)}` : label}
    </AppText>
  );
}

function RoomChat(params: Params) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const top = useBarOverlap();
  const host = EnvironmentId.make(params.environmentId);
  const roomId = RoomId.make(params.roomId);
  const phase = useAtomValue(environmentPresentations.connectionPhaseAtom(host));
  const unconfirmed = useAtomValue(unconfirmedEnvironmentAtom(host));
  const query = useEnvironmentQuery(
    roomsEnvironment.subscribe({ environmentId: host, input: { roomId } }),
  );
  const [cached, setCached] = useState<ProjectRoomSnapshot | null>(null);
  const current = query.data?.detail;
  if (current?.room.id === roomId && current !== cached) setCached(current);
  const detail = current?.room.id === roomId ? current : !query.data ? cached : null;
  const archived = Boolean(detail?.room.archivedAt || query.data?.archivedRoom?.room.id === roomId);
  const online = phase === "connected" && !unconfirmed;
  const focused = useIsFocused();
  const active = useAppActive();
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const running = detail ? selectRunningSeats(detail.seats) : [];
  const lead = detail?.seats.find(
    (s) => s.role === "lead" && s.environmentId === host && s.threadId === detail.room.leadThreadId,
  );
  const openThread = (target: Target) =>
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: target.environmentId,
        threadId: target.threadId,
      }),
    );
  const unavailable = Boolean(query.error || (query.data && !detail && !archived));
  const notice = !online
    ? gt`Disconnected. Waiting to reconnect…`
    : unavailable
      ? gt`Could not load group chat.`
      : archived
        ? gt`This room is archived.`
        : !detail
          ? gt`Loading group chat…`
          : detail.room.pausedAt
            ? gt`This room is paused.`
            : null;
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={detail?.room.title ?? params.title}
        subtitle={
          detail
            ? gt`${{ seats: detail.seats.length }} seats · ${{ working: running.length }} working`
            : null
        }
        trailing={
          lead ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openThread(lead)}
              className="px-2 py-2 active:opacity-60"
            >
              <AppText className="font-t3-medium text-primary">{gt`Process`}</AppText>
            </Pressable>
          ) : null
        }
      />
      <View
        className="flex-1"
        style={{ marginTop: top, paddingBottom: Math.max(insets.bottom, 8) }}
      >
        {notice ? (
          <AppText
            accessibilityLiveRegion="polite"
            className="p-3 text-center text-foreground-muted"
          >
            {notice}
          </AppText>
        ) : null}
        {online && unavailable ? (
          <Button label={gt`Retry`} tone="secondary" onPress={query.refresh} />
        ) : null}
        {detail ? (
          <RoomFeed
            host={host}
            detail={detail}
            openThread={openThread}
            preview={setPreview}
            online={online && !unavailable && query.isSuccess}
            foreground={focused && active && !preview}
          />
        ) : null}
        {lead && !archived ? (
          <View className="gap-2 border-t border-border-subtle px-4 pt-2">
            {running[0] && online && !detail?.room.pausedAt ? (
              <Working seat={running[0]} count={running.length} />
            ) : null}
            <Button
              label={gt`Send a message in the lead thread`}
              tone="secondary"
              onPress={() => openThread(lead)}
              fullWidth
            />
          </View>
        ) : null}
      </View>
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}

type FeedProps = {
  host: EnvironmentId;
  detail: ProjectRoomSnapshot;
  online: boolean;
  foreground: boolean;
  preview: (source: FilePreviewSource) => void;
  openThread: (target: Target) => void;
};
function RoomFeed(props: FeedProps) {
  const gt = useGT();
  const { detail, host, online, foreground } = props;
  const approvals = useRoomApprovals(detail.pendingRequests);
  const getPage = useAtomCommand(roomsEnvironment.history, { reportFailure: false });
  const [history, setHistory] = useState(() => initialRoomHistory(detail));
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const request = useRef<number | null>(null);
  const [atEnd, setAtEnd] = useState(false);
  if (history.live !== detail.entries) {
    const next = syncRoomHistory(history, detail, status === "loading" || !atEnd);
    if (next.reading.generation !== history.reading.generation) {
      setStatus("idle");
      setAtEnd(false);
    }
    setHistory(next);
  }
  const view = roomHistoryView(history);
  const { generation, canLoad, first, missingHistory, ready } = view;
  const load = async () => {
    if (!online || !canLoad || request.current === generation || first === undefined) return;
    request.current = generation;
    setStatus("loading");
    const page = await getPage({
      environmentId: host,
      input: { roomId: detail.room.id, beforeSeq: first, limit: ROOM_HISTORY_PAGE_SIZE },
    });
    if (request.current !== generation) return;
    request.current = null;
    if (page._tag === "Failure" || !validRoomPage(page.value, detail.room.id, first)) {
      setStatus("error");
      return;
    }
    setHistory((prev) => prependRoomPage(prev, page.value, first, generation));
    setStatus("idle");
  };
  const earlier = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discard a history response when a reconnect replaces the window
  useEffect(
    () => () => {
      if (request.current === generation) request.current = null;
    },
    [generation],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch through the frozen unread boundary before mounting the native list
  useEffect(() => {
    if (!online || !foreground || !missingHistory || status !== "idle" || first === undefined)
      return;
    const frame = requestAnimationFrame(() => void earlier());
    return () => cancelAnimationFrame(frame);
  }, [online, foreground, missingHistory, status, first]);
  const button = canLoad ? (
    <Button
      tone="secondary"
      disabled={!online || status === "loading"}
      label={
        status === "error"
          ? gt`Could not load earlier messages. Retry`
          : status === "loading"
            ? gt`Loading earlier messages…`
            : gt`Earlier messages`
      }
      onPress={() => void load()}
    />
  ) : null;
  if (!ready)
    return (
      <View className="flex-1 justify-center px-4">
        {button ?? (
          <AppText className="text-center text-foreground-muted">{gt`Loading group chat…`}</AppText>
        )}
      </View>
    );
  return (
    <Timeline
      key={generation}
      approvals={approvals}
      {...props}
      view={view}
      earlier={button}
      load={() => {
        if (status === "idle") void load();
      }}
      atEnd={atEnd}
      setAtEnd={setAtEnd}
    />
  );
}

const REQUEST_VIEWABILITY = { itemVisiblePercentThreshold: 0 };

function RequestRow(
  props: React.ComponentProps<typeof PendingRoomRequestItem> & { foreground: boolean },
) {
  const [visible, setVisible] = useState(false);
  const [height, setHeight] = useState(144);
  useViewabilityAmount(useCallback((token) => setVisible(token.sizeVisible > 0), []));
  // Keep the measured space when the card releases its thread subscription.
  return visible && props.foreground ? (
    <View className="py-1.5" onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      <PendingRoomRequestItem {...props} />
    </View>
  ) : (
    <View style={{ height }} />
  );
}

function Timeline(
  props: FeedProps & {
    approvals: ReturnType<typeof useRoomApprovals>;
    view: ReturnType<typeof roomHistoryView>;
    earlier: React.ReactElement | null;
    load: () => void;
    atEnd: boolean;
    setAtEnd: (value: boolean) => void;
  },
) {
  const { detail, host, foreground, online, view, atEnd, setAtEnd } = props;
  const gt = useGT();
  const locale = useFormattingLocale();
  const time = useMessageTimeFormatter();
  const now = useNowMinuteMs(foreground);
  const dates = roomDayBreaks(view.items, new Date(now));
  const list = useRef<LegendListRef>(null);
  const navigation = useNavigation();
  const [loaded, setLoaded] = useState(false);
  const [seen, setSeen] = useState(detail.latestSeq);
  const [previousRequests, setPreviousRequests] = useState(detail.pendingRequests);
  const [handled, setHandled] = useState<string | null>(null);
  if (previousRequests !== detail.pendingRequests) {
    const remaining = new Set(detail.pendingRequests.map(roomRequestKey));
    const removed = previousRequests.find(
      (r) => r.kind === "approval" && !remaining.has(roomRequestKey(r)),
    );
    if (removed) setHandled(removed.name || removed.handle);
    setPreviousRequests(detail.pendingRequests);
  }
  const rows = [
    ...view.items,
    ...detail.pendingRequests.map((request) => ({
      type: "request" as const,
      id: roomRequestKey(request),
      request,
    })),
  ];
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set());
  const hint = roomApprovalHint(
    detail.pendingRequests,
    visible,
    props.approvals.states,
    online ? mountedApprovalDetail : undefined,
  );
  const hintLabel = hint?.failed
    ? gt`Approval failed. Review requests`
    : hint?.count === 1
      ? gt`${{ name: hint.name }} is waiting for approval`
      : gt`${{ count: hint?.count ?? 0 }} awaiting approval`;
  const [initialIndex] = useState(() => view.items.findIndex((i) => i.seq === view.unread));
  const canOperate = useEnvironmentScope(host, AuthOrchestrationOperateScope);
  const mark = useAtomCommand(roomsEnvironment.markOwnerRead, { reportFailure: false });
  const lastMarked = useRef(detail.room.ownerLastReadSeq);
  const atBottom = () => {
    const state = list.current?.getState();
    return Boolean(
      state && state.scrollLength > 0 && state.distanceFromEnd <= 2 && state.end >= rows.length - 1,
    );
  };
  const measure = () => {
    const end = atBottom();
    setAtEnd(end);
    if (end) setSeen(detail.latestSeq);
  };
  const update = useEffectEvent(measure);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- recheck native geometry after layout changes, including updates without a scroll event
  useEffect(() => {
    if (!loaded || !foreground) return;
    const frame = requestAnimationFrame(() => update());
    const unsubscribe = list.current?.getState().listen("isAtEnd", () => update());
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe?.();
    };
  }, [loaded, foreground]);
  const acknowledge = useEffectEvent((seq: number) => {
    if (seq !== detail.latestSeq) return;
    if (!isAppActive() || !navigation.isFocused() || !atBottom() || seq <= lastMarked.current)
      return;
    lastMarked.current = seq;
    void mark({ environmentId: host, input: { roomId: detail.room.id, seq } }).then((result) => {
      if (result._tag === "Failure" && lastMarked.current === seq)
        lastMarked.current = detail.room.ownerLastReadSeq;
    });
  });
  const eligible = canMarkRoomRead(
    detail,
    foreground && online && !detail.room.archivedAt && canOperate && loaded,
    atEnd,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the read receipt when the app loses focus or the viewport leaves the end
  useEffect(() => {
    if (!eligible) return;
    const timer = setTimeout(() => acknowledge(detail.latestSeq), ROOM_READ_DELAY_MS);
    return () => clearTimeout(timer);
  }, [eligible, detail.latestSeq]);
  return (
    <View className="flex-1">
      <LegendList
        ref={list}
        data={rows}
        viewabilityConfig={REQUEST_VIEWABILITY}
        onViewableItemsChanged={({ viewableItems }) => {
          const keys = viewableItems
            .filter((token) => token.item.type === "request")
            .map((token) => token.key);
          setVisible((old) =>
            old.size === keys.length && keys.every((key) => old.has(key)) ? old : new Set(keys),
          );
        }}
        renderScrollComponent={NativeScrollView}
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12 }}
        keyExtractor={(item) => item.id}
        estimatedItemSize={112}
        maintainVisibleContentPosition
        maintainScrollAtEnd={{
          animated: false,
          on: { dataChange: true, itemLayout: true, footerLayout: true, layout: true },
        }}
        maintainScrollAtEndThreshold={0.02}
        {...(initialIndex >= 0
          ? { initialScrollIndex: initialIndex }
          : { initialScrollAtEnd: true })}
        onLoad={() => setLoaded(true)}
        onContentSizeChange={measure}
        onScroll={measure}
        onStartReached={props.load}
        onStartReachedThreshold={0.25}
        ListHeaderComponent={props.earlier}
        ListEmptyComponent={
          <AppText className="py-6 text-center text-foreground-muted">{gt`No messages yet.`}</AppText>
        }
        extraData={{
          approvals: props.approvals,
          dates,
          unread: view.unread,
          seats: detail.seats,
          time,
          foreground,
          online,
          archived: detail.room.archivedAt,
        }}
        renderItem={({ item }) => {
          if (item.type === "request")
            return (
              <RequestRow
                key={item.id}
                chat
                approvals={props.approvals}
                foreground={foreground}
                host={host}
                seats={detail.seats}
                request={item.request}
                blocked={!online || Boolean(detail.room.archivedAt)}
                onOpenThread={props.openThread}
              />
            );
          const day = dates.get(item.seq);
          return (
            <View>
              {day ? (
                <AppText className="py-3 text-center text-xs text-foreground-muted">
                  {day === "today"
                    ? gt`Today`
                    : day === "yesterday"
                      ? gt`Yesterday`
                      : day.toLocaleDateString(locale)}
                </AppText>
              ) : null}
              {view.unread === item.seq ? (
                <View className="my-3 flex-row items-center gap-2">
                  <View className="h-px flex-1 bg-primary" />
                  <AppText className="text-xs font-t3-medium text-primary">{gt`New messages below`}</AppText>
                  <View className="h-px flex-1 bg-primary" />
                </View>
              ) : null}
              <RoomMessage
                host={host}
                item={item}
                time={time(item.createdAt)}
                seats={detail.seats}
                preview={props.preview}
              />
            </View>
          );
        }}
        ListFooterComponent={
          <View className="gap-3">
            {handled ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Dismiss`}
                onPress={() => setHandled(null)}
                className="p-2"
              >
                <AppText
                  accessibilityLiveRegion="polite"
                  className="text-center text-xs text-foreground-muted"
                >
                  {handled} · {gt`This request is no longer pending.`} ×
                </AppText>
              </Pressable>
            ) : null}
          </View>
        }
      />
      {hint ? (
        <View className="absolute bottom-2 self-center">
          <Button
            label={hintLabel}
            onPress={() =>
              void list.current?.scrollToKey({ key: hint.key, animated: true, viewPosition: 0 })
            }
          />
        </View>
      ) : !atEnd &&
        (detail.latestSeq > seen || detail.pendingRequests.some((r) => r.kind === "user_input")) ? (
        <View className="absolute bottom-2 self-center">
          <Button
            label={gt`New messages`}
            onPress={() => void list.current?.scrollToEnd({ animated: true })}
          />
        </View>
      ) : null}
    </View>
  );
}
