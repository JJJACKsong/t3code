import { useNavigation } from "@react-navigation/native";
import {
  homeJustCleared,
  type HomeFinishedEntry,
  type HomeRunningEntry,
  type HomeStanding,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import type { RoomCard } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, View, type TextInputInstance } from "react-native";

import { useHardwareBack } from "../../../lib/backHandler";
import { scopedProjectKey } from "../../../lib/scopedEntities";
import type { QueuedThreadMessage } from "../../../state/thread-outbox";
import { useDefaultTaskboardEnvironmentId } from "../../../state/taskboard";
import { useThreadListOnScreen } from "../../../state/threads";
import { getComposerDraftSnapshot } from "../../../state/use-composer-drafts";
import { reviewPrompt } from "../../app-store/reviewPrompt";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../../layout/adaptive-workspace-context";
import { WorkspaceTabsContext } from "../../layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { openSettings } from "../../settings/settings-navigation";
import { TaskboardScreen } from "../../taskboard/TaskboardScreen";
import { useThreadListShelfPreferences } from "../../threads/use-thread-list-shelf-preferences";
import { useHomeRouteVisible } from "../home-route-visibility";
import { RecentSearchList } from "../RecentSearchList";
import { ThreadUndoNotice } from "../ThreadUndoNotice";
import { useHomeListSource } from "../useHomeListSource";
import { useRememberThreadSearch } from "../useThreadSearchHistory";
import type { ReplyTarget } from "./AskCard";
import { ChatsPage } from "./ChatsPage";
import { EnvironmentPager } from "./EnvironmentPager";
import { EnvironmentStrip } from "./EnvironmentStrip";
import { FullTextSheet, type FullText } from "./FullTextSheet";
import { FilterSheet, MoreSheet } from "./MoreSheet";
import { NowPage } from "./NowPage";
import { MoreButton, PhoneHeader } from "./PhoneHeader";
import { PHONE_TABS, PhoneTabBar, usePhoneTabBarClearance, type PhoneTab } from "./PhoneTabBar";
import { usePhoneColors } from "./phoneTheme";
import { continueQuickTask, openQuickTask, type QuickTask } from "./quickTask";
import { QuickTaskSheet } from "./QuickTaskSheet";
import { ReplySheet } from "./ReplySheet";
import { useHomeOverview } from "./useHomeOverview";
import { useHomeRequests } from "./useHomeRequests";
import { useHomeResults } from "./useHomeResults";

/** A reply sheet is the request it answers, so a late outcome cannot close the next one. */
type Sheet = "more" | "filter" | "task" | "text" | ReplyTarget;

interface Page {
  /** Folders open from the More sheet and belong to no tab. */
  readonly name: PhoneTab | "folders";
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
  const workspace = use(WorkspaceTabsContext);
  const clearance = usePhoneTabBarClearance();
  const { showRoomSeats, toggleShowRoomSeats } = useThreadListShelfPreferences();
  const rememberQuery = useRememberThreadSearch();

