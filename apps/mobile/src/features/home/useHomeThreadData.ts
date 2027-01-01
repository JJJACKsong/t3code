import { useAtomValue } from "@effect/atom-react";
import { projectHomeRoomCards } from "./homeRoomActivity";
import { archivedRoomThreadKeys } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { createListedThreadGroupsCache } from "@t3tools/client-runtime/state/thread-groups";
import {
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { useMessages } from "gt-react-native";
import { useMemo, useState } from "react";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { environmentServerConfigsAtom } from "../../state/server";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  NO_ROOM_SUMMARIES_ATOM,
  NO_UNREAD_ROOMS_ATOM,
  openableRoomsAtom,
  roomSummariesByEnvironmentAtom,
  unreadRoomsEnvironmentIdsAtom,
} from "../../state/rooms";
import { usePendingThreadOrder } from "../../state/thread-order";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useThreadList, useThreadListProjectFolders } from "../threads/useThreadList";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import { shouldShowMobileThreadEnvironmentLabel } from "../threads/mobileHybridFolders";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useThreadListShelfPreferences } from "../threads/use-thread-list-shelf-preferences";
import {
  buildHomeWorkspaceFolders,
  countHomeAttention,
  partitionRoomThreads,
  searchRoomSeats,
} from "./homeGroupFirstList";
import {
  buildHomeProjectScopes,
  findHomeProjectScope,
  homeProjectDisplayNamesByKey,
  homeProjectIconFallbacksByKey,
} from "./homeThreadList";
import { useAtomValueWhileVisible } from "./home-route-visibility";
import type { HomeListSource } from "./useHomeListSource";

type ScratchConfigs = ReadonlyMap<EnvironmentId, Pick<ServerConfig, "scratchWorkspaceRoot">>;
const scratchConfigsAtom = Atom.make(
  (get): ScratchConfigs =>
    new Map(
      [...get(environmentServerConfigsAtom)].map(([id, config]) => [
        id,
        config.scratchWorkspaceRoot === undefined
          ? {}
          : { scratchWorkspaceRoot: config.scratchWorkspaceRoot },
      ]),
    ),
).pipe(
  Atom.withEquality<ScratchConfigs>(
    (a, b) =>
      a.size === b.size &&
      [...a].every(
        ([id, value]) =>
          b.has(id) && b.get(id)?.scratchWorkspaceRoot === value.scratchWorkspaceRoot,
      ),
  ),
);

