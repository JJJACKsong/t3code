import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { homeJustCleared, type HomeStanding } from "@t3tools/client-runtime/home-overview";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Keyboard, View, type TextInputInstance } from "react-native";

import { useHardwareBack } from "../../../lib/backHandler";
import type { QueuedThreadMessage } from "../../../state/thread-outbox";
import { useThreadListOnScreen } from "../../../state/threads";
import { getComposerDraftSnapshot } from "../../../state/use-composer-drafts";
import type { PendingQueuedTask } from "../../../state/use-pending-new-tasks";
import { roomWorkspaceKey, threadWorkspaceKey, workspacesAtom } from "../../../state/workspaces";
import { reviewPrompt } from "../../app-store/reviewPrompt";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../../layout/adaptive-workspace-context";
import { WorkspaceTabsContext } from "../../layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import type { WorkspaceDetail } from "../../layout/workspace/workspace-detail-selection";
import { openSettings } from "../../settings/settings-navigation";
import {
  useActiveTaskboardCount,
  useDefaultTaskboardEnvironmentId,
} from "../../../state/taskboard";
import { useBoardVisit } from "../../taskboard/boardVisit";
import { PhoneTaskboard } from "../../taskboard/phone/PhoneTaskboard";
import { useThreadListShelfPreferences } from "../../threads/use-thread-list-shelf-preferences";
import { useHomeRouteVisible } from "../home-route-visibility";
import { RecentSearchList } from "../RecentSearchList";
import { ThreadUndoNotice } from "../ThreadUndoNotice";
import { useHomeListSource } from "../useHomeListSource";
import { useRememberThreadSearch } from "../useThreadSearchHistory";
import type { ReplyTarget } from "./AskCard";
import { ChatsPage, type PageScroller } from "./ChatsPage";
import { EnvironmentPager } from "./EnvironmentPager";
import { EnvironmentStrip } from "./EnvironmentStrip";
import { FilterChips, type FilterChip } from "./FilterChips";
import { FullTextSheet, type FullText } from "../../../components/phone/FullTextSheet";
import { FilterSheet, MoreSheet } from "./MoreSheet";
import { NowPage } from "./NowPage";
import { PhoneHeader } from "./PhoneHeader";
import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import {
  getHandledPhoneHomeCommandSeq,
  markPhoneHomeCommandHandled,
  peekPendingPhoneHomeTab,
  phoneHomeCommandAtom,
  phoneHomePageAtom,
  registerPhoneHomeNewTask,
  type PhoneHomePage,
  type PhoneHomeTab,
} from "./phoneHomeNavigation";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { continueQuickTask, openQuickTask, openQuickTaskIn, type QuickTask } from "./quickTask";
import { QuickTaskSheet } from "./QuickTaskSheet";
import { ReplySheet } from "./ReplySheet";
import { useHomeOverview } from "./useHomeOverview";
import { homeEntryDetail, roomDetail, type HomeEntry } from "./homeEntryDetail";
import { showHomeReply } from "./homeRequests";
import { useHomeRequests } from "./useHomeRequests";
import { useHomeResults } from "./useHomeResults";
import { useWorkspaceNames } from "../../../state/use-workspace-names";

/** A reply sheet is the request it answers, so a late outcome cannot close the next one. */
type Sheet = "more" | "filter" | "task" | "text" | ReplyTarget;

const PAGE_ORDER: ReadonlyArray<PhoneHomePage> = ["now", "chats", "tasks", "folders"];

interface Page {
  /** Tasks and folders open from Home and belong to neither Reminders nor Chats. */
  readonly name: PhoneHomePage;
  readonly arrival: 1 | -1 | null;
}

function useGreeting(nowMs: number) {
  const gt = useGT();
  const hour = new Date(nowMs).getHours();
  if (hour >= 5 && hour < 12) return gt`Good morning`;
  return hour >= 12 && hour < 18 ? gt`Good afternoon` : gt`Good evening`;
}

