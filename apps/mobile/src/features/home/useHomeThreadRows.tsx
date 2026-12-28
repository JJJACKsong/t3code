import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef, LegendListState } from "@legendapp/list/react-native";
import type { RoomCardSeat } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadGroupHeadingPermissions } from "@t3tools/client-runtime/state/thread-list";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { useEffect, useRef, type ReactNode } from "react";
import type { GestureResponderEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import type { useActiveNewTask } from "../../state/active-new-task";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { ThreadJumpHintBadge } from "../keyboard/ThreadJumpHintBadge";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { useThreadListSelection } from "../threads/ThreadListSelectionBar";
import {
  renderThreadListProjectFolderRow,
  ThreadListGroupHeader,
  ThreadListHybridActivityHeader,
  ThreadListHybridFolderRow,
  ThreadListHybridInProgressHeader,
  ThreadListPendingRow,
  ThreadListRow,
  ThreadListSettledShelfHeader,
  ThreadListSnoozedShelfHeader,
  ThreadListWorkingShelfHeader,
  type ThreadRowFace,
} from "../threads/thread-list-items";
import {
  insertThreadListShelfSpacer,
  ThreadListShelfSpacer,
  useThreadListShelfAnchor,
  type ThreadListShelfSpacerItem,
} from "../threads/thread-list-shelf-anchor";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { useThreadRowLayout, useThreadSwipes } from "../threads/thread-row-layout";
import { isThreadListRowItem } from "../threads/threadList";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import { useThreadListSnoozePresets } from "../threads/useThreadList";
import {
  homeListRowsAreEqual,
  isHomeGroupItem,
  type HomeGroupItem,
  type HomeListRowItem,
} from "./homeGroupFirstList";
import { createSwipeRowActivation } from "./swipe-row-activation";
import { useSwipeableScrollGate } from "./thread-swipe-actions";
import type { HomeListSource } from "./useHomeListSource";
import type { HomeThreadData } from "./useHomeThreadData";

export type HomeListItem = HomeListRowItem | ThreadListShelfSpacerItem;

const keyExtractor = (item: HomeListItem) => item.key;

const homeItemsAreEqual = (previous: HomeListItem, item: HomeListItem): boolean => {
  if (previous.type === "list-shelf-spacer" || item.type === "list-shelf-spacer") {
    return previous.type === item.type;
  }
  return homeListRowsAreEqual(previous, item);
};

/** The rows of a home thread list with their swipes, menus, selection and scroll handling. */
export function useHomeThreadRows(input: {
  readonly list: HomeListSource;
  readonly data: HomeThreadData;
  readonly items: ReadonlyArray<HomeListRowItem>;
  readonly pane: "screen" | "sidebar";
  readonly activeNewTask: ReturnType<typeof useActiveNewTask>;
  /** Takes hardware keyboard shortcuts. */
  readonly takesShortcuts: boolean;
  /** Threads in rooms, for a list without room rows of its own. */
  readonly roomThreadKeys?: ReadonlySet<string>;
  readonly fullSwipeWidth?: number | undefined;
  readonly face?: ThreadRowFace;
  /** Takes over moving a pinned thread, for a list that does not show them all together. */
  readonly onMoveThread?: (thread: EnvironmentThreadShell, step: "up" | "down") => void;
  readonly estimatedItemSize: number;
  readonly nativeTopInset: number;
  readonly paddingBottom: number;
  readonly listMounted: boolean;
  readonly onScroll: (
    event: NativeSyntheticEvent<NativeScrollEvent>,
    state: LegendListState | undefined,
  ) => void;
  readonly renderRoomRow: (
    item: HomeGroupItem,
    openSeat: (seat: RoomCardSeat) => void,
  ) => ReactNode;
}) {
  const { list, data, items, pane, face, activeNewTask, fullSwipeWidth, renderRoomRow } = input;
  const {
    contentOnlyThreadKeys,
    environmentLabelsById,
    folderScopeByKey,
    isGroupFirst,
    listEnvironments,
    listedThreadGroups,
    now,
    preferredFolderProjectKey,
    projectByKey,
    projectDisplayNameByKey,
    projectFoldersEnabled,
    projectIconFallbacksByKey,
    queuedThreadKeys,
    resolveNewThreadProject,
    selectedThreadKey,
    showEnvironmentLabel,
    threadSearch,
    threadSearchMatchByKey,
  } = data;
  const {
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    snoozePresetsByEnvironmentId,
    pinningEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    titleRegenerationEnvironmentIds,
  } = listEnvironments;
  const { actions, newThreadInProject } = list;
  const rowLayout = useThreadRowLayout();
  const threadSwipes = useThreadSwipes();
  const alignShelves = isGroupFirst && !projectFoldersEnabled;
  const rowPermissionsByEnvironmentId = useAtomValue(threadRowPermissionsAtom);
  const {
    locale: snoozeMenuLocale,
    minute: snoozePresetMinute,
    presetsByEnvironment: resolvedSnoozePresets,
  } = useThreadListSnoozePresets(snoozePresetsByEnvironmentId, now);
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const homeScrollGesture = useNativeGesture();
  const listRef = useRef<LegendListRef>(null);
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
  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    input.onScroll(event, listRef.current?.getState());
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
    list.selectThread(thread);
  };
  const openRoomSeat = (seat: RoomCardSeat) => {
    if (seat.thread !== null) selectThread(seat.thread);
    else
      list.openThread({
        environmentId: String(seat.environmentId),
        threadId: String(seat.threadId),
      });
  };
  const visibleThreads = (() => {
    const seen = new Set<string>();
    const result: EnvironmentThreadShell[] = [];
    for (const item of items) {
      if (item.type !== "list-thread") continue;
      const key = scopedThreadKey(item.item.thread.environmentId, item.item.thread.id);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item.item.thread);
    }
    return result;
  })();
  const hasVisibleThreads = visibleThreads.length > 0;
  const { onHasSelectableThreadsChange } = list;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors whether any visible row can be selected up to the filter menu
  useEffect(() => {
    onHasSelectableThreadsChange(hasVisibleThreads);
  }, [hasVisibleThreads, onHasSelectableThreadsChange]);
  const {
    selectionMode,
    selectedThreadKeys,
    startSelection,
    toggleSelection,
    cancelSelection,
    selectionBar,
  } = useThreadListSelection({
    selection: list.selection,
    onSelectionChange: list.onSelectionChange,
    visibleThreads,
    active: list.visible,
    now,
    listEnvironments,
    rowPermissionsByEnvironmentId,
    resolvedSnoozePresets,
    queuedThreadKeys,
    actions,
    onBeforeEnterSelection: () => openSwipeableRef.current?.close(),
  });
  const homeListItems = insertThreadListShelfSpacer(items);
  const shelfAnchor = useThreadListShelfAnchor({
    listRef,
    listMounted: input.listMounted,
    estimatedItemSize: input.estimatedItemSize,
    nativeTopInset: input.nativeTopInset,
    paddingBottom: input.paddingBottom,
    hasShelves: homeListItems !== items,
  });
  const jumpHintByKey = useThreadJumpShortcuts(
    items.filter(isThreadListRowItem),
    input.takesShortcuts,
    selectThread,
    list.openPendingTask,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the list's visible range after commit to enable swipe gestures on those rows
  useEffect(() => {
    if (swipeEnabled) activateVisibleRows(homeListItems);
  }, [activateVisibleRows, homeListItems, swipeEnabled]);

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
    if (isHomeGroupItem(item)) return renderRoomRow(item, openRoomSeat);
    if (item.type === "hybrid-folder") {
      return face ? (
        <face.Folder
          folder={item.folder}
          disabled={item.disabled}
          cardGroupPosition={item.cardGroupPosition}
          onToggle={data.toggleHybridFolder}
          onNewThreadInProject={newThreadInProject}
        />
      ) : (
        <ThreadListHybridFolderRow
          folder={item.folder}
          disabled={item.disabled}
          pane={pane}
          showTrailingDivider={item.showTrailingDivider}
          cardGroupPosition={item.cardGroupPosition}
          onToggle={data.toggleHybridFolder}
          onNewThreadInProject={newThreadInProject}
        />
      );
    }
    if (item.type === "hybrid-in-progress-header") {
      return <ThreadListHybridInProgressHeader pane={pane} />;
    }
    if (item.type === "hybrid-activity-header") {
      return <ThreadListHybridActivityHeader pane={pane} />;
    }
    if (item.type === "list-pending") {
      const pendingScopeKey = scopedProjectKey(
        item.pendingTask.environmentId,
        item.pendingTask.projectId,
      );
      return (
        <ThreadListPendingRow
          pane={pane}
          face={face}
          place={item.place}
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
          onSelectPendingTask={list.openPendingTask}
          onDeletePendingTask={list.deletePendingTask}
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
          actions={actions}
          onToggle={data.toggleThreadGroup}
          pane={pane}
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
        onNewThreadInProject: newThreadInProject,
        onToggle: data.toggleProjectFolder,
        onToggleShowAll: data.toggleProjectFolderShowAll,
        pane: pane,
      });
    }
    if (item.type === "list-working-shelf") {
      return (
        <ThreadListWorkingShelfHeader
          count={item.count}
          alignToCards={alignShelves}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={data.toggleWorkingShelf}
          pane={pane}
        />
      );
    }
    if (item.type === "list-snoozed-shelf") {
      return (
        <ThreadListSnoozedShelfHeader
          count={item.count}
          alignToCards={alignShelves}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={data.toggleSnoozedShelf}
          face={face}
          pane={pane}
        />
      );
    }
    if (item.type === "list-settled-shelf") {
      return (
        <ThreadListSettledShelfHeader
          count={item.count}
          alignToCards={alignShelves}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={data.toggleSettledShelf}
          face={face}
          pane={pane}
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
        face={face}
        place={item.place}
        threadSwipes={threadSwipes}
        rowLayout={rowLayout}
        pane={pane}
        selected={threadKey === selectedThreadKey}
        selectionMode={selectionMode}
        multiSelected={selectedThreadKeys.has(threadKey)}
        onStartMultiSelect={startSelection}
        onToggleMultiSelect={toggleSelection}
        fullSwipeWidth={fullSwipeWidth}
        onNewThreadOnBranch={list.newThreadOnBranch}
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
          input.roomThreadKeys?.has(`${item.item.thread.environmentId}:${item.item.thread.id}`) ===
            true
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
        onDeleteThread={actions.confirmDeleteThread}
        onArchiveThread={actions.archiveThread}
        onRenameThread={actions.renameThread}
        onRegenerateThreadTitle={actions.regenerateThreadTitle}
        titleRegenerationSupported={titleRegenerationEnvironmentIds.has(thread.environmentId)}
        canOperateThread={rowPermissions.canOperateThread}
        triageOnly={rowPermissions.triageOnly}
        canShareWithGuest={rowPermissions.canShareWithGuest}
        canMoveThreads={rowPermissions.canMoveThreads}
        settlementSupported={settlementEnvironmentIds.has(thread.environmentId)}
        onSettleThread={actions.settleThread}
        snoozeSupported={snoozeEnvironmentIds.has(thread.environmentId)}
        snoozePresets={snoozePresetsByEnvironmentId.get(thread.environmentId)}
        pinningSupported={pinningEnvironmentIds.has(thread.environmentId)}
        autoSettleOptOutSupported={autoSettleOptOutEnvironmentIds.has(thread.environmentId)}
        reorderSupported={item.reorderSupported}
        canMoveUp={item.canMoveUp}
        canMoveDown={item.canMoveDown}
        onSnoozeThread={actions.snoozeThread}
        onUnsnoozeThread={actions.unsnoozeThread}
        onUnsettleThread={actions.unsettleThread}
        onPinThread={actions.pinThread}
        onUnpinThread={actions.unpinThread}
        onSetThreadAutoSettle={actions.setThreadAutoSettle}
        onMoveThread={input.onMoveThread ?? actions.moveThread}
        onSwipeableClose={handleSwipeableClose}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        simultaneousSwipeGesture={homeScrollGesture}
        activationKey={item.key}
      />
    );
  };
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
    searchQuery: list.searchQuery,
    selectedThreadKey,
    selectionMode,
    selectedThreadKeys,
    preferredFolderProjectKey,
    folderScopeByKey,
    threadSearchMatchByKey,
    rowLayout,
    threadSwipes,
    face,
  };
  return {
    cancelSelection,
    hasSelectableThreads: hasVisibleThreads,
    homeListItems,
    homeScrollGesture,
    isRowOpen: () => openSwipeableRef.current !== null,
    closeOpenRow: () => openSwipeableRef.current?.close(),
    listProps: {
      ref: listRef,
      data: homeListItems,
      renderItem,
      keyExtractor,
      getItemType: (item: HomeListItem) =>
        item.type === "list-thread" ? `list-thread:${item.item.variant}` : item.type,
      itemsAreEqual: homeItemsAreEqual,
      estimatedItemSize: input.estimatedItemSize,
      recycleItems: true,
      extraData,
      onLayout: shelfAnchor.sync,
      onTouchStart: (event: GestureResponderEvent) => trackListTouches(event, true),
      onTouchEnd: (event: GestureResponderEvent) => trackListTouches(event, false),
      onTouchCancel: (event: GestureResponderEvent) => trackListTouches(event, false),
      ...scrollGateHandlers,
      scrollEventThrottle: 16,
    },
    listRef,
    onRowsLoaded: () => {
      shelfAnchor.sync();
      activateVisibleRows(homeListItems);
    },
    selectionBar,
    selectionMode,
    startSelection,
    swipeEnabled,
    swipeRowActivation,
  };
}
