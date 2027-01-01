import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import {
  enterThreadSelection,
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useMessages } from "gt-react-native";
import { useMemo, useState } from "react";

import { uuidv4 } from "../../lib/uuid";
import { useProjects } from "../../state/entities";
import { readNewThreadProject } from "../../state/new-thread-project";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { searchThreadShellsAtom, steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useLaunchingThreads, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { useWorkspaceState } from "../../state/workspace";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { openSettings } from "../settings/settings-navigation";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";
import { filterThreadOrigin, useHomeListOptions } from "./home-list-options";
import { useAtomValueWhileVisible } from "./home-route-visibility";
import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";

/** What a home thread list shows and does, before any layout: its threads, filters and actions. */
export function useHomeListSource(input: {
  readonly visible: boolean;
  readonly freezeDraftsFor?: string | undefined;
  readonly searchQuery: string;
  readonly onSearchQueryChange: (query: string) => void;
  /** Runs before a thread opens over the list. */
  readonly onBeforeOpenThread: () => void;
  /** Lists agent threads apart from the user's own; without it the list holds both. */
  readonly filtersOrigin: boolean;
  /** Rows a multi-selection was made from; a change ends it. */
  readonly viewKey: string;
  readonly roomSeats: { readonly shown: boolean; readonly toggle: () => void } | undefined;
}) {
  const m = useMessages();
  const { visible, searchQuery } = input;
  const navigation = useNavigation();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  const searching = searchQuery.trim().length > 0;
  const launches = useLaunchingThreads(
    useAtomValueWhileVisible(
      searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
      visible,
    ),
  );
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const [hasSelectableThreads, setHasSelectableThreads] = useState(false);
  const { onBeforeOpenThread } = input;
  const openThread = (params: ReactNavigation.RootParamList["Thread"]) => {
    onBeforeOpenThread();
    selectDetail({ name: "Thread", params });
  };
  const selectThread = (thread: EnvironmentThreadShell) =>
    openThread({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
  const newThreadOnBranch = (thread: EnvironmentThreadShell) =>
    openThread({
      draft: {
        requestId: uuidv4(),
        environmentId: String(thread.environmentId),
        projectId: String(thread.projectId),
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    });
  const newThreadInProject = (folderProject: EnvironmentProject) => {
    const project = readNewThreadProject(folderProject);
    openThread({
      draft: {
        requestId: uuidv4(),
        environmentId: String(project.environmentId),
        projectId: String(project.id),
        title: project.title,
      },
    });
  };

  const actions = useThreadListActions();
  const pendingTasks = usePendingNewTasks(input.freezeDraftsFor);
  const { openPendingTask, confirmDeletePendingTask } = usePendingTaskListActions(openThread);
  const machines = useAtomValue(
    threadListEnvironmentsAtom,
    (state) => state.machineByEnvironmentId,
  );
  const environments = homeListFilterEnvironments(workspaceEnvironments, machines);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setOrigin,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
  } = useHomeListOptions(availableEnvironmentIds);
  const threads = useMemo(
    () => filterThreadOrigin(launches, listOptions.origin),
    [launches, listOptions.origin],
  );
  const originFilter = input.filtersOrigin
    ? { value: listOptions.origin, change: setOrigin, defaultValue: "user" as const }
    : undefined;
  const { selectedEnvironmentId } = listOptions;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode: listOptions.projectGroupingMode,
        },
        m,
      ),
    [listOptions.projectGroupingMode, projects, selectedEnvironmentId, m],
  );
  const projectFilterOptions = useMemo(
    () =>
      pickableProjectGroups(
        sortHomeProjectScopes({
          scopes: projectScopes,
          threads,
          pendingTasks: [],
          projectSortOrder: "updated_at",
        }),
      ).map((scope) => ({ key: scope.key, label: scope.title })),
    [projectScopes, threads],
  );
  const selectedProjectKey =
    resolveHomeProjectFilterScope(projectScopes, projects, listOptions)?.key ?? null;
  const selectionResetKey = `${input.viewKey}:${listOptions.origin}:${selectedEnvironmentId ?? "all"}:${selectedProjectKey ?? "all"}:${searchQuery.trim()}`;
  const [lastSelectionResetKey, setLastSelectionResetKey] = useState(selectionResetKey);
  const resetSelection = lastSelectionResetKey !== selectionResetKey;
  if (resetSelection) setLastSelectionResetKey(selectionResetKey);
  const effectiveSelection =
    (resetSelection || !visible) && selection.active ? exitThreadSelection() : selection;
  if (effectiveSelection !== selection) setSelection(effectiveSelection);

  const list = {
    actions,
    allThreads: launches,
    catalogState,
    environments,
    openThread,
    selectThread,
    newThreadOnBranch,
    newThreadInProject,
    openPendingTask,
    deletePendingTask: confirmDeletePendingTask,
    addConnection: () => openSettings(navigation, "SettingsEnvironmentNew"),
    originFilter,
    pendingTasks: listOptions.origin === "agent" ? [] : pendingTasks,
    projectGroupingMode: listOptions.projectGroupingMode,
    projects,
    searchQuery,
    onSearchQueryChange: input.onSearchQueryChange,
    selectedEnvironmentId,
    selectedProjectKey,
    onEnvironmentChange: setSelectedEnvironmentId,
    onProjectChange: setSelectedProjectKey,
    selection: effectiveSelection,
    onSelectionChange: setSelection,
    onHasSelectableThreadsChange: setHasSelectableThreads,
    startNewTask,
    threads,
    visible,
  };
  return {
    list,
    filter: {
      customized:
        (originFilter !== undefined && listOptions.origin !== originFilter.defaultValue) ||
        selectedEnvironmentId !== null ||
        selectedProjectKey !== null ||
        input.roomSeats?.shown === true,
      items: buildHomeListFilterMenuItems(
        {
          environments,
          projects: projectFilterOptions,
          originFilter,
          selectedEnvironmentId,
          selectedProjectKey,
          onEnvironmentChange: setSelectedEnvironmentId,
          onProjectChange: setSelectedProjectKey,
          roomSeats: input.roomSeats,
          ...(hasSelectableThreads && !effectiveSelection.active
            ? { onSelectThreads: () => setSelection(enterThreadSelection()) }
            : {}),
        },
        m,
      ),
    },
  };
}

export type HomeListSource = ReturnType<typeof useHomeListSource>["list"];
