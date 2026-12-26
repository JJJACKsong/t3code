import type { LegendListState } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import type { RoomCard } from "@t3tools/client-runtime/room-inbox";
import { useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { showMoreOlderSettled } from "../../../state/olderSettledShelf";
import { useWorkspaceTabControls } from "../../layout/workspace/WorkspaceTabsContext";
import { useThreadListScrollAnchor } from "../../threads/thread-list-scroll-anchor";
import { ThreadListShowMoreRow } from "../../threads/thread-list-items";
import { THREAD_LIST_ROW_LAYOUT } from "../../threads/threadListAnimations";
import { HomeCatalogEmpty, HomeListEmpty } from "../HomeListEmpty";
import {
  buildHomeWorkspaceItems,
  type HomeListRowItem,
  type HomeView,
} from "../homeGroupFirstList";
import { SwipeableScrollGateProvider } from "../thread-swipe-actions";
import { ThreadUndoNotice } from "../ThreadUndoNotice";
import type { HomeListSource } from "../useHomeListSource";
import { useHomeThreadData } from "../useHomeThreadData";
import { useHomeThreadRows } from "../useHomeThreadRows";
import { ChatRoomRow, ChatSeatRow, useChatRowFace } from "./chatRows";
import { slideIn } from "../../../components/phone/motion";
import { buildPhoneChatItems } from "./phoneChatItems";

const ESTIMATED_ROW_HEIGHT = 62;
// Rows away from the viewport skip their swipe actions (see swipe-row-activation), so render
// further ahead: a fast fling then reaches rows that are already built.
const DRAW_DISTANCE = 1_000;

export function ChatsPage(props: {
  readonly list: HomeListSource;
  /** Every conversation in one list, or the project folders with theirs. */
  readonly view: HomeView;
  /** The side this page came from, or null when it was simply there. */
  readonly arrival: 1 | -1 | null;
  readonly paddingBottom: number;
  readonly onOpenRoom: (card: RoomCard) => void;
  /** Hands the page swipe what it needs to leave an open row alone. */
  readonly rowOpenRef: { current: (() => boolean) | null };
}) {
  const m = useMessages();
  const { list, view } = props;
  const searching = list.searchQuery.trim().length > 0;
  const workspace = useWorkspaceTabControls();
  const face = useChatRowFace();
  const data = useHomeThreadData({
    ...list,
    selectedThreadKey: null,
    isGroupFirst: true,
    shelvesWorking: false,
    allowsProjectFolders: false,
  });
  const { baseThreadListItems, olderSettledFailed, olderSettledShelf, threadListLayout } = data;
  const items = useMemo((): ReadonlyArray<HomeListRowItem> => {
    const shared = {
      searchQuery: list.searchQuery,
      seatHitKeys: data.seatSearch.hitKeys,
      now: data.now,
      queuedThreadKeys: data.queuedThreadKeys,
      baseItems: baseThreadListItems,
    };
    return view === "workspaces"
      ? buildHomeWorkspaceItems(
          {
            ...shared,
            folders: data.workspaceFolders,
            roomTitleByThreadKey: data.roomTitleByThreadKey,
            disabled: !data.loaded,
          },
          m,
        )
      : buildPhoneChatItems(
          {
            ...shared,
            environmentId: list.selectedEnvironmentId,
            projectKeys: data.scopedProjectKeys,
            cards: data.roomCards,
            showRoomSeats: data.showRoomSeats,
            standaloneThreads: data.standaloneThreads,
          },
          m,
        );
  }, [
    baseThreadListItems,
    data.loaded,
    data.now,
    data.queuedThreadKeys,
    data.roomCards,
    data.roomTitleByThreadKey,
    data.scopedProjectKeys,
    data.seatSearch,
    data.showRoomSeats,
    data.standaloneThreads,
    data.workspaceFolders,
    list.searchQuery,
    list.selectedEnvironmentId,
    m,
    view,
  ]);
  const hasAnything =
    searching ||
    items.length > 0 ||
    list.allThreads.some((thread) => thread.archivedAt === null) ||
    data.roomCards.length > 0 ||
    data.workspaceFolders.length > 0;
  const [noticeClearance, setNoticeClearance] = useState(0);
  const paddingBottom = Math.max(noticeClearance, props.paddingBottom);
  // A search is a list of its own, so the one it covers comes back where it was.
  const keepsOffset = view === "conversations" && !searching;
  const environmentId = list.selectedEnvironmentId;
  const listKey = `${environmentId ?? "all"}:${searching ? "search" : "list"}`;
  const [shown, setShown] = useState(() => ({
    key: listKey,
    environmentId,
    offset: keepsOffset ? (workspace?.getScrollOffset("threads") ?? 0) : 0,
  }));
  if (shown.key !== listKey) {
    setShown({
      key: listKey,
      environmentId,
      offset:
        keepsOffset && shown.environmentId === environmentId
          ? (workspace?.getScrollOffset("threads") ?? 0)
          : 0,
    });
  }
  const recordScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
    _state: LegendListState | undefined,
  ) => {
    if (keepsOffset) {
      workspace?.recordScrollOffset("threads", Math.max(0, event.nativeEvent.contentOffset.y));
    }
  };
  const rows = useHomeThreadRows({
    list,
    data,
    items,
    pane: "screen",
    activeNewTask: null,
    takesShortcuts: list.visible,
    face: view === "conversations" ? face : undefined,
    estimatedItemSize: ESTIMATED_ROW_HEIGHT,
    nativeTopInset: 0,
    paddingBottom,
    listMounted: hasAnything,
    onScroll: recordScroll,
    renderRoomRow: (item, openSeat) =>
      item.type === "home-room" ? (
        <ChatRoomRow
          card={item.card}
          now={data.now}
          timeLabel={item.timeLabel}
          cardGroupPosition={item.cardGroupPosition}
          onOpen={props.onOpenRoom}
          onOpenSeat={openSeat}
        />
      ) : item.type === "home-room-seat" ? (
        <ChatSeatRow
          seat={item.seat}
          roomTitle={item.roomTitle}
          cardGroupPosition={item.cardGroupPosition}
          onOpenSeat={openSeat}
        />
      ) : null,
  });
  const { bindContainer, maintainVisibleContentPosition } = useThreadListScrollAnchor(
    rows.homeListItems,
    list.visible && !searching && data.pendingOrder === null && data.loaded,
    list.selectedEnvironmentId,
    `${view}:${data.activeProjectScope?.key ?? ""}`,
    () => rows.listRef.current?.getState(),
  );
  const { rowOpenRef } = props;
  const { isRowOpen } = rows;
  return (
    <Animated.View
      entering={props.arrival === null ? undefined : slideIn(props.arrival, 0)}
      style={{ flex: 1 }}
      onTouchStart={() => {
        rowOpenRef.current = isRowOpen;
      }}
    >
      <View ref={bindContainer} style={{ flex: 1 }}>
        {hasAnything ? (
          <SwipeableScrollGateProvider
            enabled={rows.swipeEnabled}
            activation={rows.swipeRowActivation}
          >
            <GestureDetector gesture={rows.homeScrollGesture}>
              <AnimatedLegendList
                key={listKey}
                itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                {...rows.listProps}
                onLoad={rows.onRowsLoaded}
                drawDistance={DRAW_DISTANCE}
                maintainVisibleContentPosition={maintainVisibleContentPosition}
                ListFooterComponent={
                  view === "conversations" &&
                  data.settledShelfExpanded &&
                  threadListLayout.hiddenSettledCount > 0 ? (
                    <ThreadListShowMoreRow
                      pane="screen"
                      hiddenCount={threadListLayout.hiddenSettledCount}
                      {...(olderSettledShelf.loading
                        ? { state: "loading" as const }
                        : olderSettledFailed
                          ? { state: "failed" as const }
                          : {})}
                      onPress={() =>
                        showMoreOlderSettled(
                          olderSettledShelf,
                          olderSettledFailed,
                          data.showMoreSettled,
                        )
                      }
                    />
                  ) : null
                }
                ListEmptyComponent={
                  <View className="px-5">
                    <HomeListEmpty list={list} data={data} view={view} />
                  </View>
                }
                style={{ flex: 1 }}
                initialScrollOffset={shown.offset || undefined}
                renderScrollComponent={NativeScrollView}
                showsVerticalScrollIndicator={false}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingTop: 14, paddingBottom }}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
        ) : (
          <View
            className="flex-1 items-center justify-center px-8"
            style={{ paddingBottom: props.paddingBottom }}
          >
            <View className="w-full max-w-[430px]">
              <HomeCatalogEmpty list={list} />
            </View>
          </View>
        )}
      </View>
      <ThreadUndoNotice
        visible={list.visible}
        onOpenThread={list.openThread}
        onClearanceChange={setNoticeClearance}
        selectionBar={rows.selectionBar}
      />
    </Animated.View>
  );
}