  const [page, setPage] = useState<Page>(() => ({
    name: query === "" ? "now" : "chats",
    arrival: null,
  }));
  const [searchOpen, setSearchOpen] = useState(query !== "");
  const [sheet, setSheetState] = useState<Sheet | null>(null);
  // Sends finish long after the render that started them, so they ask what is open by then.
  const openSheet = useRef<Sheet | null>(null);
  const setSheet = (next: Sheet | null) => {
    openSheet.current = next;
    setSheetState(next);
  };
  const [reply, setReply] = useState<ReplyTarget | null>(null);
  const [fullText, setFullText] = useState<FullText | null>(null);
  const [task, setTask] = useState<QuickTask | null>(null);
  const [launchedKey, setLaunchedKey] = useState<string | null>(null);
  const [noticeClearance, setNoticeClearance] = useState(0);
  const searchInput = useRef<TextInputInstance>(null);
  const rowOpenRef = useRef<(() => boolean) | null>(null);
  const listsThreads = page.name === "chats" || page.name === "folders";
  const searching = searchOpen && listsThreads;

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
    roomSeats: { shown: showRoomSeats, toggle: toggleShowRoomSeats },
  });
  const environmentId = source.selectedEnvironmentId;
  const { overview: live, environments, nowMs } = useHomeOverview(visible, environmentId);
  const requests = useHomeRequests(live, {
    shown: page.name === "now",
    settleThread: source.actions.settleThread,
  });
  const { overview } = requests;
  const { results, markSeen } = useHomeResults(overview.finished);
  const taskboardEnvironmentId = useDefaultTaskboardEnvironmentId(environmentId);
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
  const machineName = (id: EnvironmentId) => machineLabels.get(id) ?? gt`Unknown machine`;
  const projectTitles = useMemo(
    () =>
      new Map(
        source.projects.map((project) => [
          scopedProjectKey(project.environmentId, project.id),
          project.title,
        ]),
      ),
    [source.projects],
  );
  const environmentIds = source.environments.map((environment) => environment.environmentId);
  const runningKeys = new Set(live.running.map((entry) => entry.key));
  const unsent = source.pendingTasks.flatMap((pending) =>
    pending.kind === "pending" &&
    (environmentId === null || pending.environmentId === environmentId) &&
    !runningKeys.has(`${pending.environmentId}:${pending.message.threadId}`)
      ? [pending]
      : [],
  );

  const closeSheet = () => setSheet(null);
  const closeSearch = () => {
    rememberQuery(query);
    setQuery("");
    setSearchOpen(false);
    Keyboard.dismiss();
  };
  const showPage = (name: Page["name"]) => {
    if (name === page.name) return;
    if (searchOpen) closeSearch();
    rowOpenRef.current = null;
    const position = (candidate: Page["name"]) =>
      candidate === "folders" ? PHONE_TABS.length : PHONE_TABS.indexOf(candidate);
    setPage({ name, arrival: position(name) > position(page.name) ? 1 : -1 });
  };
  const openSearch = () => {
    if (!listsThreads) showPage("chats");
    setSearchOpen(true);
    searchInput.current?.focus();
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);
  useHardwareBack(page.name !== "now" || searching, () => {
    if (searching && Keyboard.isVisible()) Keyboard.dismiss();
    else if (searching) closeSearch();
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
    setTask(openQuickTask(task, source.projects));
    setSheet("task");
  };
  const taskSent = (sent: QuickTask, message: QueuedThreadMessage) => {
    setLaunchedKey(`${message.environmentId}:${message.threadId}`);
    // Closed while the task was still on its way: the user went on to something else.
    if (openSheet.current !== "task") return;
    if (sent.draftId !== null && getComposerDraftSnapshot(sent.draftId).project) {
      setTask(continueQuickTask(sent));
      return;
    }
    closeSheet();
    if (environmentId !== null && environmentId !== message.environmentId) changeEnvironment(null);
    showPage("now");
  };
  const list = { ...source, startNewTask: newTask };

  const openRoom = (room: Pick<RoomCard, "environmentId" | "roomId" | "title">) => {
    rememberQuery(query);
    selectDetail({
      name: "RoomChat",
      params: {
        environmentId: String(room.environmentId),
        roomId: String(room.roomId),
        title: room.title,
      },
    });
  };
  // A card names its room, a row names its thread; each opens what it names.
  const open = (entry: HomeWaitingEntry | HomeRunningEntry | HomeFinishedEntry) => {
    if ("finishedMs" in entry) void markSeen(entry, { quiet: true });
    if ("request" in entry && entry.room !== null) return openRoom(entry.room);
    source.openThread({
      environmentId: String(entry.environmentId),
      threadId: String(entry.threadId),
    });
  };
  const openEnvironments = () =>
    source.catalogState.hasConnections
      ? openSettings(navigation, "SettingsEnvironments")
      : source.addConnection();

  const controls = useMemo(
    () => (workspace ? { ...workspace, bottomClearance: clearance } : null),
    [workspace, clearance],
  );
  return (
    <WorkspaceTabsContext value={controls}>
      <View style={{ flex: 1, backgroundColor: colors.surface }}>
        <View
          style={{ flex: 1 }}
          importantForAccessibility={sheet === null ? "auto" : "no-hide-descendants"}
        >
          {page.name === "tasks" ? (
            <TaskboardScreen
              route={{
                params: taskboardEnvironmentId
                  ? { environmentId: String(taskboardEnvironmentId) }
                  : undefined,
              }}
              headerTrailing={<MoreButton onPress={() => setSheet("more")} />}
              bottomClearance={clearance}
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
                onBack={page.name === "folders" ? () => showPage("now") : undefined}
                search={
                  listsThreads
                    ? {
                        open: searching,
                        query,
                        inputRef: searchInput,
                        onOpen: openSearch,
                        onClose: closeSearch,
                        onChange: setQuery,
                        onSubmit: () => rememberQuery(query),
                      }
                    : undefined
                }
                onOpenFilter={
                  listsThreads && filter.customized ? () => setSheet("filter") : undefined
                }
                onOpenMore={() => setSheet("more")}
                onOpenEnvironments={openEnvironments}
              />
              <EnvironmentStrip
                environments={source.environments.map(({ environmentId, label }) => ({
                  environmentId,
                  label,
                  offline: linkById.get(environmentId) === "offline",
                }))}
                selectedEnvironmentId={environmentId}
                attentionEnvironmentIds={overview.attentionEnvironmentIds}
                onSelect={changeEnvironment}
              />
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
                      overview={overview}
                      requests={requests}
                      results={results}
                      unsent={unsent}
                      environmentId={environmentId}
                      machineName={machineName}
                      machineLink={(id) => linkById.get(id) ?? "offline"}
                      machineCount={source.environments.length}
                      projectName={(thread) =>
                        projectTitles.get(
                          scopedProjectKey(thread.environmentId, thread.projectId),
                        ) ?? null
                      }
                      nowMs={nowMs}
                      arrival={page.arrival}
                      celebration={shown.celebration}
                      launchedKey={launchedKey}
                      paddingBottom={Math.max(clearance, noticeClearance)}
                      onOpen={open}
                      onOpenUnsent={source.openPendingTask}
                      onOpenEnvironments={openEnvironments}
                      onOpenThread={(thread) =>
                        source.openThread({
                          environmentId: String(thread.environmentId),
                          threadId: String(thread.threadId),
                        })
                      }
                      onSeen={(entry) => void markSeen(entry)}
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
                      onOpenRoom={openRoom}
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
          {source.selection.active ? null : (
            <PhoneTabBar
              selected={page.name === "folders" ? null : page.name}
              onSelect={showPage}
              onNewTask={newTask}
            />
          )}
        </View>
        <MoreSheet
          open={sheet === "more"}
          onClose={closeSheet}
          onOpenFolders={() => showPage("folders")}
          onOpenFilter={() => {
            if (!listsThreads) showPage("chats");
            setSheet("filter");
          }}
        />
        <FilterSheet
          open={sheet === "filter"}
          items={filter.items.filter((item) => item.id !== "environment")}
          onClose={closeSheet}
        />
        <QuickTaskSheet
          open={sheet === "task"}
          task={task}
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
          requests={requests}
          onClose={closeSheet}
          onSent={(target) => {
            if (openSheet.current === target) closeSheet();
          }}
        />
        <FullTextSheet open={sheet === "text"} content={fullText} onClose={closeSheet} />
      </View>
    </WorkspaceTabsContext>
  );
}
