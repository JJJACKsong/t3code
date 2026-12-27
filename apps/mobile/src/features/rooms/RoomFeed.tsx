import { LegendList, type LegendListRef, useViewabilityAmount } from "@legendapp/list/react-native";
import {
  canMarkRoomRead,
  initialRoomHistory,
  prependRoomPage,
  ROOM_HISTORY_PAGE_SIZE,
  ROOM_READ_DELAY_MS,
  roomLinkCards,
  roomDayBreaks,
  roomHistoryView,
  roomRequestKey,
  roomRequestsInOrder,
  roomApprovalHint,
  type RoomTimelineItem,
  type RoomOutgoing,
  syncRoomHistory,
  validRoomPage,
} from "@t3tools/client-runtime/room-inbox";
import { roomRequestStates, waitingSinceMs } from "@t3tools/client-runtime/home-overview";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMessageTimeFormatter } from "../threads/useMessageTimeFormatter";
import {
  PendingRoomRequestItem,
  type useRoomApprovals,
  mountedApprovalDetail,
} from "./PendingRoomRequestItem";
import { RoomMessage } from "./RoomMessage";
import { OwnerBubble, PhoneRoomMessage } from "./phone/PhoneRoomMessage";
import { RoomAsk } from "./phone/RoomAsk";
import { PhoneText } from "../../components/phone/PhoneText";
import { usePhoneColors } from "../../components/phone/phoneTheme";
import type { ReplyTarget } from "../home/phone/AskCard";
import { homeSends } from "../home/phone/homeRequests";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { JumpPill } from "../threads/phone/OverMessageBox";

import { useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useThreadShells } from "../../state/entities";
import { taskboardEnvironment } from "../../state/taskboard";
import { useGT, useMessages } from "gt-react-native";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  type ReactNode,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Pressable, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { isAppActive } from "../../lib/appState";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScope } from "../../state/session";
type Target = { environmentId: EnvironmentId; threadId: ThreadId };
type FeedProps = {
  approvals: ReturnType<typeof useRoomApprovals>;
  actions: (item: RoomTimelineItem) => void;
  sent: RoomOutgoing | null;
  jump: number;
  /** Counts the times the user asked to see what waits for them. */
  showWaiting: number;
  /** Phones: types an answer to a member's request. */
  onReply: (target: ReplyTarget) => void;
  host: EnvironmentId;
  detail: ProjectRoomSnapshot;
  online: boolean;
  foreground: boolean;
  preview: (source: FilePreviewSource) => void;
  openThread: (target: Target) => void;
};
export function RoomFeed(props: FeedProps) {
  const gt = useGT();
  const phone = useAndroidPhone();
  const { detail, host, online, foreground } = props;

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
        {button ??
          (phone ? (
            <AppActivityIndicator size="large" accessibilityLabel={gt`Loading group chat…`} />
          ) : (
            <AppText className="text-center text-foreground-muted">{gt`Loading group chat…`}</AppText>
          ))}
      </View>
    );
  return (
    <Timeline
      key={generation}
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

function RequestRow(props: { foreground: boolean; children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [height, setHeight] = useState(144);
  useViewabilityAmount(useCallback((token) => setVisible(token.sizeVisible > 0), []));
  // Keep the measured space when the card releases its thread subscription.
  return visible && props.foreground ? (
    <View className="py-1.5" onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      {props.children}
    </View>
  ) : (
    <View style={{ height }} />
  );
}

function Timeline(
  props: FeedProps & {
    view: ReturnType<typeof roomHistoryView>;
    earlier: React.ReactElement | null;
    load: () => void;
    atEnd: boolean;
    setAtEnd: (value: boolean) => void;
  },
) {
  const { detail, host, foreground, online, view, atEnd, setAtEnd } = props;
  const gt = useGT();
  const phone = useAndroidPhone();
  const colors = usePhoneColors();
  const answers = useSyncExternalStore(homeSends.subscribe, homeSends.snapshot);
  const locale = useFormattingLocale();
  const time = useMessageTimeFormatter();
  const now = useNowMinuteMs(foreground);
  const board = useAtomValue(taskboardEnvironment.snapshot(host));
  const threads = useThreadShells();
  const cards = roomLinkCards(
    host,
    view.items,
    detail.seats,
    threads,
    AsyncResult.getOrElse(board, () => null)?.tasks ?? [],
    useMessages(),
  );
  const dates = roomDayBreaks(view.items, new Date(now));
  const list = useRef<LegendListRef>(null);
  const navigation = useNavigation();
  const [loaded, setLoaded] = useState(false);
  const lastJump = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow only the local submit in the native list
  useEffect(() => {
    if (!loaded || lastJump.current === props.jump) return;
    const frame = requestAnimationFrame(() => {
      lastJump.current = props.jump;
      void list.current?.scrollToEnd({ animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [loaded, props.jump]);
  const [shownRequests, setShownRequests] = useState<ReadonlyArray<string>>([]);
  const requests = phone
    ? roomRequestsInOrder(detail.pendingRequests, shownRequests, (request) => {
        const thread = threads.find(
          (item) => item.id === request.threadId && item.environmentId === request.environmentId,
        );
        return thread?.source.pendingRuntimeRequest ? waitingSinceMs(thread) : null;
      })
    : detail.pendingRequests;
  if (
    phone &&
    (requests.length !== shownRequests.length ||
      requests.some((request, index) => roomRequestKey(request) !== shownRequests[index]))
  )
    setShownRequests(requests.map(roomRequestKey));
  const firstRequest = requests[0] ? roomRequestKey(requests[0]) : null;
  const lastShown = useRef(props.showWaiting);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list when the page's menu asks for it
  useEffect(() => {
    if (!loaded || firstRequest === null || lastShown.current === props.showWaiting) return;
    lastShown.current = props.showWaiting;
    void list.current?.scrollToKey({
      key: firstRequest,
      animated: true,
      viewPosition: 0,
    });
  }, [loaded, props.showWaiting, firstRequest]);
  const [openedWith] = useState(() => new Set(requests.map(roomRequestKey)));
  const anotherCame =
    phone &&
    requests.length > 1 &&
    requests.some((request) => !openedWith.has(roomRequestKey(request)));
  const [seen, setSeen] = useState(detail.latestSeq);
  const states = phone
    ? roomRequestStates(detail.pendingRequests, answers)
    : props.approvals.states;
  const [previousRequests, setPreviousRequests] = useState(detail.pendingRequests);
  const [handled, setHandled] = useState<string | null>(null);
  if (previousRequests !== detail.pendingRequests) {
    const remaining = new Set(detail.pendingRequests.map(roomRequestKey));
    const removed = previousRequests.find(
      (r) =>
        r.kind === "approval" &&
        !remaining.has(roomRequestKey(r)) &&
        // What the user answered here needs no telling.
        !(phone && roomRequestStates([r], answers).size > 0),
    );
    if (removed) setHandled(removed.name || removed.handle);
    setPreviousRequests(detail.pendingRequests);
  }
  const rows = [
    ...view.items,
    ...requests.map((request) => ({
      type: "request" as const,
      id: roomRequestKey(request),
      request,
    })),
  ];
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set());
  const hint = roomApprovalHint(
    requests,
    visible,
    states,
    online ? mountedApprovalDetail : undefined,
  );
  // The way down would lie over the buttons of a card, and cards are the last thing there is.
  const cardShows = phone && visible.size > 0;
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
  const [away, setAway] = useState(false);
  const toEnd = () => void list.current?.scrollToEnd({ animated: true });
  const measure = () => {
    const end = atBottom();
    setAtEnd(end);
    const state = list.current?.getState();
    if (state) setAway(state.scrollLength > 0 && state.distanceFromEnd > state.scrollLength / 2);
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
        // Following the end would move the card that is about to be pressed when another comes. The
        // ones it opened with still load and grow, and the last one has to stay in reach.
        maintainScrollAtEnd={
          !anotherCame && {
            animated: false,
            on: { dataChange: true, itemLayout: true, footerLayout: true, layout: true },
          }
        }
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
          cards,
          approvals: props.approvals,
          phone,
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
              <RequestRow key={item.id} foreground={foreground}>
                {phone ? (
                  <RoomAsk
                    request={item.request}
                    seats={detail.seats}
                    disabled={!online || Boolean(detail.room.archivedAt)}
                    onOpenThread={props.openThread}
                    onReply={props.onReply}
                  />
                ) : (
                  <PendingRoomRequestItem
                    chat
                    approvals={props.approvals}
                    host={host}
                    seats={detail.seats}
                    request={item.request}
                    blocked={!online || Boolean(detail.room.archivedAt)}
                    onOpenThread={props.openThread}
                  />
                )}
              </RequestRow>
            );
          const day = dates.get(item.seq);
          const Message = phone ? PhoneRoomMessage : RoomMessage;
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
                  <AppText className="text-xs font-t3-medium text-link">{gt`New messages below`}</AppText>
                  <View className="h-px flex-1 bg-primary" />
                </View>
              ) : null}
              <Message
                cards={cards.get(item.seq)}
                host={host}
                item={item}
                actions={() => props.actions(item)}
                time={time(item.createdAt)}
                seats={detail.seats}
                preview={props.preview}
              />
            </View>
          );
        }}
        ListFooterComponent={
          <View className="gap-3">
            {props.sent && phone ? (
              <View style={{ alignSelf: "flex-end", maxWidth: "82%", marginTop: 12 }}>
                <OwnerBubble>
                  <PhoneText size={15} color={colors.onAccent}>
                    {props.sent.text}
                  </PhoneText>
                </OwnerBubble>
                <PhoneText
                  size={12}
                  color={colors.textMuted}
                  style={{ alignSelf: "flex-end", paddingTop: 5, paddingHorizontal: 8 }}
                >
                  {props.sent.entryId ? gt`Sent` : gt`Sending…`}
                </PhoneText>
              </View>
            ) : props.sent ? (
              <View className="self-end max-w-[88%] rounded-2xl bg-user-bubble p-3">
                <AppText className="text-user-bubble-foreground">{props.sent.text}</AppText>
                <AppText className="text-xs text-user-bubble-foreground">
                  {props.sent.entryId ? gt`Sent` : gt`Sending…`}
                </AppText>
              </View>
            ) : null}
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
        <JumpButton
          label={hintLabel}
          place={cardShows ? "top" : "bottom"}
          up={
            cardShows &&
            requests.map(roomRequestKey).find((key) => key === hint.key || visible.has(key)) ===
              hint.key
          }
          onPress={() =>
            void list.current?.scrollToKey({ key: hint.key, animated: true, viewPosition: 0 })
          }
        />
      ) : cardShows ? null : !atEnd &&
        (detail.latestSeq > seen || detail.pendingRequests.some((r) => r.kind === "user_input")) ? (
        <JumpButton label={gt`New messages`} onPress={toEnd} />
      ) : phone && loaded && away ? (
        <JumpButton
          label={gt({ context: "button, scrolls a chat to its newest message" })`Back to latest`}
          onPress={toEnd}
        />
      ) : null}
    </View>
  );
}

function JumpButton(props: {
  readonly label: string;
  /** At the top it leaves the buttons of the cards at the end free. */
  readonly place?: "top" | "bottom";
  readonly up?: boolean;
  readonly onPress: () => void;
}) {
  const phone = useAndroidPhone();
  return (
    <View
      pointerEvents="box-none"
      className={
        !phone
          ? "absolute bottom-2 self-center"
          : props.place === "top"
            ? "absolute inset-x-3 top-2 items-center"
            : "absolute inset-x-3 bottom-2 items-center"
      }
    >
      {phone ? (
        <JumpPill label={props.label} up={props.up === true} onPress={props.onPress} />
      ) : (
        <Button label={props.label} onPress={props.onPress} />
      )}
    </View>
  );
}
