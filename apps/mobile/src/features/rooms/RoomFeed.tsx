import {
  LegendList,
  type LegendListProps,
  type LegendListRef,
  useViewabilityAmount,
} from "@legendapp/list/react-native";
import {
  canMarkRoomRead,
  initialRoomHistory,
  prependRoomPage,
  ROOM_HISTORY_PAGE_SIZE,
  ROOM_READ_DELAY_MS,
  createRoomLinkCardsSelector,
  roomLinkThreadIds,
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
import { RoomLiveFooter, RoomTimelineNode } from "./RoomLive";
import type { roomActivity } from "./roomActivity";
import { RoomMessage } from "./RoomMessage";
import { OwnerBubble, PhoneRoomMessage } from "./phone/PhoneRoomMessage";
import { RoomAsk } from "./phone/RoomAsk";
import { PhoneText } from "../../components/phone/PhoneText";
import { usePhoneColors } from "../../components/phone/phoneTheme";
import type { ReplyTarget } from "../home/phone/AskCard";
import { homeSends } from "../home/phone/homeRequests";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { ChatList } from "../threads/ChatList";
import { JumpPill, LiftedOverlay } from "../threads/phone/OverMessageBox";
import { isAwayFromChatEnd } from "../threads/threadFeedEndFollow";

import { useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSnapshot } from "@t3tools/contracts/room";
import { useRoomTaskboards } from "./roomTaskboards";
import { useAtomValue } from "@effect/atom-react";
import { readThreadShell } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { useGT, useMessages } from "gt-react-native";
import {
  EMPTY_REQUEST_PAGE,
  showOnRequestPage,
  stepRequestPage,
} from "@t3tools/client-runtime/request-page";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Pressable, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useAnimatedReaction, useSharedValue, type SharedValue } from "react-native-reanimated";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { isAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScope } from "../../state/session";
type Target = { environmentId: EnvironmentId; threadId: ThreadId };
/** Where the message box of a room stands on phones. */
export type RoomBox = {
  readonly height: SharedValue<number>;
  /** Its room under the box while the keyboard is down, which the open keyboard takes over. */
  readonly bottomInset: number;
};
type FeedProps = {
  activity: ReturnType<typeof roomActivity> | null;
  approvals: ReturnType<typeof useRoomApprovals>;
  actions: (item: RoomTimelineItem) => void;
  sent: RoomOutgoing | null;
  jump: number;
  /** Phones: the message box floats over the end of the list, and rises with the keyboard. */
  box: RoomBox;
  /** The last time the user asked to see what waits for them: one request, or null for the first. */
  showWaiting: { readonly times: number; readonly key: string | null };
  /** The requests whose cards are in view, by key. */
  inView: ReadonlySet<string>;
  onInViewChange: Dispatch<SetStateAction<ReadonlySet<string>>>;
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
  const lastHandledShowTimes = useRef(0);
  const claimShowTimes = useCallback((next: number) => {
    if (lastHandledShowTimes.current === next) return false;
    lastHandledShowTimes.current = next;
    return true;
  }, []);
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
      entries={history.entries}
      view={view}
      earlier={button}
      load={() => {
        if (status === "idle") void load();
      }}
      atEnd={atEnd}
      setAtEnd={setAtEnd}
      claimShowTimes={claimShowTimes}
    />
  );
}

/** Breathing room above the floating message box and under the top bar on phones. */
export const PHONE_ROOM_FEED_END_GAP = 16;
export const PHONE_ROOM_FEED_CONTENT_STYLE = {
  paddingHorizontal: 16,
  paddingTop: 20,
  paddingBottom: 20,
} as const;
const DEFAULT_ROOM_FEED_CONTENT_STYLE = {
  paddingHorizontal: 16,
  paddingVertical: 12,
} as const;

