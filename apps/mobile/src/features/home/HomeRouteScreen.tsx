import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use, useEffect, useState } from "react";
import { Platform } from "react-native";

import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useActiveTaskboardCount, useDefaultTaskboardEnvironmentId } from "../../state/taskboard";
import { useThreadListOnScreen } from "../../state/threads";
import { reviewPrompt } from "../app-store/reviewPrompt";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { useThreadListShelfPreferences } from "../threads/use-thread-list-shelf-preferences";
import { runWhenHomeCovered, useHomeRouteVisible } from "./home-route-visibility";
import type { HomeView } from "./homeGroupFirstList";
import { HomeScreen } from "./HomeScreen";
import { useHomeListSource } from "./useHomeListSource";
import { useRememberThreadSearch } from "./useThreadSearchHistory";

export function HomeRouteScreen() {
  const gt = useGT();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  // Split views keep the thread open beside the list, so nothing marks the end of reading it.
  const listAlone = visible && !layout.usesSplitView;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the store for its rating sheet when a finished thread closes, and drops the ask if the list is covered first
  useEffect(() => (listAlone ? reviewPrompt.threadListShown() : undefined), [listAlone]);
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const [androidSearchActive, setAndroidSearchActive] = useState(false);
  const searchQuery =
    Platform.OS === "android" ? primarySidebarSearchQuery : (threadsTab?.query ?? localSearchQuery);
  const searchActive =
    Platform.OS === "android" ? androidSearchActive : threadsTab?.searchMode === "active";
  // From the query, not its setters, which the native search bar and recents bypass. Results
  // read live rows, so the held list is off screen and catches up meanwhile.
  const searching = searchQuery.trim().length > 0;
  useThreadListOnScreen(
    visible && !searching && (!layout.usesSplitView || Boolean(nativePrimaryColumn)),
  );
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  const [homeView, setHomeView] = useState<HomeView>("conversations");
  const { showRoomSeats, toggleShowRoomSeats } = useThreadListShelfPreferences();
  const rememberQuery = useRememberThreadSearch();
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  // Beside a page the list stays the sidebar it was; only the phone's Home splits into views.
  const groupFirst = layout.usesSplitView
    ? undefined
    : {
        view: homeView,
        onViewChange: setHomeView,
        roomSeats: { shown: showRoomSeats, toggle: toggleShowRoomSeats },
      };
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  const { list, filter } = useHomeListSource({
    visible,
    searchQuery,
    onSearchQueryChange: setSearchQuery,
    onBeforeOpenThread: () => {
      rememberQuery(searchQuery);
      if (searchQuery !== "" && clearsSearchOnOpen && workspace)
        runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    },
    filtersOrigin: Platform.OS === "android",
    viewKey: homeView,
    roomSeats: groupFirst?.roomSeats,
  });
  const taskboardEnvironmentId = useDefaultTaskboardEnvironmentId(list.selectedEnvironmentId);
  const activeTaskboardCount = useActiveTaskboardCount(taskboardEnvironmentId);

  if (layout.usesSplitView && !nativePrimaryColumn) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={list.catalogState.hasConnections}
        onAddConnection={list.addConnection}
        onStartNewTask={startNewTask}
      />
    );
  }

  return (
    <>
      <WorkspaceListHeader
        accessibilityLabel={gt`T3 Code, Threads`}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          onActiveChange: setAndroidSearchActive,
          placeholder: gt({ context: "search field placeholder" })`Search`,
          accessibilityLabel: gt`Search threads`,
        }}
        filter={filter}
      />
      <HomeScreen
        list={list}
        groupFirst={groupFirst}
        searchActive={searchActive}
        activeTaskboardCount={activeTaskboardCount}
        onOpenTaskboard={
          list.catalogState.hasConnections
            ? () =>
                navigation.navigate(
                  "Taskboard",
                  taskboardEnvironmentId
                    ? { environmentId: String(taskboardEnvironmentId) }
                    : undefined,
                )
            : undefined
        }
      />
    </>
  );
}