/** Home on an Android phone: what needs the user, their conversations and the taskboard. */
export function PhoneHome() {
  const gt = useGT();
  const colors = usePhoneColors();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const visible = useHomeRouteVisible();
  const { setPrimarySidebarSearchQuery: setQuery } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery: query } = useWorkspacePaneState();
  const registry = use(RegistryContext);
  const workspace = use(WorkspaceTabsContext);
  const clearance = workspace?.bottomClearance ?? 16;
  const { showRoomSeats, toggleShowRoomSeats } = useThreadListShelfPreferences();
  const rememberQuery = useRememberThreadSearch();

  const [initialTabCommand] = useState(() => peekPendingPhoneHomeTab(registry));
  const initialCommandSeqRef = useRef(initialTabCommand?.seq ?? 0);
  const [page, setPage] = useState<Page>(() => ({
    name: initialTabCommand?.tab ?? (query === "" ? "now" : "chats"),
    arrival: null,
  }));
  const [searchOpen, setSearchOpen] = useState(query !== "");
  const searchOriginRef = useRef<Page["name"] | null>(null);
  const tasksOriginRef = useRef<PhoneHomeTab>("now");
  const foldersOriginRef = useRef<PhoneHomeTab | "tasks">("now");
  const [sheet, setSheetState] = useState<Sheet | null>(null);
  // Sends finish long after the render that started them, so they ask what is open by then.
  const openSheet = useRef<Sheet | null>(null);
  const openTaskFlowKey = useRef<string | null>(null);
  const setSheet = (next: Sheet | null) => {
    openSheet.current = next;
    if (next !== "task") openTaskFlowKey.current = null;
    showHomeReply(typeof next === "object" ? (next?.request ?? null) : null);
    setSheetState(next);
  };
  const [reply, setReply] = useState<ReplyTarget | null>(null);
  const [fullText, setFullText] = useState<FullText | null>(null);
  const [task, setTaskState] = useState<QuickTask | null>(null);
  const setTask = (next: QuickTask | null) => {
    openTaskFlowKey.current = next?.flowKey ?? null;
    setTaskState(next);
  };
  const board = useBoardVisit();
  const [launchedKey, setLaunchedKey] = useState<string | null>(null);
  const [noticeClearance, setNoticeClearance] = useState(0);
  const searchInput = useRef<TextInputInstance>(null);
  const [shownInFull, setShownInFull] = useState<ReadonlySet<string>>(() => new Set());
  const scroller = useRef<PageScroller>(null);
  const rowOpenRef = useRef<(() => boolean) | null>(null);
  const listsThreads = page.name === "chats" || page.name === "folders";
  const searching = searchOpen && listsThreads;
  const nonEmptySearch = searching && query.trim() !== "";

  useThreadListOnScreen(visible && listsThreads && query.trim() === "");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the store for its rating sheet when a finished thread closes, and drops the ask if Home is covered first
  useEffect(() => (visible ? reviewPrompt.threadListShown() : undefined), [visible]);

  const { list: source, filter } = useHomeListSource({
    visible,
    searchQuery: listsThreads ? query : "",
    onSearchQueryChange: setQuery,
    onBeforeOpenThread: () => rememberQuery(query),
    filtersOrigin: true,
    viewKey: page.name,
    freezeDraftsFor: listsThreads && sheet === "task" ? task?.flowKey : undefined,
    roomSeats: { shown: showRoomSeats, toggle: toggleShowRoomSeats },
  });
  const environmentId = source.selectedEnvironmentId;
  const taskboardEnvironmentId = useDefaultTaskboardEnvironmentId(environmentId);
  const activeTaskboardCount = useActiveTaskboardCount(taskboardEnvironmentId);
  const { overview, rooms, environments, nowMs } = useHomeOverview(
    visible,
    environmentId,
    page.name === "now",
  );
  const requests = useHomeRequests(overview, {
    visible,
    shown: page.name === "now",
  });
  const { leaving, markSeen } = useHomeResults();
  const greeting = useGreeting(nowMs);

  const [shown, setShown] = useState<{
    readonly environmentId: EnvironmentId | null;
    readonly standing: HomeStanding;
    readonly celebration: number;
  }>({ environmentId, standing: overview.standing, celebration: 0 });
  if (shown.environmentId !== environmentId || shown.standing !== overview.standing) {
    const next = { environmentId, standing: overview.standing };
    setShown({
      ...next,
      celebration: shown.celebration + (homeJustCleared(shown, next) ? 1 : 0),
    });
  }

  const linkById = useMemo(
    () => new Map(environments.map((environment) => [environment.environmentId, environment.link])),
    [environments],
  );
  const machineLabels = new Map(
    source.environments.map((environment) => [environment.environmentId, environment.label]),
  );
  const machines = source.environments.map(({ environmentId, label }) => ({
    environmentId,
    label,
    offline: linkById.get(environmentId) === "offline",
  }));
  const machineName = (id: EnvironmentId) => machineLabels.get(id) ?? gt`Unknown machine`;
  const workspaces = useAtomValue(workspacesAtom);
  const names = useWorkspaceNames(environmentId, source.environments);
  const roomByKey = new Map(rooms.map((room) => [room.key, room]));
  const workspaceOf = (entry: HomeEntry | PendingQueuedTask) => {
    if ("projectId" in entry) return threadWorkspaceKey(workspaces, entry);
    const room = entry.room && roomByKey.get(`${entry.room.environmentId}:${entry.room.roomId}`);
    if (room) return roomWorkspaceKey(workspaces, room);
    return entry.thread ? threadWorkspaceKey(workspaces, entry.thread) : SCRATCH_PROJECT_SCOPE_KEY;
  };
  const environmentIds = source.environments.map((environment) => environment.environmentId);
  const runningKeys = new Set(overview.running.map((entry) => entry.key));
  const unsent = source.pendingTasks.flatMap((pending) =>
    pending.kind === "pending" &&
    (environmentId === null || pending.environmentId === environmentId) &&
    !runningKeys.has(`${pending.environmentId}:${pending.message.threadId}`)
      ? [pending]
      : [],
  );

  const closeSheet = () => setSheet(null);
  const closeSearch = () => {
    const origin = searchOriginRef.current;
    searchOriginRef.current = null;
    rememberQuery(query);
    setQuery("");
    setSearchOpen(false);
    Keyboard.dismiss();
    if (origin === "now" && page.name !== "now") {
      board.onVisit({ query: "" });
      rowOpenRef.current = null;
      setPage({ name: "now", arrival: -1 });
    }
  };
  const showPage = (name: Page["name"], options?: { readonly fromSearch?: boolean }) => {
    if (name === page.name) return;
    if (!options?.fromSearch) {
      searchOriginRef.current = null;
      if (searchOpen) closeSearch();
    }
    board.onVisit({ query: "" });
    rowOpenRef.current = null;
    setPage({ name, arrival: PAGE_ORDER.indexOf(name) > PAGE_ORDER.indexOf(page.name) ? 1 : -1 });
  };
  const openTasks = () => {
    if (page.name === "now" || page.name === "chats") tasksOriginRef.current = page.name;
    showPage("tasks");
  };
  const openFolders = () => {
    if (page.name !== "folders") foldersOriginRef.current = page.name;
    showPage("folders");
  };
  const openSearch = () => {
    if (!searching) searchOriginRef.current = page.name;
    if (!listsThreads) showPage("chats", { fromSearch: true });
    setSearchOpen(true);
    searchInput.current?.focus();
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);
  useHardwareBack(sheet === null && listsThreads && !source.selection.active, () => {
    if (searching && Keyboard.isVisible()) Keyboard.dismiss();
    else if (searching) closeSearch();
    else if (page.name === "folders") showPage(foldersOriginRef.current);
    else showPage("now");
    return true;
  });
  const changeEnvironment = (next: EnvironmentId | null) => {
    if (next === environmentId) return;
    workspace?.recordScrollOffset("threads", 0);
    source.onEnvironmentChange(next, { deferPersist: true });
  };
  const newTask = () => {
    // Without a project there is nowhere to send to; the full composer helps to add one.
    if (source.projects.length === 0) return source.startNewTask();
    setTask(openQuickTask(source.projects, environmentId));
    setSheet("task");
  };
  const newTaskIn = (project: EnvironmentProject) => {
    setTask(openQuickTaskIn(project));
    setSheet("task");
  };
  const taskSent = (sent: QuickTask, message: QueuedThreadMessage) => {
    setLaunchedKey(`${message.environmentId}:${message.threadId}`);
    // Closed or reopened for another task while the send was in flight: ignore the stale callback.
    if (openSheet.current !== "task" || openTaskFlowKey.current !== sent.flowKey) return;
    if (sent.draftId !== null && getComposerDraftSnapshot(sent.draftId).project) {
      setTask(continueQuickTask(sent));
      return;
    }
    closeSheet();
    if (environmentId !== null && environmentId !== message.environmentId) changeEnvironment(null);
    showPage("now");
  };
  const list = { ...source, startNewTask: newTask };
  const { originFilter, selectedProjectKey } = source;
  const filters: FilterChip[] = [];
  if (selectedProjectKey !== null) {
    filters.push({
      key: "project",
      label: names.titleOf(selectedProjectKey),
      onRemove: () => source.onProjectChange(null),
    });
  }
  if (originFilter && originFilter.value !== originFilter.defaultValue) {
    filters.push({
      key: "origin",
      label: originFilter.value === "agent" ? gt`Started by agents` : gt`All threads`,
      onRemove: () => originFilter.change(originFilter.defaultValue),
    });
  }
  if (showRoomSeats && !nonEmptySearch) {
    filters.push({
      key: "room-seats",
      label: gt`Show room member threads`,
      onRemove: toggleShowRoomSeats,
    });
  }

  const openDetail = (detail: WorkspaceDetail) => {
    rememberQuery(query);
    selectDetail(detail);
  };
  const openAsking = ({ environmentId, threadId }: ScopedThreadRef) =>
    source.openThread({ environmentId: String(environmentId), threadId: String(threadId) });
  const open = (entry: HomeEntry) => {
    openDetail(homeEntryDetail(entry));
  };
  const openEnvironments = () =>
    source.catalogState.hasConnections
      ? openSettings(navigation, "SettingsEnvironments")
      : source.addConnection();

  const fabNewTask = () => {
    if (page.name !== "now" && page.name !== "chats") {
      source.startNewTask();
      return;
    }
    newTask();
  };
  const selectTabFromBar = (tab: PhoneHomeTab) => {
    if (openSheet.current !== null) closeSheet();
    if (tab === page.name) scroller.current?.toTop();
    else showPage(tab);
  };
  const command = useAtomValue(phoneHomeCommandAtom);
  const lastHandledCommandSeqRef = useRef(0);
  const handlersRef = useRef({
    selectTab: selectTabFromBar,
    dismissSheet: () => {
      if (openSheet.current !== null) closeSheet();
    },
    newTask: fabNewTask,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the registered FAB and command handlers pointed at the latest render closure
  useLayoutEffect(() => {
    handlersRef.current = {
      selectTab: selectTabFromBar,
      dismissSheet: () => {
        if (openSheet.current !== null) closeSheet();
      },
      newTask: fabNewTask,
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the active PhoneHome sub-page so the native bottom bar highlights it
  useLayoutEffect(() => {
    registry.set(phoneHomePageAtom, page.name);
  }, [page.name, registry]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consumes monotonic bottom-bar commands emitted through phoneHomeCommandAtom
  useEffect(() => {
    if (command === null) return;
    const handled = Math.max(
      lastHandledCommandSeqRef.current,
      getHandledPhoneHomeCommandSeq(registry),
    );
    if (command.seq <= handled) return;
    lastHandledCommandSeqRef.current = command.seq;
    markPhoneHomeCommandHandled(command.seq, registry);
    if (command.seq === initialCommandSeqRef.current && command.kind === "selectTab") return;
    if (command.kind === "dismissSheet") {
      handlersRef.current.dismissSheet();
      return;
    }
    handlersRef.current.selectTab(command.tab);
  }, [command, registry]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the QuickTaskSheet launcher for AndroidHomeFabLayout while on Reminders or Chats
  useEffect(() => registerPhoneHomeNewTask(() => handlersRef.current.newTask()), []);

  const taskboardButton =
    page.name === "now" || page.name === "chats" ? (
      <View style={{ position: "relative" }}>
        <PhoneIconButton
          variant="tonal"
          accessibilityLabel={
            activeTaskboardCount > 0
              ? gt`Taskboard (${{ count: activeTaskboardCount }})`
              : gt({ context: "mobile navigation entry button" })`Taskboard`
          }
          icon="square.grid.2x2"
          onPress={openTasks}
        />
        {activeTaskboardCount > 0 ? (
          <View
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
            style={{
              position: "absolute",
              top: -3,
              right: -3,
              minWidth: 18,
              height: 18,
              paddingHorizontal: 4,
              borderRadius: 9,
              backgroundColor: colors.primary,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PhoneText size={10} weight="bold" inControl color={colors.onPrimary}>
              {activeTaskboardCount > 99 ? "99+" : String(activeTaskboardCount)}
            </PhoneText>
          </View>
        ) : null}
      </View>
    ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View
        style={{ flex: 1 }}
        importantForAccessibility={sheet === null ? "auto" : "no-hide-descendants"}
      >
        {page.name === "tasks" ? (
          <PhoneTaskboard
            visible={visible}
            {...board}
            environments={machines}
            environmentId={environmentId}
            attentionEnvironmentIds={overview.attentionEnvironmentIds}
            onEnvironmentChange={changeEnvironment}
            paddingBottom={clearance}
            scrollerRef={scroller}
            onBack={() => showPage(tasksOriginRef.current)}
            onOpenMore={() => setSheet("more")}
            onOpenEnvironments={openEnvironments}
          />
        ) : (
          <>
            <PhoneHeader
              title={
                page.name === "now"
                  ? greeting
                  : page.name === "chats"
                    ? gt({ context: "bottom tab: rooms and threads" })`Chats`
                    : gt`Project folders`
              }
              onBack={
                page.name === "folders" ? () => showPage(foldersOriginRef.current) : undefined
              }
              search={{
                open: searching,
                label: gt`Search chats`,
                query,
                inputRef: searchInput,
                onOpen: openSearch,
                onClose: closeSearch,
                onChange: setQuery,
                onSubmit: () => rememberQuery(query),
                onOpenFilter: listsThreads ? () => setSheet("filter") : undefined,
              }}
              actions={taskboardButton}
              onOpenMore={() => setSheet("more")}
              onOpenEnvironments={openEnvironments}
            />
            <EnvironmentStrip
              environments={machines}
              selectedEnvironmentId={environmentId}
              attentionEnvironmentIds={overview.attentionEnvironmentIds}
              onSelect={changeEnvironment}
            />
            {listsThreads ? <FilterChips filters={filters} /> : null}
            <View style={{ flex: 1 }}>
              <EnvironmentPager
                environmentIds={environmentIds}
                selectedEnvironmentId={environmentId}
                enabled={!searching && !source.selection.active}
                isBlocked={() => rowOpenRef.current?.() ?? false}
                onChange={changeEnvironment}
              >
                {page.name === "now" ? (
                  <NowPage
                    visible={visible}
                    overview={overview}
                    requests={requests}
                    leaving={leaving}
                    unsent={unsent}
                    environmentId={environmentId}
                    machineName={machineName}
                    machineLink={(id) => linkById.get(id) ?? "offline"}
                    machineCount={source.environments.length}
                    names={names}
                    workspaceOf={workspaceOf}
                    scrollerRef={scroller}
                    nowMs={nowMs}
                    arrival={page.arrival}
                    celebration={shown.celebration}
                    launchedKey={launchedKey}
                    paddingBottom={Math.max(clearance, noticeClearance)}
                    onOpen={open}
                    onOpenUnsent={source.openPendingTask}
                    onOpenEnvironments={openEnvironments}
                    onOpenThread={openAsking}
                    onSeen={(entries, options) => void markSeen(entries, options)}
                    onReply={(target) => {
                      setReply(target);
                      setSheet(target);
                    }}
                    onShowText={(content) => {
                      setFullText(content);
                      setSheet("text");
                    }}
                  />
                ) : (
                  <ChatsPage
                    key={page.name}
                    list={list}
                    view={page.name === "folders" ? "workspaces" : "conversations"}
                    arrival={page.arrival}
                    paddingBottom={clearance}
                    names={names}
                    syncing={environments.some(
                      (environment) =>
                        environment.link === "syncing" &&
                        (environmentId === null || environment.environmentId === environmentId),
                    )}
                    shownInFull={shownInFull}
                    onShownInFullChange={setShownInFull}
                    onNewTaskIn={newTaskIn}
                    scrollerRef={scroller}
                    onOpenRoom={(room) => openDetail(roomDetail(room))}
                    rowOpenRef={rowOpenRef}
                  />
                )}
              </EnvironmentPager>
              <RecentSearchList
                active={searching && query.trim() === ""}
                onSelect={setQuery}
                contentContainerStyle={{ paddingTop: 8, paddingBottom: clearance }}
              />
            </View>
            {page.name === "now" ? (
              <ThreadUndoNotice
                visible={visible}
                onOpenThread={source.openThread}
                onClearanceChange={setNoticeClearance}
              />
            ) : null}
          </>
        )}
      </View>
      <MoreSheet
        open={sheet === "more"}
        immediateExit={sheet === "filter"}
        onClose={closeSheet}
        onOpenFolders={openFolders}
        onOpenFilter={() => {
          if (!listsThreads) showPage("chats");
          setSheet("filter");
        }}
      />
      <FilterSheet
        open={sheet === "filter"}
        items={filter.items.filter(
          (item) => item.id !== "environment" && !(nonEmptySearch && item.id === "room-seats"),
        )}
        onClose={closeSheet}
      />
      <QuickTaskSheet
        open={sheet === "task"}
        task={task}
        environmentId={environmentId}
        machineName={machineName}
        machineCount={source.environments.length}
        onClose={closeSheet}
        onTaskChange={setTask}
        onSent={taskSent}
        onMoreOptions={(draftId, project) => {
          closeSheet();
          source.openThread({
            draft: {
              environmentId: String(project.environmentId),
              projectId: String(project.id),
              draftId,
            },
          });
        }}
      />
      <ReplySheet
        open={reply !== null && sheet === reply}
        target={reply}
        onClosed={(target) => {
          if (openSheet.current === target) return;
          setReply((current) => (current === target ? null : current));
        }}
        requests={requests}
        onClose={closeSheet}
        isShown={(target) => openSheet.current === target}
        onOpenThread={openAsking}
      />
      <FullTextSheet open={sheet === "text"} content={fullText} onClose={closeSheet} />
    </View>
  );
}