/** Cards load and grow, and the keyboard takes room: whoever is at the end keeps the last one in reach. */
const FOLLOW_END = {
  animated: false,
  on: { dataChange: true, itemLayout: true, footerLayout: true, layout: true },
} as const;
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
    entries: ProjectRoomSnapshot["entries"];
    view: ReturnType<typeof roomHistoryView>;
    earlier: React.ReactElement | null;
    load: () => void;
    atEnd: boolean;
    setAtEnd: (value: boolean) => void;
    claimShowTimes: (next: number) => boolean;
  },
) {
  const { detail, host, foreground, online, view, atEnd, setAtEnd, inView, onInViewChange } = props;
  const gt = useGT();
  const phone = useAndroidPhone();
  const reduceMotion = useReduceMotionEnabled();
  const colors = usePhoneColors();
  const answers = useSyncExternalStore(homeSends.subscribe, homeSends.snapshot);
  const locale = useFormattingLocale();
  const time = useMessageTimeFormatter();
  const now = useNowMinuteMs(foreground);
  const roomBoards = useRoomTaskboards(host, detail.seats);
  const threads = useAtomValue(
    environmentThreadShells.roomLinkThreadsAtom(roomLinkThreadIds(view.items)),
  );
  const [selectCards] = useState(createRoomLinkCardsSelector);
  const linkCards = selectCards(
    host,
    view.items,
    detail.seats,
    threads,
    roomBoards.tasks,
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
        // Only new requests need a timestamp. Once shown, they keep their place.
        const thread = readThreadShell(request);
        return thread?.source.pendingRuntimeRequest ? waitingSinceMs(thread) : null;
      })
    : detail.pendingRequests;
  if (
    phone &&
    (requests.length !== shownRequests.length ||
      requests.some((request, index) => roomRequestKey(request) !== shownRequests[index]))
  )
    setShownRequests(requests.map(roomRequestKey));
  const { times: showTimes, key: showKey } = props.showWaiting;
  const showRequest = showKey ?? (requests[0] ? roomRequestKey(requests[0]) : null);
  const states = phone
    ? roomRequestStates(detail.pendingRequests, answers)
    : props.approvals.states;
  const [cards, setCards] = useState({ page: EMPTY_REQUEST_PAGE, showTimes });
  const page = stepRequestPage(
    cards.showTimes === showTimes || showRequest === null
      ? cards.page
      : showOnRequestPage(cards.page, showRequest),
    requests.map(roomRequestKey),
    {
      inView: (key) => inView.has(key),
      answered: (key) => states.get(key) === "sending" || states.get(key) === "sent",
    },
  );
  if (page !== cards.page || showTimes !== cards.showTimes) setCards({ page, showTimes });
  const { claimShowTimes } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list when the page's menu asks for it
  useEffect(() => {
    if (!loaded || !claimShowTimes(showTimes)) return;
    if (showRequest === null || (showKey !== null && showRequest !== showKey)) return;
    void list.current?.scrollToKey({
      key: showRequest,
      animated: !reduceMotion,
      viewPosition: 0,
    });
  }, [claimShowTimes, loaded, reduceMotion, showKey, showRequest, showTimes]);
  const [seen, setSeen] = useState(detail.latestSeq);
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
    ...requests
      .filter((request) => !phone || page.shown.includes(roomRequestKey(request)))
      .map((request) => ({
        type: "request" as const,
        id: roomRequestKey(request),
        request,
      })),
  ];
  // On a phone the message box says it.
  const hint = phone
    ? null
    : roomApprovalHint(requests, inView, states, online ? mountedApprovalDetail : undefined);
  // The way down would lie over the buttons of a card, and cards are the last thing there is.
  const cardShows = phone && inView.size > 0;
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
  const toEnd = () => void list.current?.scrollToEnd({ animated: !reduceMotion });
  const measure = () => {
    const end = atBottom();
    setAtEnd(end);
    const state = list.current?.getState();
    if (state)
      setAway(
        isAwayFromChatEnd({
          atEnd: end,
          distanceFromEnd: state.distanceFromEnd,
          scrollLength: state.scrollLength,
        }),
      );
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
      <RoomList
        listRef={list}
        box={phone ? props.box : null}
        cardShows={cardShows}
        data={rows}
        viewabilityConfig={REQUEST_VIEWABILITY}
        onViewableItemsChanged={({ viewableItems }) => {
          const keys = viewableItems
            .filter((token) => token.item.type === "request")
            .map((token) => token.key);
          onInViewChange((old) =>
            old.size === keys.length && keys.every((key) => old.has(key)) ? old : new Set(keys),
          );
        }}
        style={{ flex: 1 }}
        contentContainerStyle={
          phone ? PHONE_ROOM_FEED_CONTENT_STYLE : DEFAULT_ROOM_FEED_CONTENT_STYLE
        }
        keyExtractor={(item) => item.id}
        estimatedItemSize={112}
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
          props.activity?.active.length ? null : (
            <AppText className="py-6 text-center text-foreground-muted">{gt`No messages yet.`}</AppText>
          )
        }
        extraData={{
          linkCards,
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
                    arrangement={page.shown.join()}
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
          const stamp = time(item.createdAt);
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
              <RoomTimelineNode item={item} time={stamp}>
                <Message
                  cards={linkCards.get(item.seq)}
                  host={host}
                  item={item}
                  actions={() => props.actions(item)}
                  time={stamp}
                  seats={detail.seats}
                  preview={props.preview}
                />
              </RoomTimelineNode>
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
            {props.activity ? (
              <RoomLiveFooter
                activity={props.activity}
                foreground={foreground && online}
                host={host}
                leadThreadId={detail.room.leadThreadId}
                entries={props.entries}
                openThread={props.openThread}
              />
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
          box={props.box}
          label={hintLabel}
          onPress={() =>
            void list.current?.scrollToKey({
              key: hint.key,
              animated: !reduceMotion,
              viewPosition: 0,
            })
          }
        />
      ) : cardShows ? null : !atEnd &&
        (detail.latestSeq > seen ||
          (!phone && detail.pendingRequests.some((r) => r.kind === "user_input"))) ? (
        <JumpButton box={props.box} label={gt`New messages`} onPress={toEnd} />
      ) : phone && loaded && away ? (
        <JumpButton
          box={props.box}
          label={gt({ context: "button, scrolls a chat to its newest message" })`Back to latest`}
          onPress={toEnd}
        />
      ) : null}
    </View>
  );
}