/** The threads, rooms and shelves a home list builds its rows from. */
export function useHomeThreadData(
  props: HomeListSource & {
    readonly selectedThreadKey: string | null;
    /** Rooms stand apart from the other threads. */
    readonly isGroupFirst: boolean;
    readonly needsWorkspaceFolders: boolean;
    /**
     * Leaves out the rooms whose lead's thread is gone, so their members are listed again, and
     * holds back the threads of machines that have not named their rooms yet.
     */
    readonly onlyOpenableRooms?: boolean;
    /** False keeps working threads among the others whatever the preference says. */
    readonly shelvesWorking: boolean;
    /** False keeps threads out of project folders whatever the preference says. */
    readonly allowsProjectFolders: boolean;
  },
) {
  const m = useMessages();
  const { selectedThreadKey, isGroupFirst } = props;
  const queuedThreadKeys = useQueuedThreadKeys();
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
    threads: isGroupFirst ? props.allThreads : props.threads,
    projects: props.projects,
    environmentLabelsById,
    environmentIds: searchEnvironmentIds,
    projectRefs: scopedProjectGroup?.projectRefs ?? null,
    query: props.searchQuery,
    selectedThreadKey,
  });
  const { allThreads } = props;
  const roomSummaries = useAtomValueWhileVisible(
    !isGroupFirst
      ? NO_ROOM_SUMMARIES_ATOM
      : props.onlyOpenableRooms
        ? openableRoomsAtom
        : roomSummariesByEnvironmentAtom,
    props.visible,
  );
  const roomCards = useMemo(
    () =>
      projectHomeRoomCards({
        roomsByEnvironment: roomSummaries,
        threads: isGroupFirst ? allThreads : [],
        projectTitleByKey: searchProjectTitleByKey,
      }),
    [roomSummaries, isGroupFirst, allThreads, searchProjectTitleByKey],
  );
  // A search looks through everything there is.
  const unreadRoomsEnvironmentIds = useAtomValueWhileVisible(
    props.onlyOpenableRooms && props.searchQuery.trim().length === 0
      ? unreadRoomsEnvironmentIdsAtom
      : NO_UNREAD_ROOMS_ATOM,
    props.visible,
  );
  const archivedRoomKeys = useMemo(
    () => (props.onlyOpenableRooms ? archivedRoomThreadKeys(roomSummaries) : undefined),
    [props.onlyOpenableRooms, roomSummaries],
  );
  const { standaloneThreads, heldEnvironmentIds, roomTitleByThreadKey } = useMemo(
    () =>
      partitionRoomThreads(roomCards, props.threads, unreadRoomsEnvironmentIds, archivedRoomKeys),
    [roomCards, props.threads, unreadRoomsEnvironmentIds, archivedRoomKeys],
  );
  const [settledVisibleCount, setSettledVisibleCount] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  const settledResetKey = `${props.originFilter?.value ?? "all"}:${props.selectedEnvironmentId ?? "all"}:${projectScopeKey ?? "all"}:${props.searchQuery.trim()}`;
  const [lastSettledResetKey, setLastSettledResetKey] = useState(settledResetKey);
  if (lastSettledResetKey !== settledResetKey) {
    setLastSettledResetKey(settledResetKey);
    setSettledVisibleCount(THREAD_LIST_SETTLED_INITIAL_COUNT);
  }
  const showMoreSettled = () =>
    setSettledVisibleCount((count) => count + THREAD_LIST_SETTLED_PAGE_COUNT);
  const shelf = useThreadListShelfPreferences();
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
  } = shelf;
  const serverConfigs = useAtomValueWhileVisible(scratchConfigsAtom, props.visible);
  const projectFoldersEnabled = props.allowsProjectFolders && boringSidebarEnabled;
  const [readListedThreadGroups] = useState(createListedThreadGroupsCache);
  const listedThreadGroups = readListedThreadGroups(props.threads);
  const {
    projectFolders,
    scopeByKey: folderScopeByKey,
    preferredProjectKey: preferredFolderProjectKey,
    toggleShowAll: toggleProjectFolderShowAll,
    resolveNewThreadProject,
  } = useThreadListProjectFolders({
    enabled: projectFoldersEnabled,
    projectScopes,
    threads: standaloneThreads,
    filterScope: scopedProjectGroup,
    collapsedKeys: collapsedProjectFolderKeys,
    selectedThreadKey,
  });
  const now = useThreadListNow(props.threads, props.visible);
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const {
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
  } = listEnvironments;
  const pendingOrder = usePendingThreadOrder();
  const {
    layout: threadListLayout,
    items: baseThreadListItems,
    pinnedMoves,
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
    workingShelfEnabled: props.shelvesWorking && workingShelfEnabled,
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
      props.needsWorkspaceFolders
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
      props.needsWorkspaceFolders,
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
  return {
    ...shelf,
    activeProjectScope: scopedProjectGroup,
    baseThreadListItems,
    contentOnlyThreadKeys,
    environmentLabelsById,
    folderScopeByKey,
    heldEnvironmentIds,
    homeAttentionCount,
    isGroupFirst,
    listEnvironments,
    listedThreadGroups,
    now,
    olderSettledFailed,
    olderSettledShelf,
    pendingOrder,
    preferredFolderProjectKey,
    projectByKey,
    projectDisplayNameByKey,
    projectFoldersEnabled,
    projectIconFallbacksByKey,
    projectScopes,
    queuedThreadKeys,
    resolveNewThreadProject,
    roomCards,
    roomTitleByThreadKey,
    scopedProjectKeys,
    seatSearch,
    selectedThreadKey,
    serverConfigs,
    showEnvironmentLabel,
    showMoreSettled,
    standaloneThreads,
    threadListLayout,
    pinnedMoves,
    threadSearch,
    threadSearchMatchByKey,
    toggleProjectFolderShowAll,
    workspaceFolders,
  };
}

export type HomeThreadData = ReturnType<typeof useHomeThreadData>;
