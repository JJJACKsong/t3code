import { roomOverview } from "../homeRoomActivity";
import type { LegendListState } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useAtomValue } from "@effect/atom-react";
import type { RoomCard } from "@t3tools/client-runtime/room-inbox";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { WorkspaceOrder } from "@t3tools/client-runtime/workspace-conversations";
import { useMessages } from "gt-react-native";
import { useImperativeHandle, useLayoutEffect, useMemo, useState, type Ref } from "react";
import { View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { ThreadPrDemandProvider } from "../../../state/thread-pr-demand";
import { scopedProjectKey, scopedThreadKey } from "../../../lib/scopedEntities";
import { useStableCallback } from "../../../lib/useStableCallback";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { showMoreOlderSettled } from "../../../state/olderSettledShelf";
import { workspacesAtom, type WorkspaceNames } from "../../../state/workspaces";
import { useWorkspaceTabControls } from "../../layout/workspace/WorkspaceTabsContext";
import { useThreadListScrollAnchor } from "../../threads/thread-list-scroll-anchor";
import { ThreadListShowMoreRow } from "../../threads/thread-list-items";
import { THREAD_LIST_ROW_LAYOUT } from "../../threads/threadListAnimations";
import { HomeCatalogEmpty, HomeListEmpty } from "../HomeListEmpty";
import {
  buildHomeWorkspaceItems,
  type HomeUnreadRoomsItem,
  type HomeView,
  type HomeWorkspaceHeadingItem,
} from "../homeGroupFirstList";
import { SwipeableScrollGateProvider } from "../thread-swipe-actions";
import { ThreadUndoNotice } from "../ThreadUndoNotice";
import type { HomeListSource } from "../useHomeListSource";
import { useHomeThreadData } from "../useHomeThreadData";
import { useHomeThreadRows } from "../useHomeThreadRows";
import {
  ChatRoomRow,
  ChatRoomsHeading,
  ChatSeatRow,
  ChatShowMoreRow,
  ChatUnreadRoomsRow,
  ChatWaitingHeading,
  ChatWorkspaceHeading,
  useChatRowFace,
} from "./chatRows";
import { slideIn, usePhoneMotion } from "../../../components/phone/motion";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { buildPhoneChatItems, ROOMS_KEY, type PhoneChatItems } from "./phoneChatItems";
import { awayEnvironmentIdsAtom } from "./useHomeOverview";
import { useHeldWhileTouched } from "./useHeldWhileTouched";
import { useFabScroll } from "../FabScrollContext";
import { useWorkspaceActions } from "./useWorkspaceActions";

const ESTIMATED_ROW_HEIGHT = 62;
// Rows away from the viewport skip their swipe actions (see swipe-row-activation), so render
// further ahead: a fast fling then reaches rows that are already built.
const DRAW_DISTANCE = 1_000;

/** Lets the bar take a page back to its top. */
export interface PageScroller {
  readonly toTop: () => void;
}

function createOrderCache() {
  let last: { key: string; order: WorkspaceOrder } | null = null;
  return {
    read: (key: string) => (last?.key === key ? last.order : null),
    commit(key: string, order: WorkspaceOrder | null, syncing: boolean) {
      if (order && (last?.key === key || !syncing)) last = { key, order };
    },
  };
}

export function ChatsPage(props: {
  readonly list: HomeListSource;
  /** Every conversation in one list, or the project folders with theirs. */
  readonly view: HomeView;
  /** The side this page came from, or null when it was simply there. */
  readonly arrival: 1 | -1 | null;
  readonly paddingBottom: number;
  readonly names: WorkspaceNames;
  /** A machine still sends its rows, so the order is not worth keeping yet. */
  readonly syncing: boolean;
  /**
   * Workspaces whose every conversation the user asked for, kept by the caller across tabs. So are
   * the rooms, by the key of their card, that show their members other than the filter says.
   */
  readonly shownInFull: ReadonlySet<string>;
  readonly onShownInFullChange: (workspaceKeys: ReadonlySet<string>) => void;
  readonly onNewTaskIn: (project: EnvironmentProject) => void;
  readonly onOpenRoom: (card: RoomCard) => void;
  readonly scrollerRef: Ref<PageScroller>;
  /** Hands the page swipe what it needs to leave an open row alone. */
  readonly rowOpenRef: { current: (() => boolean) | null };
}) {
  const m = useMessages();
  const { list, names, shownInFull, view } = props;
  const searching = list.searchQuery.trim().length > 0;
  const workspace = useWorkspaceTabControls();
  const onFabScroll = useFabScroll();
  const face = useChatRowFace();
  const data = useHomeThreadData({
    ...list,
    selectedThreadKey: null,
    isGroupFirst: true,
    needsWorkspaceFolders: view === "workspaces",
    onlyOpenableRooms: true,
    shelvesWorking: false,
    allowsProjectFolders: false,
  });
  const { baseThreadListItems, olderSettledFailed, olderSettledShelf, threadListLayout } = data;
  const workspaces = useAtomValue(workspacesAtom);
  const awayEnvironmentIds = useAtomValue(awayEnvironmentIdsAtom);
  const environmentId = list.selectedEnvironmentId;
  const listKey = `${environmentId ?? "all"}:${searching ? "search" : "list"}`;
  // Coming back to the page or pulling it down sorts the list afresh; in between it stays put.
  const [look, setLook] = useState({ visible: list.visible, round: 0 });
  if (look.visible !== list.visible) {
    setLook({ visible: list.visible, round: look.round + (list.visible ? 1 : 0) });
  }
  const orderKey = [
    environmentId,
    list.selectedProjectKey,
    list.originFilter?.value,
    look.round,
  ].join();
  const [kept] = useState(createOrderCache);
  const {
    items: current,
    order,
    pinnedAmong,
  } = useMemo((): PhoneChatItems => {
    const keptOrder = kept.read(orderKey);
    const labelOf = new Map(list.environments.map((item) => [item.environmentId, item.label]));
    const unread = data.heldEnvironmentIds
      .filter((id) => environmentId === null || id === environmentId)
      .map((id): HomeUnreadRoomsItem => ({
        type: "home-unread-rooms",
        key: `home-unread-rooms:${id}`,
        machine: labelOf.get(id) ?? "",
      }));
    const shared = {
      searchQuery: list.searchQuery,
      seatHitKeys: data.seatSearch.hitKeys,
      now: data.now,
      queuedThreadKeys: data.queuedThreadKeys,
      baseItems: baseThreadListItems,
    };
    const built: PhoneChatItems =
      view === "workspaces"
        ? {
            items: buildHomeWorkspaceItems(
              {
                ...shared,
                folders: data.workspaceFolders,
                roomTitleByThreadKey: data.roomTitleByThreadKey,
                disabled: !data.loaded,
              },
              m,
            ),
            order: null,
            pinnedAmong: [],
          }
        : buildPhoneChatItems(
            {
              ...shared,
              environmentId,
              projectKeys: data.scopedProjectKeys,
              cards: data.roomCards,
              showsSeats: (key) => shownInFull.has(key) !== data.showRoomSeats,
              seatMessageKeys: data.seatSearch.messageOnlyKeys,
              standaloneThreads: data.standaloneThreads,
              pinnedMoves: data.pinnedMoves,
              awayEnvironmentIds,
              workspaces,
              names,
              keptOrder,
              openByWorkspace: data.chatWorkspaceOpenByKey,
              shownInFull,
            },
            m,
          );
    return unread.length === 0 ? built : { ...built, items: [...built.items, ...unread] };
  }, [
    awayEnvironmentIds,
    baseThreadListItems,
    data.chatWorkspaceOpenByKey,
    data.heldEnvironmentIds,
    data.loaded,
    data.now,
    data.pinnedMoves,
    data.queuedThreadKeys,
    data.roomCards,
    data.roomTitleByThreadKey,
    data.scopedProjectKeys,
    data.seatSearch,
    data.showRoomSeats,
    data.standaloneThreads,
    data.workspaceFolders,
    environmentId,
    kept,
    orderKey,
    list.environments,
    list.searchQuery,
    m,
    names,
    shownInFull,
    view,
    workspaces,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only committed rows seed the next build, without rebuilding the list to store its own order
  useLayoutEffect(() => {
    kept.commit(orderKey, order, props.syncing);
  }, [kept, order, orderKey, props.syncing]);
  const held = useHeldWhileTouched({ listKey, items: current });
  const items = held.value.listKey === listKey ? held.value.items : current;
  const hasAnything =
    searching ||
    items.length > 0 ||
    list.allThreads.some((thread) => thread.archivedAt === null) ||
    data.roomCards.length > 0 ||
    (view === "workspaces"
      ? data.workspaceFolders.length > 0
      : list.projects.some(
          (project) =>
            (environmentId === null || project.environmentId === environmentId) &&
            project.archivedAt == null &&
            !isScratchProject(
              project,
              data.serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot,
            ) &&
            (data.scopedProjectKeys === null ||
              data.scopedProjectKeys.has(scopedProjectKey(project.environmentId, project.id))),
        ));
  const [noticeClearance, setNoticeClearance] = useState(0);
  const paddingBottom = Math.max(noticeClearance, props.paddingBottom);
  // A search is a list of its own, so the one it covers comes back where it was.
  const keepsOffset = view === "conversations" && !searching;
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
    held.scrollProps.onScroll();
    onFabScroll?.(event);
    if (keepsOffset) {
      workspace?.recordScrollOffset("threads", Math.max(0, event.nativeEvent.contentOffset.y));
    }
  };
  const menu = useWorkspaceActions(list, props.onNewTaskIn);
  const toggleWorkspace = (item: HomeWorkspaceHeadingItem) =>
    data.setChatWorkspaceOpen(item.workspaceKey, item.expanded === false);
  const toggleShownInFull = (workspaceKey: string) => {
    const next = new Set(shownInFull);
    if (!next.delete(workspaceKey)) next.add(workspaceKey);
    props.onShownInFullChange(next);
  };
  const toggleSeats = useStableCallback((card: RoomCard) => toggleShownInFull(card.key));
  const moveThread = useStableCallback((thread: EnvironmentThreadShell, step: "up" | "down") => {
    const key = scopedThreadKey(thread.environmentId, thread.id);
    const among = pinnedAmong.find((keys) => keys.has(key));
    if (among) void list.actions.moveThread(thread, step, { among });
  });
  const rows = useHomeThreadRows({
    list,
    data,
    items,
    pane: "screen",
    activeNewTask: null,
    takesShortcuts: list.visible,
    face,
    estimatedItemSize: ESTIMATED_ROW_HEIGHT,
    nativeTopInset: 0,
    paddingBottom,
    listMounted: hasAnything,
    onScroll: recordScroll,
    ...(view === "conversations" ? { onMoveThread: moveThread } : {}),
    renderRoomRow: (item, openSeat) =>
      item.type === "home-waiting" ? (
        <ChatWaitingHeading first={item.first} />
      ) : item.type === "home-rooms" ? (
        <ChatRoomsHeading
          item={item}
          onToggle={() => data.setChatWorkspaceOpen(ROOMS_KEY, item.expanded === false)}
        />
      ) : item.type === "home-workspace" ? (
        <ChatWorkspaceHeading
          item={item}
          actions={menu.actionsOf(item.workspaceKey)}
          onAction={menu.act}
          onToggle={toggleWorkspace}
        />
      ) : item.type === "home-workspace-more" ? (
        <ChatShowMoreRow item={item} onPress={() => toggleShownInFull(item.workspaceKey)} />
      ) : item.type === "home-room" ? (
        <ChatRoomRow
          card={item.card}
          overview={item.expanded ? roomOverview(item.card, m) : null}
          now={data.now}
          timeLabel={item.timeLabel}
          expanded={item.expanded}
          cardGroupPosition={item.cardGroupPosition}
          place={item.place}
          offline={item.offline === true}
          onOpen={props.onOpenRoom}
          onToggleSeats={searching ? undefined : toggleSeats}
        />
      ) : item.type === "home-room-seat" ? (
        <ChatSeatRow
          seat={item.seat}
          roomTitle={item.roomTitle}
          cardGroupPosition={item.cardGroupPosition}
          place={item.place}
          offline={item.offline === true}
          onOpenSeat={openSeat}
        />
      ) : item.type === "home-unread-rooms" ? (
        <ChatUnreadRoomsRow machine={item.machine} />
      ) : null,
  });
  const { listRef } = rows;
  const { entering, reduceMotion } = usePhoneMotion(
    props.arrival === null ? undefined : slideIn(props.arrival, 0),
  );
  useImperativeHandle(
    props.scrollerRef,
    () => ({
      toTop: () => void listRef.current?.scrollToOffset({ offset: 0, animated: !reduceMotion }),
    }),
    [listRef, reduceMotion],
  );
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
      entering={props.arrival === null ? undefined : entering}
      style={{ flex: 1 }}
      {...held.touchProps}
      onTouchStart={(event) => {
        rowOpenRef.current = isRowOpen;
        held.touchProps.onTouchStart(event);
      }}
    >
      <View ref={bindContainer} style={{ flex: 1 }}>
        {hasAnything ? (
          <ThreadPrDemandProvider visible={list.visible}>
            <SwipeableScrollGateProvider
              enabled={rows.swipeEnabled}
              activation={rows.swipeRowActivation}
            >
              <GestureDetector gesture={rows.homeScrollGesture}>
                <AnimatedLegendList
                  key={listKey}
                  itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                  {...rows.listProps}
                  onScrollBeginDrag={(event) => {
                    held.scrollProps.onScrollBeginDrag();
                    rows.listProps.onScrollBeginDrag(event);
                  }}
                  onScrollEndDrag={() => {
                    held.scrollProps.onScrollEndDrag();
                    rows.listProps.onScrollEndDrag();
                  }}
                  refreshControl={
                    view === "conversations" && !searching ? (
                      <RefreshControl
                        refreshing={false}
                        onRefresh={() => setLook({ ...look, round: look.round + 1 })}
                      />
                    ) : undefined
                  }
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
                  contentContainerStyle={{ paddingTop: 2, paddingBottom }}
                />
              </GestureDetector>
            </SwipeableScrollGateProvider>
          </ThreadPrDemandProvider>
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