/** A phone shows a room in the same list as a conversation, message box and keyboard included. */
function RoomList<Item>(
  props: Pick<
    LegendListProps<Item>,
    | "data"
    | "viewabilityConfig"
    | "onViewableItemsChanged"
    | "style"
    | "contentContainerStyle"
    | "estimatedItemSize"
    | "initialScrollIndex"
    | "initialScrollAtEnd"
    | "onLoad"
    | "onContentSizeChange"
    | "onScroll"
    | "onStartReached"
    | "onStartReachedThreshold"
    | "ListHeaderComponent"
    | "ListEmptyComponent"
    | "ListFooterComponent"
    | "extraData"
  > & {
    readonly keyExtractor: (item: Item) => string;
    readonly renderItem: (row: { readonly item: Item }) => ReactNode;
    readonly listRef: RefObject<LegendListRef | null>;
    readonly box: RoomBox | null;
    readonly cardShows: boolean;
  },
) {
  const { listRef, box, cardShows, ...list } = props;
  if (!box) {
    return (
      <LegendList
        {...list}
        ref={listRef}
        renderScrollComponent={NativeScrollView}
        contentInsetAdjustmentBehavior="never"
        maintainVisibleContentPosition
        maintainScrollAtEnd={FOLLOW_END}
        maintainScrollAtEndThreshold={0.02}
      />
    );
  }
  return <PhoneRoomChatList {...list} listRef={listRef} box={box} cardShows={cardShows} />;
}

function PhoneRoomChatList<Item>(
  props: Omit<Parameters<typeof RoomList<Item>>[0], "box"> & {
    readonly box: RoomBox;
  },
) {
  const { listRef, box, cardShows, ...list } = props;
  const endInset = useSharedValue(box.height.get() + PHONE_ROOM_FEED_END_GAP);
  useAnimatedReaction(
    () => box.height.value + PHONE_ROOM_FEED_END_GAP,
    (next) => {
      endInset.set(next);
    },
    [box.height],
  );
  return (
    <ChatList
      {...list}
      listRef={listRef}
      contentInsetEndAdjustment={endInset}
      keyboardOffset={box.bottomInset}
      keepsCardsInReach={cardShows}
    />
  );
}

type JumpButtonProps = {
  readonly box: RoomBox;
  readonly label: string;
  readonly onPress: () => void;
};

function JumpButton(props: JumpButtonProps) {
  return useAndroidPhone() ? (
    <JumpOverBox {...props} />
  ) : (
    <View pointerEvents="box-none" className="absolute bottom-2 self-center">
      <Button label={props.label} onPress={props.onPress} />
    </View>
  );
}

function JumpOverBox({ box, label, onPress }: JumpButtonProps) {
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={{ position: "absolute", left: 12, right: 12, bottom: 8 }}
      offset={{ closed: 0, opened: box.bottomInset }}
    >
      <LiftedOverlay lift={box.height}>
        <JumpPill label={label} onPress={onPress} />
      </LiftedOverlay>
    </KeyboardStickyView>
  );
}
