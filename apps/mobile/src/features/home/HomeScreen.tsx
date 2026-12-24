import { useActiveRoomThreadKeys } from "../rooms/useProjectRoomThreadKeys";
import { projectRoomCards, type RoomCardSeat } from "@t3tools/client-runtime/room-inbox";
import { NO_ROOM_SUMMARIES_ATOM, roomSummariesByEnvironmentAtom } from "../../state/rooms";
import { useAtomValueWhileVisible } from "./home-route-visibility";
import {
  buildHomeConversationItems,
  buildHomeWorkspaceFolders,
  buildHomeWorkspaceItems,
  countHomeAttention,
  homeListRowsAreEqual,
  partitionRoomThreads,
  searchRoomSeats,
  type HomeListRowItem,
  type HomeView,
} from "./homeGroupFirstList";
import { HomeRoomCardRow, HomeRoomSeatRow, HomeSectionHeader } from "./HomeRoomRows";
import { HomeViewTabs } from "./HomeViewTabs";
import { createListedThreadGroupsCache } from "@t3tools/client-runtime/state/thread-groups";
import {
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  threadGroupHeadingPermissions,
} from "@t3tools/client-runtime/state/thread-list";
import { useGT, useMessages } from "gt-react-native";

import { useContentTopInset } from "../../components/ui/useBarInset";
import { usePaneRole } from "../../components/ui/Pane";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { RecentSearchList } from "./RecentSearchList";
import { useActiveNewTask } from "../../state/active-new-task";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { ThreadMoveDestination } from "../threads/threadOrder";
import type { LegendListRef, LegendListState } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { THREAD_LIST_ROW_LAYOUT } from "../threads/threadListAnimations";
import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import type { ThreadSelectionState } from "@t3tools/client-runtime/state/thread-selection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SidebarProjectGroupingMode } from "@t3tools/contracts/settings";
import { useAtomValue } from "@effect/atom-react";
import {
  startTransition,
  use,
  useEffect,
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
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { Gesture, GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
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
import { EmptyState } from "../../components/ui/EmptyState";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import type { WorkspaceEnvironment, WorkspaceState } from "../../state/workspaceModel";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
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
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import {
  useThreadListProjectFolders,
  useThreadList,
  useThreadListSnoozePresets,
} from "../threads/useThreadList";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { ThreadJumpHintBadge } from "../keyboard/ThreadJumpHintBadge";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { usePendingThreadOrder } from "../../state/thread-order";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../state/thread-row-permissions";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { showMoreOlderSettled } from "../../state/olderSettledShelf";
import { useThreadRowLayout, useThreadSwipes } from "../threads/thread-row-layout";
import {
  renderThreadListProjectFolderRow,
  ThreadListGroupHeader,
  ThreadListHybridActivityHeader,
  ThreadListHybridFolderRow,
  ThreadListHybridInProgressHeader,
  ThreadListPendingRow,
  ThreadListRow,
  ThreadListSettledShelfHeader,
  ThreadListShowMoreRow,
  ThreadListSnoozedShelfHeader,
  ThreadListWorkingShelfHeader,
} from "../threads/thread-list-items";
import { EnvironmentScopeBar } from "../threads/EnvironmentScopeBar";
import { resolveEnvironmentSwipeDirection, stepEnvironmentScopeFromRef } from "./environment-swipe";
import {
  prependHybridFoldersToThreadListItems,
  shouldShowMobileThreadEnvironmentLabel,
} from "../threads/mobileHybridFolders";
import { useServerConfigs } from "../../state/entities";
import type { ThreadOrigin } from "./home-list-options";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { isThreadListRowItem } from "../threads/threadList";
import {
  insertThreadListShelfSpacer,
  ThreadListShelfSpacer,
  useThreadListShelfAnchor,
  type ThreadListShelfSpacerItem,
} from "../threads/thread-list-shelf-anchor";
import { useThreadListScrollAnchor } from "../threads/thread-list-scroll-anchor";
import { useThreadListShelfPreferences } from "../threads/use-thread-list-shelf-preferences";
import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";
import {
  buildHomeProjectScopes,
  homeProjectDisplayNamesByKey,
  homeProjectIconFallbacksByKey,
  findHomeProjectScope,
  type HomeProjectSortOrder,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { createSwipeRowActivation } from "./swipe-row-activation";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "./thread-swipe-actions";
import { FabTopContext, useFabScroll } from "./FabScrollContext";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { holdLaunchSplashForHomeRows, settleLaunchSplashHomeRows } from "./home-launch-splash";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ThreadListFilters } from "./ThreadListFilters";
import { deriveHomeEmptyState } from "./home-empty-state";
import { TaskboardEntryButton } from "../taskboard/TaskboardEntryButton";
import type { OpenThread } from "./HostPressurePill";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import {
  useThreadListSelection,
  type BulkThreadListHandlers,
} from "../threads/ThreadListSelectionBar";

interface HomeGroupFirst {
  readonly view: HomeView;
  readonly onViewChange: (view: HomeView) => void;
  /** Every thread, whatever its origin: rooms seat threads that agents started. */
  readonly allThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly roomSeats: { readonly shown: boolean; readonly toggle: () => void };
}

interface HomeScreenProps {
  /** Splits Home into Conversations and Workspaces, with rooms first. Unset beside a page. */
  readonly groupFirst?: HomeGroupFirst | undefined;
  /** Whether this list is the one on screen; see `useHomeRouteVisible`. */
  readonly visible: boolean;
  readonly selection: ThreadSelectionState;
  readonly onSelectionChange: (
    next: ThreadSelectionState | ((current: ThreadSelectionState) => ThreadSelectionState),
  ) => void;
  readonly onHasSelectableThreadsChange?: (hasSelectableThreads: boolean) => void;
  readonly bulkActions: BulkThreadListHandlers;
  readonly onOpenThread: OpenThread;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly catalogState: WorkspaceState;
  readonly environments: ReadonlyArray<
    HomeListFilterMenuEnvironment & Pick<WorkspaceEnvironment, "connectionState">
  >;
  readonly searchActive?: boolean;
  readonly searchQuery: string;
  readonly originFilter?:
    | {
        readonly value: ThreadOrigin;
        readonly change: (origin: ThreadOrigin) => void;
        readonly defaultValue?: ThreadOrigin;
      }
    | undefined;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly projectSortOrder: HomeProjectSortOrder;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onEnvironmentChange: (
    environmentId: EnvironmentId | null,
    behavior?: { readonly deferPersist?: boolean },
  ) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly onAddConnection: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenTaskboard?: (() => void) | undefined;
  readonly activeTaskboardCount?: number | undefined;
  readonly onStartNewTask: () => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (
    thread: EnvironmentThreadShell,
    snoozedUntil: string,
  ) => Promise<boolean>;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSetThreadAutoSettle: (
    thread: EnvironmentThreadShell,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly onMoveThread: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => Promise<boolean>;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
}

const ESTIMATED_THREAD_LIST_ROW_HEIGHT = 72;

const NO_THREADS: ReadonlyArray<EnvironmentThreadShell> = [];

type HomeListItem = HomeListRowItem | ThreadListShelfSpacerItem;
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
  const gt = useGT();
  const rowLayout = useThreadRowLayout();
  const threadSwipes = useThreadSwipes();
  const m = useMessages();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const workspace = useWorkspaceTabControls();
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [initialScrollOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const [scrollAnchor] = useState(createListScrollAnchor);
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  const contentBackground = sidebarSurface ? "bg-drawer" : "bg-screen";
  const containerClassName = cn(
    "flex-1",
    Platform.OS === "android" ? "bg-header" : contentBackground,
  );
  const columnMetrics = useNativeColumnLayoutMetrics();
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const activeNewTask = useActiveNewTask();
  const sidebarRowThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const selectedThreadKey = activeNewTask ? null : sidebarRowThreadKey;
  const fullSwipeWidth = primaryColumn && columnMetrics ? columnMetrics.width - 20 : undefined;
  const queuedThreadKeys = useQueuedThreadKeys();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const homeScrollGesture = useNativeGesture();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const emptyTopInset = useWorkspaceListEmptyTopInset();
  const fabTop = use(FabTopContext);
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
  const searchEnvironmentIds =
    props.selectedEnvironmentId === null
      ? props.environments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId)
      : props.environments.some(
            (environment) =>
              environment.environmentId === props.selectedEnvironmentId &&
              environment.connectionState === "connected",
          )
        ? [props.selectedEnvironmentId]
        : [];
  const activeRoomThreadKeys = useActiveRoomThreadKeys(
    props.groupFirst ? null : (props.selectedEnvironmentId ?? searchEnvironmentIds[0] ?? null),
  );
  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) {
      openSwipeableRef.current?.close();
      openSwipeableRef.current = methods;
    }
  };

  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  };

  const handleScrollBeginDrag = () => {
    openSwipeableRef.current?.close();
  };
  const openThreadPullRequests = useOpenThreadPullRequests();
  const handleOpenThreadPullRequests = (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => {
    openSwipeableRef.current?.close();
    openThreadPullRequests(thread, pr);
  };
  const onFabScroll = useFabScroll();
  const listRef = useRef<LegendListRef>(null);
  const searchMode = threadsTab?.searchMode;
  const restoredOffset = threadsTab?.scrollOffset;
  useSearchScrollRestoration(searchMode, () => {
    if (restoredOffset === undefined) return;
    void listRef.current?.scrollToOffset({
      offset: restoredOffset - contentTopInset,
      animated: false,
    });
  });
  const swipeRowActivation = createSwipeRowActivation();
  const activateVisibleRows = (rows: ReadonlyArray<HomeListItem>) => {
    const state = listRef.current?.getState();
    if (state === undefined || !(state.end >= 0)) return;
    swipeRowActivation.activate(
      rows.slice(Math.max(0, state.start - 2), state.end + 3).map((row) => row.key),
    );
  };
  // Status-bar, accessibility and programmatic scrolls bypass the gate; activate visible rows after settling.
  const activationTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the row activation timer on unmount
  useEffect(() => () => clearTimeout(activationTimerRef.current), []);
  const hasSearchQuery = props.searchQuery.trim().length > 0;
  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onFabScroll?.(event);
    // A shrinking result list clamps the offset; keep the pre-search position for the list's remount.
    if (!hasSearchQuery) {
      workspace?.recordScrollOffset(
        "threads",
        Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
      );
      if (Platform.OS === "android") scrollAnchor.record(listRef.current?.getState());
    }
    clearTimeout(activationTimerRef.current);
    activationTimerRef.current = setTimeout(
      () => activateVisibleRows(listRef.current?.getState().data ?? []),
      200,
    );
  };
  const trackListTouches = (event: GestureResponderEvent, started: boolean) => {
    const { changedTouches, touches } = event.nativeEvent;
    swipeRowActivation.trackTouches(
      started ? changedTouches.map((touch) => String(touch.identifier)) : [],
      touches.map((touch) => String(touch.identifier)),
    );
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: handleListScroll,
    onScrollBeginDrag: handleScrollBeginDrag,
  });

  const { projects, selectedEnvironmentId, projectGroupingMode } = props;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode,
        },
        m,
      ),
    [projects, selectedEnvironmentId, projectGroupingMode, m],
  );
  const projectIconFallbacksByKey = useMemo(
    () => homeProjectIconFallbacksByKey(projectScopes),
    [projectScopes],
  );
  const projectByKey = (() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of props.projects) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  })();

  const projectScopeKey = props.selectedProjectKey;
  // An archived project's filter reads as all projects, matching the filter menu.
  const scopedProjectGroup = findHomeProjectScope(
    pickableProjectGroups(projectScopes),
    projectScopeKey,
  );
  const environmentIds = useMemo(
    () => props.environments.map((environment) => environment.environmentId),
    [props.environments],
  );
  const environmentSwipeEnabled =
    environmentIds.length >= 2 && !hasSearchQuery && scopedProjectGroup === null;
  const latestEnvironmentIdRef = useRef<EnvironmentId | null>(props.selectedEnvironmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps mutable swipe cursor synced with committed selectedEnvironmentId outside render
  useLayoutEffect(() => {
    latestEnvironmentIdRef.current = props.selectedEnvironmentId;
  }, [props.selectedEnvironmentId]);
  const panOffsetX = useSharedValue(0);
  const environmentSwipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: panOffsetX.get() }],
  }));
  const commitEnvironmentSwipe = useEffectEvent((direction: 1 | -1) => {
    if (openSwipeableRef.current !== null) return;
    const nextEnvironmentId = stepEnvironmentScopeFromRef(
      latestEnvironmentIdRef,
      environmentIds,
      direction,
    );
    if (nextEnvironmentId === undefined) return;
    startTransition(() => {
      props.onEnvironmentChange(nextEnvironmentId, { deferPersist: true });
    });
  });
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const environmentSwipeGesture = Gesture.Pan()
    .enabled(environmentSwipeEnabled)
    // Reserve the outer edge strips for Android/iOS system back gestures.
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
  const projectDisplayNameByKey = useMemo(
    () => homeProjectDisplayNamesByKey(projects, projectScopes),
    [projects, projectScopes],
  );
  const environmentLabelsById = useSavedEnvironmentLabels();
  const {
    search: threadSearch,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    environmentLabelById: searchEnvironmentLabelById,
  } = useThreadListSearchMatches({
    threads: props.groupFirst?.allThreads ?? props.threads,
    projects: props.projects,
    environmentLabelsById,
    environmentIds: searchEnvironmentIds,
    projectRefs: scopedProjectGroup?.projectRefs ?? null,
    query: props.searchQuery,
    selectedThreadKey,
  });
  const groupFirst = props.groupFirst;
  const isGroupFirst = groupFirst !== undefined;
  const homeView = groupFirst?.view ?? "conversations";
  const showRoomSeats = groupFirst?.roomSeats.shown ?? false;
  const allThreads = groupFirst?.allThreads ?? NO_THREADS;
  const roomSummaries = useAtomValueWhileVisible(
    groupFirst ? roomSummariesByEnvironmentAtom : NO_ROOM_SUMMARIES_ATOM,
    props.visible,
  );
  const roomCards = useMemo(
    () =>
      projectRoomCards({
        roomsByEnvironment: roomSummaries,
        threads: allThreads,
        projectTitleByKey: searchProjectTitleByKey,
      }),
    [roomSummaries, allThreads, searchProjectTitleByKey],
  );
  const { standaloneThreads, roomTitleByThreadKey } = useMemo(
    () => partitionRoomThreads(roomCards, props.threads),
    [roomCards, props.threads],
  );
  const [expandedRoomKeys, setExpandedRoomKeys] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRoom = (roomKey: string) =>
    setExpandedRoomKeys((current) => {
      const next = new Set(current);
      if (!next.delete(roomKey)) next.add(roomKey);
      return next;
    });
  const handleSettleThread = props.onSettleThread;
  const handleSnoozeThread = props.onSnoozeThread;
  const handleUnsnoozeThread = props.onUnsnoozeThread;
  const handlePinThread = props.onPinThread;
  const handleMoveThread = props.onMoveThread;
  const handleUnpinThread = props.onUnpinThread;
  const handleSetThreadAutoSettle = props.onSetThreadAutoSettle;
  const handleRegenerateThreadTitle = props.onRegenerateThreadTitle;
  const handleRenameThread = props.onRenameThread;
  const handleDeleteThread = props.onDeleteThread;
  const handleUnsettleThread = props.onUnsettleThread;
  const [noticeClearance, setNoticeClearance] = useState(0);
  const [settledVisibleCount, setSettledVisibleCount] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  const settledResetKey = `${props.originFilter?.value ?? "all"}:${props.selectedEnvironmentId ?? "all"}:${projectScopeKey ?? "all"}:${props.searchQuery.trim()}`;
  const [lastSettledResetKey, setLastSettledResetKey] = useState(settledResetKey);
  if (lastSettledResetKey !== settledResetKey) {
    setLastSettledResetKey(settledResetKey);
    setSettledVisibleCount(THREAD_LIST_SETTLED_INITIAL_COUNT);
  }
  const showMoreSettled = () =>
    setSettledVisibleCount((count) => count + THREAD_LIST_SETTLED_PAGE_COUNT);
  const {
    loaded: shelfPreferencesLoaded,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    boringSidebarEnabled,
    hybridFolderExpandedByKey,
    collapsedProjectFolderKeys,
    toggledGroupKeys,
    toggleThreadGroup,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
    toggleHybridFolder,
    toggleProjectFolder,
  } = useThreadListShelfPreferences();
  const serverConfigs = useServerConfigs();
  const [readListedThreadGroups] = useState(createListedThreadGroupsCache);
  const listedThreadGroups = readListedThreadGroups(props.threads);
  const {
    projectFolders,
    scopeByKey: folderScopeByKey,
    preferredProjectKey: preferredFolderProjectKey,
    toggleShowAll: toggleProjectFolderShowAll,
    resolveNewThreadProject,
  } = useThreadListProjectFolders({
    enabled: boringSidebarEnabled,
    projectScopes,
    threads: standaloneThreads,
    filterScope: scopedProjectGroup,
    collapsedKeys: collapsedProjectFolderKeys,
    selectedThreadKey,
  });
  const now = useThreadListNow(props.threads);
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const {
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    snoozePresetsByEnvironmentId,
    pinningEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
    titleRegenerationEnvironmentIds,
  } = listEnvironments;
  const rowPermissionsByEnvironmentId = useAtomValue(threadRowPermissionsAtom);
  const {
    locale: snoozeMenuLocale,
    minute: snoozePresetMinute,
    presetsByEnvironment: resolvedSnoozePresets,
  } = useThreadListSnoozePresets(snoozePresetsByEnvironmentId, now);
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);
  const pendingOrder = usePendingThreadOrder();
  const {
    layout: threadListLayout,
    items: baseThreadListItems,
    contentOnlyThreadKeys: listContentOnlyThreadKeys,
    olderSettledShelf,
    olderSettledFailed,
  } = useThreadList({
    threads: standaloneThreads,
    loadedThreads: props.threads,
    pendingTasks: props.pendingTasks,
    environmentId: props.selectedEnvironmentId,
    projectRefs: scopedProjectGroup === null ? null : scopedProjectGroup.projectRefs,
    searchQuery: props.searchQuery,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    ...(searchEnvironmentLabelById === undefined
      ? {}
      : { environmentLabelById: searchEnvironmentLabelById }),
    settlementEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
    queuedThreadKeys,
    settledLimit: settledVisibleCount,
    now,
    pendingOrder,
    shelfPreferencesLoaded,
    workingShelfEnabled,
    workingShelfExpanded,
    projectFolders,
    snoozedShelfExpanded,
    settledShelfExpanded,
    selectedThreadKey,
    toggledGroupKeys,
  });
  const showEnvironmentLabel = shouldShowMobileThreadEnvironmentLabel(
    props.selectedEnvironmentId,
    props.environments.length,
  );
  const scopedProjectKeys = useMemo(
    () =>
      scopedProjectGroup === null
        ? null
        : new Set(
            scopedProjectGroup.projectRefs.map((ref) =>
              scopedProjectKey(ref.environmentId, ref.projectId),
            ),
          ),
    [scopedProjectGroup],
  );
  const seatSearch = useMemo(
    () =>
      searchRoomSeats({
        cards: roomCards,
        searchQuery: props.searchQuery,
        messageMatches: threadSearchMatchByKey,
        projectTitleByKey: searchProjectTitleByKey,
        now,
      }),
    [roomCards, props.searchQuery, threadSearchMatchByKey, searchProjectTitleByKey, now],
  );
  const contentOnlyThreadKeys = useMemo(
    () =>
      seatSearch.messageOnlyKeys.size === 0
        ? listContentOnlyThreadKeys
        : new Set([...listContentOnlyThreadKeys, ...seatSearch.messageOnlyKeys]),
    [listContentOnlyThreadKeys, seatSearch],
  );
  const homeAttentionCount = useMemo(
    () =>
      isGroupFirst
        ? countHomeAttention({
            cards: roomCards,
            standaloneThreads,
            environmentId: props.selectedEnvironmentId,
            projectKeys: scopedProjectKeys,
          })
        : 0,
    [isGroupFirst, roomCards, standaloneThreads, props.selectedEnvironmentId, scopedProjectKeys],
  );
  const workspaceFolders = useMemo(
    () =>
      isGroupFirst
        ? buildHomeWorkspaceFolders({
            cards: roomCards,
            standaloneThreads,
            projects: props.projects,
            projectKeys: scopedProjectKeys,
            environmentId: props.selectedEnvironmentId,
            environmentsCount: props.environments.length,
            environmentLabelsById,
            scratchWorkspaceRootsByEnvironmentId: new Map(
              [...serverConfigs].map(([id, config]) => [id, config.scratchWorkspaceRoot]),
            ),
            expandedByKey: hybridFolderExpandedByKey,
            now,
            settlementEnvironmentIds,
            snoozeEnvironmentIds,
            queuedThreadKeys,
          })
        : [],
    [
      isGroupFirst,
      roomCards,
      standaloneThreads,
      props.projects,
      scopedProjectKeys,
      props.selectedEnvironmentId,
      props.environments.length,
      environmentLabelsById,
      serverConfigs,
      hybridFolderExpandedByKey,
      now,
      settlementEnvironmentIds,
      snoozeEnvironmentIds,
      queuedThreadKeys,
    ],
  );
  const groupFirstItems = useMemo(() => {
    if (!isGroupFirst) return null;
    const shared = {
      searchQuery: props.searchQuery,
      seatHitKeys: seatSearch.hitKeys,
      now,
      queuedThreadKeys,
      baseItems: baseThreadListItems,
    };
    return homeView === "workspaces"
      ? buildHomeWorkspaceItems(
          {
            ...shared,
            folders: workspaceFolders,
            roomTitleByThreadKey,
            disabled: !shelfPreferencesLoaded,
          },
          m,
        )
      : buildHomeConversationItems(
          {
            ...shared,
            cards: roomCards,
            expandedRoomKeys,
            showRoomSeats,
            standaloneThreads,
            projectFoldersEnabled: boringSidebarEnabled,
            environmentId: props.selectedEnvironmentId,
            projectKeys: scopedProjectKeys,
            settlementEnvironmentIds,
            snoozeEnvironmentIds,
          },
          m,
        );
  }, [
    homeView,
    isGroupFirst,
    showRoomSeats,
    props.searchQuery,
    seatSearch,
    now,
    queuedThreadKeys,
    baseThreadListItems,
    workspaceFolders,
    roomTitleByThreadKey,
    shelfPreferencesLoaded,
    m,
    roomCards,
    expandedRoomKeys,
    standaloneThreads,
    boringSidebarEnabled,
    props.selectedEnvironmentId,
    scopedProjectKeys,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
  ]);
  const hybridItems = useMemo(
    () =>
      prependHybridFoldersToThreadListItems(
        {
          enabled: !boringSidebarEnabled && !isGroupFirst,
          baseItems: baseThreadListItems,
          projects: props.projects,
          threads: props.threads,
          environmentId: props.selectedEnvironmentId,
          projectFiltered: scopedProjectGroup !== null,
          searchQuery: props.searchQuery,
          environmentsCount: props.environments.length,
          environmentLabelsById,
          serverConfigs,
          expandedByKey: hybridFolderExpandedByKey,
          now,
          settlementEnvironmentIds,
          snoozeEnvironmentIds,
          queuedThreadKeys,
          shelfPreferencesLoading: !shelfPreferencesLoaded,
        },
        m,
      ),
    [
      baseThreadListItems,
      boringSidebarEnabled,
      environmentLabelsById,
      isGroupFirst,
      hybridFolderExpandedByKey,
      m,
      now,
      props.environments.length,
      props.projects,
      props.searchQuery,
      props.selectedEnvironmentId,
      props.threads,
      queuedThreadKeys,
      scopedProjectGroup,
      serverConfigs,
      settlementEnvironmentIds,
      shelfPreferencesLoaded,
      snoozeEnvironmentIds,
    ],
  );
  const threadListItems: ReadonlyArray<HomeListRowItem> = groupFirstItems ?? hybridItems;
  // Called as `props.onSelectThread(...)`, the compiler would cache this handler on the whole
  // props object, which is new on every render of Home's parent.
  const { onSelectThread, onNewThreadInProject } = props;
  // A row listed for a message match opens the thread at that message, by
  // tap or by shortcut.
  const selectThread = (thread: EnvironmentThreadShell) => {
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const messageId = contentOnlyThreadKeys.has(key)
      ? threadSearchMatchByKey.get(key)?.messageId
      : undefined;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    }
    onSelectThread(thread);
  };
  const openRoomSeat = (seat: RoomCardSeat) => {
    if (seat.thread !== null) selectThread(seat.thread);
    else
      props.onOpenThread({
        environmentId: String(seat.environmentId),
        threadId: String(seat.threadId),
      });
  };
  const visibleThreads = (() => {
    const seen = new Set<string>();
    const result: EnvironmentThreadShell[] = [];
    for (const item of threadListItems) {
      if (item.type !== "list-thread") continue;
      const key = scopedThreadKey(item.item.thread.environmentId, item.item.thread.id);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item.item.thread);
    }
    return result;
  })();
  const hasVisibleThreads = visibleThreads.length > 0;
  const { onHasSelectableThreadsChange } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors filtered visible thread availability up to HomeRouteScreen's Android header filter menu
  useEffect(() => {
    onHasSelectableThreadsChange?.(hasVisibleThreads);
  }, [hasVisibleThreads, onHasSelectableThreadsChange]);
  const {
    selectionMode,
    selectedThreadKeys,
    startSelection,
    toggleSelection,
    cancelSelection,
    selectionBar,
  } = useThreadListSelection({
    selection: props.selection,
    onSelectionChange: props.onSelectionChange,
    visibleThreads,
    active: props.visible,
    now,
    listEnvironments,
    rowPermissionsByEnvironmentId,
    resolvedSnoozePresets,
    queuedThreadKeys,
    actions: props.bulkActions,
    onBeforeEnterSelection: () => openSwipeableRef.current?.close(),
  });
  const homeListItems = insertThreadListShelfSpacer(threadListItems);
  const hasAnyThreads =
    props.threads.some((thread) => thread.archivedAt === null) ||
    props.pendingTasks.length > 0 ||
    roomCards.length > 0 ||
    workspaceFolders.length > 0 ||
    threadListLayout.settledCount > 0 ||
    props.projects.some((project) => project.pinnedAt != null && project.archivedAt == null) ||
    (boringSidebarEnabled &&
      (scopedProjectGroup !== null || (threadListLayout.projectFolders?.length ?? 0) > 0));
  const listPaddingBottom = Math.max(
    noticeClearance,
    Platform.OS === "ios"
      ? iosBottomClearance
      : floatingTabsEnabled && workspace
        ? workspace.bottomClearance
        : Math.max(insets.bottom, 16, (fabTop ?? 0) + 12),
  );
  const listMounted = hasAnyThreads && (Platform.OS !== "android" || threadListItems.length > 0);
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
  const shelfAnchor = useThreadListShelfAnchor({
    listRef,
    listMounted,
    estimatedItemSize: ESTIMATED_THREAD_LIST_ROW_HEIGHT,
    nativeTopInset: Platform.OS === "ios" ? contentTopInset : 0,
    paddingBottom: listPaddingBottom,
    hasShelves: homeListItems !== threadListItems,
  });
  const { bindContainer, maintainVisibleContentPosition } = useThreadListScrollAnchor(
    homeListItems,
    props.visible &&
      !hasSearchQuery &&
      (searchMode === undefined || searchMode === "resting") &&
      pendingOrder === null &&
      activeNewTask === null &&
      shelfPreferencesLoaded,
    props.selectedEnvironmentId,
    `${homeView}:${scopedProjectGroup?.key ?? ""}`,
    () => listRef.current?.getState(),
  );
  const jumpHintByKey = useThreadJumpShortcuts(
    threadListItems.filter(isThreadListRowItem),
    props.visible && tabActive,
    selectThread,
    props.onSelectPendingTask,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the list's visible range after commit to enable swipe gestures on those rows
  useEffect(() => {
    if (swipeEnabled) activateVisibleRows(homeListItems);
  }, [activateVisibleRows, homeListItems, swipeEnabled]);

  const homeItemsAreEqual = (previous: HomeListItem, item: HomeListItem): boolean => {
    if (previous.type === "list-shelf-spacer" && item.type === "list-shelf-spacer") {
      return true;
    }
    if (previous.type !== "list-shelf-spacer" && item.type !== "list-shelf-spacer") {
      return homeListRowsAreEqual(previous, item);
    }
    return false;
  };

  const renderItem = ({ item }: { readonly item: HomeListItem }) => {
    // Pending rows place their own hint, below the section divider they may start with.
    const jumpHint = item.type === "list-pending" ? undefined : jumpHintByKey?.get(item.key);
    // Always a fragment, so the hint coming and going never remounts the row under it.
    return (
      <>
        {renderRow(item)}
        {jumpHint ? <ThreadJumpHintBadge label={jumpHint} /> : null}
      </>
    );
  };
  const renderRow = (item: HomeListItem) => {
    if (item.type === "list-shelf-spacer") {
      return <ThreadListShelfSpacer store={shelfAnchor.store} />;
    }
    if (item.type === "home-section") {
      return <HomeSectionHeader section={item.section} count={item.count} />;
    }
    if (item.type === "home-room") {
      return (
        <HomeRoomCardRow
          card={item.card}
          expanded={item.expanded}
          timeLabel={item.timeLabel}
          cardGroupPosition={item.cardGroupPosition}
          projectByKey={projectByKey}
          onOpenSeat={openRoomSeat}
          onToggle={toggleRoom}
        />
      );
    }
    if (item.type === "home-room-seat") {
      return (
        <HomeRoomSeatRow
          seat={item.seat}
          roomTitle={item.roomTitle}
          roomNeedsUser={item.roomNeedsUser}
          timeLabel={item.timeLabel}
          cardGroupPosition={item.cardGroupPosition}
          projectByKey={projectByKey}
          onOpenSeat={openRoomSeat}
        />
      );
    }
    if (item.type === "hybrid-folder") {
      return (
        <ThreadListHybridFolderRow
          folder={item.folder}
          disabled={item.disabled}
          pane={sidebarSurface ? "sidebar" : "screen"}
          showTrailingDivider={item.showTrailingDivider}
          cardGroupPosition={item.cardGroupPosition}
          onToggle={toggleHybridFolder}
          onNewThreadInProject={props.onNewThreadInProject}
        />
      );
    }
    if (item.type === "hybrid-in-progress-header") {
      return <ThreadListHybridInProgressHeader pane={sidebarSurface ? "sidebar" : "screen"} />;
    }
    if (item.type === "hybrid-activity-header") {
      return <ThreadListHybridActivityHeader pane={sidebarSurface ? "sidebar" : "screen"} />;
    }
    if (item.type === "list-pending") {
      const pendingScopeKey = scopedProjectKey(
        item.pendingTask.environmentId,
        item.pendingTask.projectId,
      );
      return (
        <ThreadListPendingRow
          pane={sidebarSurface ? "sidebar" : "screen"}
          pendingTask={item.pendingTask}
          rowLayout={rowLayout}
          selected={
            activeNewTask?.pendingKey === item.pendingTask.key ||
            (item.pendingTask.kind === "pending" &&
              scopedThreadKey(item.pendingTask.environmentId, item.pendingTask.message.threadId) ===
                selectedThreadKey)
          }
          project={projectByKey.get(pendingScopeKey) ?? null}
          projectDisplayName={projectDisplayNameByKey.get(pendingScopeKey) ?? null}
          projectIconFallbacks={projectIconFallbacksByKey.get(pendingScopeKey)}
          environmentLabel={
            showEnvironmentLabel
              ? (environmentLabelsById.get(item.pendingTask.environmentId) ?? null)
              : null
          }
          environmentMachine={machineByEnvironmentId.get(item.pendingTask.environmentId)}
          showPendingDivider={item.showPendingDivider}
          jumpHint={jumpHintByKey?.get(item.key)}
          showTrailingDivider={item.showTrailingDivider}
          cardGroupPosition={item.cardGroupPosition}
          onSelectPendingTask={props.onSelectPendingTask}
          onDeletePendingTask={props.onDeletePendingTask}
          fullSwipeWidth={fullSwipeWidth}
          onSwipeableClose={handleSwipeableClose}
          onSwipeableWillOpen={handleSwipeableWillOpen}
          simultaneousSwipeGesture={homeScrollGesture}
          activationKey={item.key}
        />
      );
    }
    if (item.type === "list-group") {
      return (
        <ThreadListGroupHeader
          heading={item.heading}
          sharedWakeLabelText={item.sharedWakeLabelText}
          {...threadGroupHeadingPermissions({
            heading: item.heading,
            canOperate: (id) => rowPermissionsByEnvironmentId.get(id)?.canOperateThread === true,
            canTriage: (id) => {
              const permissions = rowPermissionsByEnvironmentId.get(id);
              return permissions?.canOperateThread === true || permissions?.triageOnly === true;
            },
            pinningEnvironmentIds,
            settlementEnvironmentIds,
            snoozeEnvironmentIds,
          })}
          snoozePresets={resolvedSnoozePresets.get(item.heading.environmentIds[0]!)}
          snoozePresetSettings={snoozePresetsByEnvironmentId.get(item.heading.environmentIds[0]!)}
          actions={props.bulkActions}
          onToggle={toggleThreadGroup}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    if (item.type === "list-project-folder" || item.type === "list-project-folder-more") {
      return renderThreadListProjectFolderRow({
        item,
        scopeByKey: folderScopeByKey,
        resolveNewThreadProject: (scope) =>
          resolveNewThreadProject(
            scope,
            (id) => rowPermissionsByEnvironmentId.get(id)?.canOperateThread ?? false,
          ),
        onNewThreadInProject,
        onToggle: toggleProjectFolder,
        onToggleShowAll: toggleProjectFolderShowAll,
        pane: sidebarSurface ? "sidebar" : "screen",
      });
    }
    if (item.type === "list-working-shelf") {
      return (
        <ThreadListWorkingShelfHeader
          count={item.count}
          alignToCards={isGroupFirst && !boringSidebarEnabled}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleWorkingShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    if (item.type === "list-snoozed-shelf") {
      return (
        <ThreadListSnoozedShelfHeader
          count={item.count}
          alignToCards={isGroupFirst && !boringSidebarEnabled}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleSnoozedShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    if (item.type === "list-settled-shelf") {
      return (
        <ThreadListSettledShelfHeader
          count={item.count}
          alignToCards={isGroupFirst && !boringSidebarEnabled}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleSettledShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    const thread = item.item.thread;
    const threadKey = scopedThreadKey(thread.environmentId, thread.id);
    const searchMatchKey = threadSearchMatchKey({
      environmentId: thread.environmentId,
      threadId: thread.id,
    });
    // Only rows listed for their messages show one and open at it.
    const searchMatch = contentOnlyThreadKeys.has(searchMatchKey)
      ? threadSearchMatchByKey.get(searchMatchKey)
      : undefined;
    const rowPermissions =
      rowPermissionsByEnvironmentId.get(thread.environmentId) ?? DEFAULT_THREAD_ROW_PERMISSIONS;
    return (
      <ThreadListRow
        threadSwipes={threadSwipes}
        rowLayout={rowLayout}
        pane={sidebarSurface ? "sidebar" : "screen"}
        selected={threadKey === selectedThreadKey}
        selectionMode={selectionMode}
        multiSelected={selectedThreadKeys.has(threadKey)}
        onStartMultiSelect={startSelection}
        onToggleMultiSelect={toggleSelection}
        fullSwipeWidth={fullSwipeWidth}
        onNewThreadOnBranch={props.onNewThreadOnBranch}
        thread={thread}
        variant={item.item.variant}
        outline={item.item.outline}
        groupEnd={item.item.groupEnd}
        groupActive={item.item.groupActive}
        canGroupThreads={rowPermissions.canGroupThreads}
        threadGroups={listedThreadGroups}
        hasQueuedMessages={item.hasQueuedMessages}
        inProjectRoom={
          item.roomTitle !== undefined ||
          activeRoomThreadKeys.has(`${item.item.thread.environmentId}:${item.item.thread.id}`)
        }
        roomTitle={item.roomTitle}
        snoozed={item.item.snoozed}
        pinned={item.item.pinned}
        wokeAt={item.item.wokeAt}
        snoozePresetMinute={snoozePresetMinute}
        resolvedSnoozePresets={resolvedSnoozePresets.get(thread.environmentId)}
        snoozeWakeLabelText={item.snoozeWakeLabelText}
        timeLabel={item.timeLabel}
        showTrailingDivider={item.showTrailingDivider}
        cardGroupPosition={item.cardGroupPosition}
        project={
          item.hideProjectAndEnvironment
            ? null
            : (projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null)
        }
        projectDisplayName={
          item.hideProjectAndEnvironment
            ? null
            : (projectDisplayNameByKey.get(
                scopedProjectKey(thread.environmentId, thread.projectId),
              ) ?? null)
        }
        projectIconFallbacks={projectIconFallbacksByKey.get(
          scopedProjectKey(thread.environmentId, thread.projectId),
        )}
        providerInstance={resolveProviderInstance(thread)}
        providers={providersByEnvironmentId.get(thread.environmentId)}
        environmentLabel={
          item.hideProjectAndEnvironment || !showEnvironmentLabel
            ? null
            : (environmentLabelsById.get(thread.environmentId) ?? null)
        }
        environmentMachine={machineByEnvironmentId.get(thread.environmentId)}
        searchMatch={searchMatch}
        // Only rows that show the query get it, so a new one does not render the others.
        searchQuery={searchMatch ? threadSearch.query : ""}
        onSelectThread={selectThread}
        onOpenThreadPullRequests={handleOpenThreadPullRequests}
        onDeleteThread={handleDeleteThread}
        onArchiveThread={props.onArchiveThread}
        onRenameThread={handleRenameThread}
        onRegenerateThreadTitle={handleRegenerateThreadTitle}
        titleRegenerationSupported={titleRegenerationEnvironmentIds.has(thread.environmentId)}
        canOperateThread={rowPermissions.canOperateThread}
        triageOnly={rowPermissions.triageOnly}
        canShareWithGuest={rowPermissions.canShareWithGuest}
        canMoveThreads={rowPermissions.canMoveThreads}
        settlementSupported={settlementEnvironmentIds.has(thread.environmentId)}
        onSettleThread={handleSettleThread}
        snoozeSupported={snoozeEnvironmentIds.has(thread.environmentId)}
        snoozePresets={snoozePresetsByEnvironmentId.get(thread.environmentId)}
        pinningSupported={pinningEnvironmentIds.has(thread.environmentId)}
        autoSettleOptOutSupported={autoSettleOptOutEnvironmentIds.has(thread.environmentId)}
        reorderSupported={item.reorderSupported}
        canMoveUp={item.canMoveUp}
        canMoveDown={item.canMoveDown}
        onSnoozeThread={handleSnoozeThread}
        onUnsnoozeThread={handleUnsnoozeThread}
        onUnsettleThread={handleUnsettleThread}
        onPinThread={handlePinThread}
        onUnpinThread={handleUnpinThread}
        onSetThreadAutoSettle={handleSetThreadAutoSettle}
        onMoveThread={handleMoveThread}
        onSwipeableClose={handleSwipeableClose}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        simultaneousSwipeGesture={homeScrollGesture}
        activationKey={item.key}
      />
    );
  };
  const keyExtractor = (item: HomeListItem) => item.key;

  // extraData changes invalidate every visible row; keep reorder support on items and the snooze minute in rows to limit updates.
  const extraData = {
    jumpHintByKey,
    listedThreadGroups,
    snoozeMenuLocale,
    activeNewTask,
    projectByKey,
    projectIconFallbacksByKey,
    projectDisplayNameByKey,
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    pinningEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    titleRegenerationEnvironmentIds,
    snoozePresetsByEnvironmentId,
    rowPermissionsByEnvironmentId,
    environmentLabelsById,
    searchQuery: props.searchQuery,
    selectedThreadKey,
    selectionMode,
    selectedThreadKeys,
    preferredFolderProjectKey,
    folderScopeByKey,
    threadSearchMatchByKey,
    rowLayout,
    threadSwipes,
  };

  // A hidden list gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut = props.visible && hasAnyThreads && threadListItems.length > 0;
  // Until the sidebar column measures itself, Home lays out with the screen's insets (the unfolded
  // Duo's bar edge), then jumps. The column reports presented only after that, so check the tab.
  const awaitsColumnInsets =
    sidebarSurface && tabActive && usesNativeWorkspaceColumns && columnMetrics === null;
  const holdsLaunchSplash = hasRowsToLayOut || awaitsColumnInsets;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the native launch splash, which is outside React, until the rows are gone or this list unmounts; a layout effect runs before the splash hides in this commit
  useLayoutEffect(() => {
    return holdsLaunchSplash ? holdLaunchSplashForHomeRows() : undefined;
  }, [holdsLaunchSplash]);
  const selectedEnvironmentLabel =
    props.selectedEnvironmentId === null
      ? null
      : (environmentLabelsById.get(props.selectedEnvironmentId) ?? "this environment");
  const discovering = useAtomValue(
    relayEnvironmentDiscovery.stateValueAtom,
    (state) => !props.catalogState.hasConnections && state.refreshing,
  );
  const emptyState = deriveHomeEmptyState(
    discovering ? { ...props.catalogState, isLoadingConnections: true } : props.catalogState,
    props.projects.length,
    m,
  );
  const bottomNotice = (
    <ThreadUndoNotice
      visible={props.visible}
      onOpenThread={props.onOpenThread}
      onClearanceChange={setNoticeClearance}
      selectionBar={selectionBar}
    />
  );

  const recentSearchesOverlay = (
    <RecentSearchList
      active={Boolean(props.searchActive) && !hasSearchQuery}
      onSelect={props.onSearchQueryChange}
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
                {props.onOpenTaskboard && props.catalogState.hasConnections ? (
                  <View className="mb-4">
                    <TaskboardEntryButton
                      count={props.activeTaskboardCount ?? 0}
                      onPress={props.onOpenTaskboard}
                      pane={sidebarSurface ? "sidebar" : "screen"}
                    />
                  </View>
                ) : null}
                <EmptyState
                  title={emptyState.title}
                  detail={emptyState.detail}
                  actionLabel={emptyState.showsAddEnvironment ? gt`Add environment` : undefined}
                  onAction={emptyState.showsAddEnvironment ? props.onAddConnection : undefined}
                  action={
                    Platform.OS === "android" && emptyState.showsAddEnvironment ? (
                      <FloatingActionButton
                        label={gt`Add environment`}
                        icon="plus"
                        variant="extended"
                        tone="primary"
                        onPress={props.onAddConnection}
                      />
                    ) : undefined
                  }
                  variant="plain"
                />
                {emptyState.loading ? (
                  <View className="mt-4 items-center">
                    <AppActivityIndicator colorClassName="accent-icon-muted" />
                  </View>
                ) : null}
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
      environments={props.environments}
      selectedEnvironmentId={props.selectedEnvironmentId}
      onEnvironmentChange={props.onEnvironmentChange}
      gutter={sidebarSurface ? 8 : 0}
      inset={sidebarSurface ? undefined : HOME_CONTROLS_INSET}
      pane={sidebarSurface ? "sidebar" : "screen"}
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
          attentionCount={homeAttentionCount}
          workspaceCount={workspaceFolders.length}
          onViewChange={(view) => {
            if (view === homeView) return;
            openSwipeableRef.current?.close();
            void listRef.current?.scrollToOffset({ offset: -contentTopInset, animated: false });
            groupFirst.onViewChange(view);
          }}
        />
        {props.onOpenTaskboard ? (
          <TaskboardEntryButton
            compact
            count={props.activeTaskboardCount ?? 0}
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
          originFilter={props.originFilter}
          environments={props.environments}
          projects={pickableProjectGroups(
            sortHomeProjectScopes({
              scopes: projectScopes,
              threads: props.threads,
              pendingTasks: [],
              projectSortOrder: "updated_at",
            }),
          ).map((scope) => ({
            key: scope.key,
            label: scope.title,
          }))}
          selectedEnvironmentId={props.selectedEnvironmentId}
          selectedProjectKey={props.selectedProjectKey}
          onEnvironmentChange={props.onEnvironmentChange}
          onProjectChange={props.onProjectChange}
          roomSeats={groupFirst?.roomSeats}
          selectionActive={selectionMode}
          onToggleSelectionMode={
            visibleThreads.length > 0 || selectionMode
              ? () => (selectionMode ? cancelSelection() : startSelection())
              : undefined
          }
        />
      ) : null}
      {homeControls === null ? (
        <>
          {environmentScopeBar}
          {props.onOpenTaskboard ? (
            <TaskboardEntryButton
              count={props.activeTaskboardCount ?? 0}
              onPress={props.onOpenTaskboard}
              gutter={sidebarSurface ? 8 : 0}
              pane={sidebarSurface ? "sidebar" : "screen"}
            />
          ) : null}
        </>
      ) : Platform.OS === "ios" ? (
        homeControls
      ) : null}
    </>
  );

  const listEmpty =
    hasSearchQuery && threadSearch.isPending ? (
      <EmptyState
        title={gt`Searching thread messages…`}
        detail={gt`Looking for "${{ query: props.searchQuery }}" in messages.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery && threadSearch.failed ? (
      <EmptyState
        title={gt`Search failed`}
        detail={gt`Couldn't search messages for "${{ query: props.searchQuery }}". Change the search to try again.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery ? (
      <EmptyState
        title={gt`No results`}
        detail={
          homeView === "workspaces"
            ? gt`No workspaces matching "${{ query: props.searchQuery }}".`
            : gt`No threads matching "${{ query: props.searchQuery }}".`
        }
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : homeView === "workspaces" ? (
      <EmptyState
        title={gt`No workspaces yet`}
        detail={gt`Projects you open in T3 Code show up here.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : scopedProjectGroup !== null ? (
      <EmptyState
        title={gt`No threads in ${{ name: scopedProjectGroup.title }}`}
        detail={gt`Choose another project or create a new task.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : selectedEnvironmentLabel ? (
      <EmptyState
        title={gt`No threads in ${{ name: selectedEnvironmentLabel }}`}
        detail={gt`Choose another environment or create a new task.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : (
      <EmptyState
        title={gt`No threads yet`}
        detail={gt`Create a task to start a new coding session.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    );

  if (Platform.OS === "android" && threadListItems.length === 0) {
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
              <SwipeableScrollGateProvider enabled={swipeEnabled} activation={swipeRowActivation}>
                <GestureDetector gesture={homeScrollGesture}>
                  <AnimatedLegendList
                    itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                    ref={listRef}
                    onLayout={shelfAnchor.sync}
                    onLoad={() => {
                      settleLaunchSplashHomeRows();
                      shelfAnchor.sync();
                      activateVisibleRows(homeListItems);
                    }}
                    onTouchStart={(event) => trackListTouches(event, true)}
                    onTouchEnd={(event) => trackListTouches(event, false)}
                    onTouchCancel={(event) => trackListTouches(event, false)}
                    renderScrollComponent={Platform.OS === "ios" ? renderHomeScrollView : undefined}
                    data={homeListItems}
                    renderItem={renderItem}
                    keyExtractor={keyExtractor}
                    getItemType={(item) =>
                      item.type === "list-thread" ? `list-thread:${item.item.variant}` : item.type
                    }
                    itemsAreEqual={homeItemsAreEqual}
                    estimatedItemSize={ESTIMATED_THREAD_LIST_ROW_HEIGHT}
                    drawDistance={THREAD_LIST_DRAW_DISTANCE}
                    maintainVisibleContentPosition={maintainVisibleContentPosition}
                    recycleItems
                    extraData={extraData}
                    ListHeaderComponent={listHeader}
                    // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
                    ListHeaderComponentStyle={{ zIndex: 1 }}
                    ListFooterComponent={
                      homeView === "conversations" &&
                      settledShelfExpanded &&
                      threadListLayout.hiddenSettledCount > 0 ? (
                        <ThreadListShowMoreRow
                          pane={sidebarSurface ? "sidebar" : "screen"}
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
                              showMoreSettled,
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
                    {...scrollGateHandlers}
                    scrollEventThrottle={16}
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
