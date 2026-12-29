import { useActiveRoomThreadKeys } from "../rooms/useProjectRoomThreadKeys";
import {
  buildHomeConversationItems,
  buildHomeWorkspaceItems,
  type HomeListRowItem,
  type HomeView,
} from "./homeGroupFirstList";
import { HomeRoomCardRow, HomeRoomSeatRow, HomeSectionHeader } from "./HomeRoomRows";
import { HomeViewTabs } from "./HomeViewTabs";
import { useMessages } from "gt-react-native";

import { useContentTopInset } from "../../components/ui/useBarInset";
import { usePaneRole } from "../../components/ui/Pane";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { RecentSearchList } from "./RecentSearchList";
import { useActiveNewTask } from "../../state/active-new-task";
import type { LegendListState } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { THREAD_LIST_ROW_LAYOUT } from "../threads/threadListAnimations";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  startTransition,
  use,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import {
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type ScrollViewProps,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cn } from "../../lib/cn";
import {
  ANDROID_READING_MAX_WIDTH,
  deriveCenteredContentHorizontalPadding,
} from "../../lib/layout";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../native/v5-workspace-context";
import {
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { useWorkspaceListEmptyTopInset } from "../layout/workspace/workspace-list-insets";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { showMoreOlderSettled } from "../../state/olderSettledShelf";
import { ThreadListShowMoreRow } from "../threads/thread-list-items";
import { EnvironmentScopeBar } from "../threads/EnvironmentScopeBar";
import { resolveEnvironmentSwipeDirection, stepEnvironmentScopeFromRef } from "./environment-swipe";
import { prependHybridFoldersToThreadListItems } from "../threads/mobileHybridFolders";
import { useThreadListScrollAnchor } from "../threads/thread-list-scroll-anchor";
import { sortHomeProjectScopes } from "./homeThreadList";
import { SwipeableScrollGateProvider } from "./thread-swipe-actions";
import { holdLaunchSplashForHomeRows, settleLaunchSplashHomeRows } from "./home-launch-splash";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ThreadListFilters } from "./ThreadListFilters";
import { HomeCatalogEmpty, HomeListEmpty } from "./HomeListEmpty";
import { TaskboardEntryButton } from "../taskboard/TaskboardEntryButton";
import { FabTopContext, useFabScroll } from "./FabScrollContext";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import type { HomeListSource } from "./useHomeListSource";
import { useHomeThreadData } from "./useHomeThreadData";
import { useHomeThreadRows } from "./useHomeThreadRows";

interface HomeScreenProps {
  readonly list: HomeListSource;
  /** Splits Home into Conversations and Workspaces, with rooms first. Unset beside a page. */
  readonly groupFirst?:
    | {
        readonly view: HomeView;
        readonly onViewChange: (view: HomeView) => void;
        readonly roomSeats: { readonly shown: boolean; readonly toggle: () => void };
      }
    | undefined;
  readonly searchActive: boolean;
  readonly onOpenTaskboard?: (() => void) | undefined;
  readonly activeTaskboardCount: number;
}

const ESTIMATED_THREAD_LIST_ROW_HEIGHT = 72;

// Rows away from the viewport skip their swipe actions (see
// swipe-row-activation), so render further ahead: a fast fling then reaches
// rows that are already built instead of rows still being rebuilt.
const THREAD_LIST_DRAW_DISTANCE = 1_000;

interface ListScrollTarget {
  readonly index: number;
  readonly viewOffset: number;
}

const ANDROID_LIST_TOP_SPACER_HEIGHT = 8;
/** Where Home's controls start: on Android the edge the row cards share, on iOS the filters'. */
const HOME_CONTROLS_INSET = Platform.OS === "android" ? 12 : 16;

/** The row at the top of the list and how far it sits from the viewport's top edge. */
function createListScrollAnchor() {
  let anchor: { readonly key: string; readonly viewOffset: number } | null = null;
  return {
    record: (state: LegendListState | undefined) => {
      const row = state?.data[state.start] as { readonly key: string } | undefined;
      if (!state || !row) return;
      // Row positions exclude the list header (the spacer below); the scroll offset includes it.
      const top = state.positionAtIndex(state.start) + ANDROID_LIST_TOP_SPACER_HEIGHT;
      anchor = { key: row.key, viewOffset: top - state.scroll };
    },
    resolve: (rows: ReadonlyArray<{ readonly key: string }>): ListScrollTarget | undefined => {
      if (!anchor) return undefined;
      const key = anchor.key;
      const index = rows.findIndex((row) => row.key === key);
      return index < 0 ? undefined : { index, viewOffset: anchor.viewOffset };
    },
  };
}

function HomeTopContentSpacer() {
  return <View style={{ height: ANDROID_LIST_TOP_SPACER_HEIGHT }} />;
}

function HomeScrollView(props: ComponentProps<typeof ScrollView>) {
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  if (Platform.OS !== "ios") return <ScrollView {...props} />;

  // Register the scroll view explicitly; layout and header siblings hide it from UIKit.
  return (
    <ScrollViewMarker style={{ flex: 1 }}>
      <ScrollView
        {...props}
        // UIKit's scroll-edge material needs the scroll view's own surface color.
        className={cn(props.className, sidebarSurface ? "bg-drawer" : "bg-screen")}
      />
    </ScrollViewMarker>
  );
}

function renderHomeScrollView(props: ScrollViewProps) {
  // The list passes its content and ref in these props; keep the marker inside the real ScrollView.
  return <HomeScrollView {...props} />;
}

export function HomeScreen(props: HomeScreenProps) {
  const m = useMessages();
  const { list, groupFirst } = props;
  const isGroupFirst = groupFirst !== undefined;
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const workspace = useWorkspaceTabControls();
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [initialScrollOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const [scrollAnchor] = useState(createListScrollAnchor);
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  const pane = sidebarSurface ? "sidebar" : "screen";
  const contentBackground = sidebarSurface ? "bg-drawer" : "bg-screen";
  const containerClassName = cn(
    "flex-1",
    Platform.OS === "android" ? "bg-header" : contentBackground,
  );
  const columnMetrics = useNativeColumnLayoutMetrics();
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const activeNewTask = useActiveNewTask();
  const sidebarRowThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const emptyTopInset = useWorkspaceListEmptyTopInset();
  const fabTop = use(FabTopContext);
  const onFabScroll = useFabScroll();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const screenMetrics = useNativeLayoutMetrics();
  const contentSideInsets = usesNativeWorkspaceColumns
    ? (columnMetrics ?? screenMetrics)?.safeArea
    : undefined;
  // Wide Android lists need reading-width gutters to clear edges and camera cutouts.
  const { width: windowWidth } = useWindowDimensions();
  const androidListGutter =
    Platform.OS === "android"
      ? deriveCenteredContentHorizontalPadding({
          viewportWidth: windowWidth,
          maxContentWidth: ANDROID_READING_MAX_WIDTH,
          minimumPadding: 0,
        })
      : 0;
  const iosBottomClearance = Math.max(
    columnMetrics?.safeArea.bottom ?? insets.bottom,
    24,
    workspace?.bottomClearance ?? 0,
  );
  const homeView = groupFirst?.view ?? "conversations";
  const showRoomSeats = groupFirst?.roomSeats.shown ?? false;
  const hasSearchQuery = list.searchQuery.trim().length > 0;
  const data = useHomeThreadData({
    ...list,
    selectedThreadKey: activeNewTask ? null : sidebarRowThreadKey,
    isGroupFirst,
    needsWorkspaceFolders: isGroupFirst,
    shelvesWorking: true,
    allowsProjectFolders: true,
  });
  const {
    activeProjectScope,
    baseThreadListItems,
    environmentLabelsById,
    olderSettledFailed,
    olderSettledShelf,
    projectScopes,
    roomCards,
    threadListLayout,
    workspaceFolders,
  } = data;
  const searchEnvironmentId =
    list.selectedEnvironmentId ??
    list.environments.find((environment) => environment.connectionState === "connected")
      ?.environmentId ??
    null;
  const activeRoomThreadKeys = useActiveRoomThreadKeys(isGroupFirst ? null : searchEnvironmentId);
  const [expandedRoomKeys, setExpandedRoomKeys] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRoom = (roomKey: string) =>
    setExpandedRoomKeys((current) => {
      const next = new Set(current);
      if (!next.delete(roomKey)) next.add(roomKey);
      return next;
    });
  const items = useMemo((): ReadonlyArray<HomeListRowItem> => {
    const shared = {
      searchQuery: list.searchQuery,
      now: data.now,
      queuedThreadKeys: data.queuedThreadKeys,
      baseItems: baseThreadListItems,
      environmentId: list.selectedEnvironmentId,
      settlementEnvironmentIds: data.listEnvironments.settlementEnvironmentIds,
      snoozeEnvironmentIds: data.listEnvironments.snoozeEnvironmentIds,
    };
    if (!isGroupFirst) {
      return prependHybridFoldersToThreadListItems(
        {
          ...shared,
          enabled: !data.projectFoldersEnabled,
          projects: list.projects,
          threads: list.threads,
          projectFiltered: activeProjectScope !== null,
          environmentsCount: list.environments.length,
          environmentLabelsById,
          serverConfigs: data.serverConfigs,
          expandedByKey: data.hybridFolderExpandedByKey,
          shelfPreferencesLoading: !data.loaded,
        },
        m,
      );
    }
    if (homeView === "workspaces") {
      return buildHomeWorkspaceItems(
        {
          ...shared,
          seatHitKeys: data.seatSearch.hitKeys,
          folders: workspaceFolders,
          roomTitleByThreadKey: data.roomTitleByThreadKey,
          disabled: !data.loaded,
        },
        m,
      );
    }
    return buildHomeConversationItems(
      {
        ...shared,
        seatHitKeys: data.seatSearch.hitKeys,
        cards: roomCards,
        expandedRoomKeys,
        showRoomSeats,
        standaloneThreads: data.standaloneThreads,
        projectFoldersEnabled: data.projectFoldersEnabled,
        projectKeys: data.scopedProjectKeys,
      },
      m,
    );
  }, [
    activeProjectScope,
    baseThreadListItems,
    data.hybridFolderExpandedByKey,
    data.listEnvironments,
    data.loaded,
    data.now,
    data.projectFoldersEnabled,
    data.queuedThreadKeys,
    data.roomTitleByThreadKey,
    data.scopedProjectKeys,
    data.seatSearch,
    data.serverConfigs,
    data.standaloneThreads,
    environmentLabelsById,
    expandedRoomKeys,
    isGroupFirst,
    homeView,
    list.environments.length,
    list.projects,
    list.searchQuery,
    list.selectedEnvironmentId,
    list.threads,
    m,
    roomCards,
    showRoomSeats,
    workspaceFolders,
  ]);
  const listRowsScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
    state: LegendListState | undefined,
  ) => {
    onFabScroll?.(event);
    // A shrinking result list clamps the offset; keep the pre-search position for the list's remount.
    if (hasSearchQuery) return;
    workspace?.recordScrollOffset(
      "threads",
      Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
    );
    if (Platform.OS === "android") scrollAnchor.record(state);
  };
  const hasAnyThreads =
    list.threads.some((thread) => thread.archivedAt === null) ||
    list.pendingTasks.length > 0 ||
    roomCards.length > 0 ||
    workspaceFolders.length > 0 ||
    threadListLayout.settledCount > 0 ||
    list.projects.some((project) => project.pinnedAt != null && project.archivedAt == null) ||
    (data.projectFoldersEnabled &&
      (activeProjectScope !== null || (threadListLayout.projectFolders?.length ?? 0) > 0));
  const [noticeClearance, setNoticeClearance] = useState(0);
  const listPaddingBottom = Math.max(
    noticeClearance,
    Platform.OS === "ios"
      ? iosBottomClearance
      : floatingTabsEnabled && workspace
        ? workspace.bottomClearance
        : Math.max(insets.bottom, 16, (fabTop ?? 0) + 12),
  );
  const listMounted = hasAnyThreads && (Platform.OS !== "android" || items.length > 0);
  const rows = useHomeThreadRows({
    list,
    data,
    items,
    pane,
    activeNewTask,
    takesShortcuts: list.visible && tabActive,
    roomThreadKeys: activeRoomThreadKeys,
    fullSwipeWidth: primaryColumn && columnMetrics ? columnMetrics.width - 20 : undefined,
    estimatedItemSize: ESTIMATED_THREAD_LIST_ROW_HEIGHT,
    nativeTopInset: Platform.OS === "ios" ? contentTopInset : 0,
    paddingBottom: listPaddingBottom,
    listMounted,
    onScroll: listRowsScroll,
    renderRoomRow: (item, openSeat) =>
      item.type === "home-section" ? (
        <HomeSectionHeader section={item.section} count={item.count} />
      ) : item.type === "home-room" ? (
        <HomeRoomCardRow
          card={item.card}
          expanded={item.expanded}
          timeLabel={item.timeLabel}
          cardGroupPosition={item.cardGroupPosition}
          projectByKey={data.projectByKey}
          onOpenSeat={openSeat}
          onToggle={toggleRoom}
        />
      ) : item.type === "home-room-seat" ? (
        <HomeRoomSeatRow
          seat={item.seat}
          roomTitle={item.roomTitle}
          roomNeedsUser={item.roomNeedsUser}
          timeLabel={item.timeLabel}
          cardGroupPosition={item.cardGroupPosition}
          projectByKey={data.projectByKey}
          onOpenSeat={openSeat}
        />
      ) : null,
  });
  const { homeListItems, listRef } = rows;
  // Android unmounts the list for an empty search. A remount measures rows afresh, so a pixel
  // offset drifts; anchor on the row that was at the top when returning to the unfiltered list.
  const [lastListMounted, setLastListMounted] = useState(listMounted);
  const [remountScrollIndex, setRemountScrollIndex] = useState<ListScrollTarget | undefined>();
  if (lastListMounted !== listMounted) {
    setLastListMounted(listMounted);
    setRemountScrollIndex(
      listMounted && Platform.OS === "android" && !hasSearchQuery
        ? scrollAnchor.resolve(homeListItems)
        : undefined,
    );
  }
  const searchMode = threadsTab?.searchMode;
  const restoredOffset = threadsTab?.scrollOffset;
  useSearchScrollRestoration(searchMode, () => {
    if (restoredOffset === undefined) return;
    void listRef.current?.scrollToOffset({
      offset: restoredOffset - contentTopInset,
      animated: false,
    });
  });
  const environmentIds = useMemo(
    () => list.environments.map((environment) => environment.environmentId),
    [list.environments],
  );
  const environmentSwipeEnabled =
    environmentIds.length >= 2 && !hasSearchQuery && activeProjectScope === null;
  const latestEnvironmentIdRef = useRef<EnvironmentId | null>(list.selectedEnvironmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps mutable swipe cursor synced with committed selectedEnvironmentId outside render
  useLayoutEffect(() => {
    latestEnvironmentIdRef.current = list.selectedEnvironmentId;
  }, [list.selectedEnvironmentId]);
  const panOffsetX = useSharedValue(0);
  const environmentSwipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: panOffsetX.get() }],
  }));
  const commitEnvironmentSwipe = useEffectEvent((direction: 1 | -1) => {
    if (rows.isRowOpen()) return;
    const nextEnvironmentId = stepEnvironmentScopeFromRef(
      latestEnvironmentIdRef,
      environmentIds,
      direction,
    );
    if (nextEnvironmentId === undefined) return;
    startTransition(() => {
      list.onEnvironmentChange(nextEnvironmentId, { deferPersist: true });
    });
  });
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const environmentSwipeGesture = Gesture.Pan()
    .enabled(environmentSwipeEnabled)
    // Reserve the outer edge strips for system back gestures.
    .hitSlop({ left: -32, right: -32 })
    .activeOffsetX([-24, 24])
    .failOffsetY([-14, 14])
    .onUpdate((event) => {
      "worklet";
      const damped = Math.max(-32, Math.min(32, event.translationX * 0.35));
      panOffsetX.set(damped);
    })
    .onEnd((event, success) => {
      "worklet";
      const direction = resolveEnvironmentSwipeDirection(event, success);
      if (direction !== null) {
        runOnJS(commitEnvironmentSwipe)(direction);
      }
      panOffsetX.set(withSpring(0, { damping: 24, stiffness: 280, mass: 0.7 }));
    })
    .onFinalize(() => {
      "worklet";
      panOffsetX.set(withSpring(0, { damping: 24, stiffness: 280, mass: 0.7 }));
    });
  const { bindContainer, maintainVisibleContentPosition } = useThreadListScrollAnchor(
    homeListItems,
    list.visible &&
      !hasSearchQuery &&
      (searchMode === undefined || searchMode === "resting") &&
      data.pendingOrder === null &&
      activeNewTask === null &&
      data.loaded,
    list.selectedEnvironmentId,
    `${homeView}:${activeProjectScope?.key ?? ""}`,
    () => listRef.current?.getState(),
  );
  // A hidden list gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut = list.visible && hasAnyThreads && items.length > 0;
  // Until the sidebar column measures itself, Home lays out with the screen's insets (the unfolded
  // Duo's bar edge), then jumps. The column reports presented only after that, so check the tab.
  const awaitsColumnInsets =
    sidebarSurface && tabActive && usesNativeWorkspaceColumns && columnMetrics === null;
  const holdsLaunchSplash = hasRowsToLayOut || awaitsColumnInsets;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the native launch splash, which is outside React, until the rows are gone or this list unmounts; a layout effect runs before the splash hides in this commit
  useLayoutEffect(() => {
    return holdsLaunchSplash ? holdLaunchSplashForHomeRows() : undefined;
  }, [holdsLaunchSplash]);
  const bottomNotice = (
    <ThreadUndoNotice
      visible={list.visible}
      onOpenThread={list.openThread}
      onClearanceChange={setNoticeClearance}
      selectionBar={rows.selectionBar}
    />
  );

  const recentSearchesOverlay = (
    <RecentSearchList
      active={props.searchActive && !hasSearchQuery}
      onSelect={list.onSearchQueryChange}
      surface={sidebarSurface ? "drawer" : "screen"}
      contentInsetAdjustmentBehavior="never"
      contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
      contentContainerStyle={{
        paddingTop: 8,
        paddingBottom: listPaddingBottom,
        paddingLeft: contentSideInsets?.left ?? 0,
        paddingRight: contentSideInsets?.right ?? 0,
      }}
    />
  );

  if (!hasAnyThreads) {
    return (
      <View className={containerClassName}>
        <ScreenContent surface={sidebarSurface ? "drawer" : "screen"}>
          <View className="flex-1">
            <View
              className={cn(
                "flex-1 items-center justify-center px-8",
                Platform.OS !== "android" && contentBackground,
              )}
              style={{
                paddingBottom:
                  Platform.OS === "ios" ? iosBottomClearance : Math.max(insets.bottom, 24),
                paddingTop: emptyTopInset,
                paddingLeft: 32 + (contentSideInsets?.left ?? 0),
                paddingRight: 32 + (contentSideInsets?.right ?? 0),
              }}
            >
              <View className="w-full max-w-[430px]">
                {props.onOpenTaskboard && list.catalogState.hasConnections ? (
                  <View className="mb-4">
                    <TaskboardEntryButton
                      count={props.activeTaskboardCount}
                      onPress={props.onOpenTaskboard}
                      pane={pane}
                    />
                  </View>
                ) : null}
                <HomeCatalogEmpty list={list} prominentAction={Platform.OS === "android"} />
              </View>
            </View>
            {recentSearchesOverlay}
          </View>
        </ScreenContent>
        {bottomNotice}
      </View>
    );
  }

  const environmentScopeBar = (
    <EnvironmentScopeBar
      environments={list.environments}
      selectedEnvironmentId={list.selectedEnvironmentId}
      onEnvironmentChange={list.onEnvironmentChange}
      gutter={sidebarSurface ? 8 : 0}
      inset={sidebarSurface ? undefined : HOME_CONTROLS_INSET}
      pane={pane}
    />
  );
  // The environment scopes both views, so it sits above the control that switches between them.
  const homeControls = groupFirst ? (
    <View
      className={cn(
        "gap-2 pb-2",
        Platform.OS === "android" ? "border-b border-border-subtle bg-screen pt-2.5" : "pt-1",
      )}
    >
      {environmentScopeBar}
      <View
        className="flex-row items-center gap-2"
        style={{ paddingHorizontal: HOME_CONTROLS_INSET }}
      >
        <HomeViewTabs
          view={homeView}
          attentionCount={data.homeAttentionCount}
          workspaceCount={workspaceFolders.length}
          onViewChange={(view) => {
            if (view === homeView) return;
            rows.closeOpenRow();
            void listRef.current?.scrollToOffset({ offset: -contentTopInset, animated: false });
            groupFirst.onViewChange(view);
          }}
        />
        {props.onOpenTaskboard ? (
          <TaskboardEntryButton
            compact
            count={props.activeTaskboardCount}
            onPress={props.onOpenTaskboard}
          />
        ) : null}
      </View>
    </View>
  ) : null;

  // Android draws its bar in flow, so the controls can stay pinned under it. On iOS the list
  // scrolls under a translucent bar, and the controls scroll with it like the filters above them.
  const pinnedControls = Platform.OS === "android" ? homeControls : null;
  const listHeader = (
    <>
      {Platform.OS === "android" ? <HomeTopContentSpacer /> : null}
      {Platform.OS === "ios" && workspace ? (
        <ThreadListFilters
          gutter={sidebarSurface ? 8 : 0}
          originFilter={list.originFilter}
          environments={list.environments}
          projects={pickableProjectGroups(
            sortHomeProjectScopes({
              scopes: projectScopes,
              threads: list.threads,
              pendingTasks: [],
              projectSortOrder: "updated_at",
            }),
          ).map((scope) => ({
            key: scope.key,
            label: scope.title,
          }))}
          selectedEnvironmentId={list.selectedEnvironmentId}
          selectedProjectKey={list.selectedProjectKey}
          onEnvironmentChange={list.onEnvironmentChange}
          onProjectChange={list.onProjectChange}
          roomSeats={groupFirst?.roomSeats}
          selectionActive={rows.selectionMode}
          onToggleSelectionMode={
            rows.hasSelectableThreads || rows.selectionMode
              ? () => (rows.selectionMode ? rows.cancelSelection() : rows.startSelection())
              : undefined
          }
        />
      ) : null}
      {homeControls === null ? (
        <>
          {environmentScopeBar}
          {props.onOpenTaskboard ? (
            <TaskboardEntryButton
              count={props.activeTaskboardCount}
              onPress={props.onOpenTaskboard}
              gutter={sidebarSurface ? 8 : 0}
              pane={pane}
            />
          ) : null}
        </>
      ) : Platform.OS === "ios" ? (
        homeControls
      ) : null}
    </>
  );
  const listEmpty = (
    <HomeListEmpty
      list={list}
      data={data}
      view={homeView}
      variant={Platform.OS === "android" ? "plain" : undefined}
    />
  );

  if (Platform.OS === "android" && items.length === 0) {
    return (
      <View className={containerClassName}>
        <ScreenContent surface="screen">
          {/* Same shape as the list below, so the controls stay mounted when a view empties. */}
          <View className="flex-1">
            {pinnedControls}
            <GestureDetector gesture={environmentSwipeGesture}>
              <Animated.View
                className="flex-1 items-center justify-center px-4"
                style={[{ paddingBottom: insets.bottom }, environmentSwipeStyle]}
              >
                {listEmpty}
              </Animated.View>
            </GestureDetector>
            {recentSearchesOverlay}
          </View>
        </ScreenContent>
        {bottomNotice}
      </View>
    );
  }

  return (
    <View className={containerClassName}>
      <ScreenContent surface="screen">
        <View
          ref={bindContainer}
          className={cn("flex-1", Platform.OS !== "android" && contentBackground)}
        >
          {pinnedControls}
          <GestureDetector gesture={environmentSwipeGesture}>
            <Animated.View style={[{ flex: 1 }, environmentSwipeStyle]}>
              <SwipeableScrollGateProvider
                enabled={rows.swipeEnabled}
                activation={rows.swipeRowActivation}
              >
                <GestureDetector gesture={rows.homeScrollGesture}>
                  <AnimatedLegendList
                    itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                    {...rows.listProps}
                    onLoad={() => {
                      settleLaunchSplashHomeRows();
                      rows.onRowsLoaded();
                    }}
                    renderScrollComponent={Platform.OS === "ios" ? renderHomeScrollView : undefined}
                    drawDistance={THREAD_LIST_DRAW_DISTANCE}
                    maintainVisibleContentPosition={maintainVisibleContentPosition}
                    ListHeaderComponent={listHeader}
                    // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
                    ListHeaderComponentStyle={{ zIndex: 1 }}
                    ListFooterComponent={
                      homeView === "conversations" &&
                      data.settledShelfExpanded &&
                      threadListLayout.hiddenSettledCount > 0 ? (
                        <ThreadListShowMoreRow
                          pane={pane}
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
                    // Rows inset their own content, so the card needs the same inset to clear the edges.
                    ListEmptyComponent={
                      <View className={sidebarSurface ? "px-3" : "px-5"}>{listEmpty}</View>
                    }
                    style={{ flex: 1 }}
                    automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
                    contentInsetAdjustmentBehavior="never"
                    contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
                    initialScrollIndex={remountScrollIndex}
                    initialScrollOffset={
                      remountScrollIndex === undefined && initialScrollOffset > 0
                        ? initialScrollOffset - contentTopInset
                        : undefined
                    }
                    showsVerticalScrollIndicator={false}
                    keyboardDismissMode="on-drag"
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{
                      paddingLeft:
                        (contentSideInsets?.left ?? 0) +
                        (sidebarSurface ? 8 : 0) +
                        androidListGutter,
                      paddingRight:
                        (contentSideInsets?.right ?? 0) +
                        (sidebarSurface ? 8 : 0) +
                        androidListGutter,
                      paddingBottom: listPaddingBottom,
                    }}
                  />
                </GestureDetector>
              </SwipeableScrollGateProvider>
            </Animated.View>
          </GestureDetector>
          {recentSearchesOverlay}
        </View>
      </ScreenContent>
      {bottomNotice}
    </View>
  );
}
