import { useAtom, useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import {
  groupIssues,
  holdIssuePages,
  issueFilterScopes,
  issueOrder,
  issueProjectChoiceKey,
  issueProjectChoices,
  type EnvironmentIssueEntry,
  type HeldIssuePage,
} from "@t3tools/client-runtime/issue-list";
import { issueTrackerDetailText } from "@t3tools/client-runtime/state/issue-trackers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IssueInvolvement,
  IssueListInput,
  IssueListSort,
  IssueListState,
} from "@t3tools/contracts/issue";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { use, useRef, useState, type ReactNode } from "react";
import { Keyboard, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useNavigation } from "@react-navigation/native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { usePaneRole } from "../../components/ui/Pane";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { type MessageResolver } from "../../i18n/messages";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useProjects } from "../../state/entities";
import { useIssueList } from "../../state/issues";
import { useDebouncedValue } from "../../state/queries";
import { environmentPresentations } from "../../state/presentation";
import { useWorkspaceState } from "../../state/workspace";
import { useProjectsInSidebarOrder } from "../home/projects-in-sidebar-order";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { isSelectedIssueRow, issueParamsKey } from "./issueParams";
import { FoldedNotice } from "../../components/phone/FoldedNotice";
import { OfflineBar, OfflinePage } from "../../components/phone/OfflineBar";
import { useProjectPlace } from "../../state/use-workspace-names";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { ListEmptyState } from "../layout/workspace/ListEmptyState";
import { IssueListRow } from "./IssueListRow";
import { PhoneIssueFilters } from "./phone/PhoneIssueFilters";
import { PhoneIssueRow } from "./phone/PhoneIssueRow";
import { useIssuePages } from "./useIssuePages";
import type { PullRequestFilterMenu } from "../pull-requests/PullRequestListFilters";
import { issueListFiltersAtom, issueProjectFilterAtom, issueSearchQuery } from "./issueListFilters";
import { issueViewMatches, type IssueSavedViewScope } from "./issueSavedViews";
import { SavedViewsMenu } from "../layout/workspace/SavedViewsMenu";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const NO_PAGES: ReadonlyMap<EnvironmentId, HeldIssuePage> = new Map();
const DEFAULT_ISSUE_LIST_INPUT = { state: "open", involvement: "all", limit: 50 } as const;
const STATES = {
  open: msg({ context: "issue state" })`Open`,
  closed: msg({ context: "issue state" })`Closed`,
  all: msg("All states"),
} as const satisfies Record<IssueListState, string | Msg>;
const INVOLVEMENT = {
  all: msg({ context: "issue filter" })`Everyone`,
  assigned: msg("Assigned to you"),
  authored: msg("Opened by you"),
  mentioned: msg("Mentioning you"),
} as const satisfies Record<IssueInvolvement, string | Msg>;
const SORTS = {
  updated: msg("Recently updated"),
  created: msg({ context: "sort order" })`Newest`,
} as const satisfies Record<IssueListSort, string | Msg>;
// A 12dp inset keeps 16dp chips concentric with Android's 28dp ScreenContent corner.
const FILTER_ROW_STYLE =
  Platform.OS === "android"
    ? { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8, gap: 8 }
    : { paddingHorizontal: 16, paddingTop: 2, paddingBottom: 10, gap: 8 };

function choices<Value extends string>(
  options: Readonly<Record<Value, string | Msg>>,
  selected: Value,
  resolve: MessageResolver,
  /** Prefixes the ids, for a menu that holds more than one set of choices. */
  field?: string,
) {
  return (Object.entries(options) as Array<[Value, string | Msg]>).map(([id, title]) => ({
    id: field ? `${field}:${id}` : id,
    title: resolve(title),
    state: id === selected ? ("on" as const) : ("off" as const),
  }));
}

const rowKey = (item: EnvironmentIssueEntry) =>
  issueParamsKey({
    environmentId: item.environmentId,
    projectId: item.projectId,
    host: item.host,
    scope: item.scope,
    issueKey: item.key,
  });

export function IssuesScreen(
  props: {
    readonly sidebar?: boolean;
    readonly selectedIssueKey?: string | null;
    /** Places the list under a header of the caller's (the Android toolbar). */
    readonly renderFrame?: (
      filters: PullRequestFilterMenu | null,
      list: ReactNode,
      /** How many there are, once known. */
      summary: string | null,
    ) => ReactNode;
  } = {},
) {
  const gt = useGT();
  const messages = useMessages();
  const phone = useAndroidPhone();
  const primaryColumn = use(NativePrimaryColumnContext);
  const workspace = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.tabs.issues)!;
  const { environments } = useWorkspaceState();
  // Without providers, so a provider status check does not re-render the list.
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const projects = useProjects();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  // UIKit insets the list by its column's safe area, which this context can report as 0.
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const bottomSafeArea =
    Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const listRef = useRef<LegendListRef>(null);
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("issues"));
  useSearchScrollRestoration(tab.searchMode, () => {
    void listRef.current?.scrollToOffset({
      offset: tab.scrollOffset - contentTopInset,
      animated: false,
    });
  });
  const debouncedQuery = useDebouncedValue(issueSearchQuery(tab.query), 300);
  const query = tab.searchMode === "resting" ? "" : debouncedQuery;
  const [state, setState] = useState<IssueListState>("open");
  const [involvement, setInvolvement] = useState<IssueInvolvement>("all");
  const [project, setProject] = useAtom(issueProjectFilterAtom);
  const navigation = useNavigation();
  const [{ labels, assignee }, setFilters] = useAtom(issueListFiltersAtom);
  const { themeAppearance } = useAppearancePreferences();
  const [sort, setSort] = useState<IssueListSort>("updated");
  const listInput: IssueListInput = {
    ...DEFAULT_ISSUE_LIST_INPUT,
    state,
    involvement,
    ...(project === null ? {} : { projectId: project.projectId }),
    ...(query ? { query } : {}),
    ...(labels.length > 0 ? { labels } : {}),
    ...(assignee === null ? {} : { assignee: assignee.login }),
    ...(sort === "updated" ? {} : { sort }),
  };
  const capable = environments.filter(
    (environment) =>
      configs.get(environment.environmentId)?.environment.capabilities.issues === true,
  );
  const connected = capable.filter((environment) => environment.connectionState === "connected");
  const scopedCapable =
    project === null
      ? capable
      : capable.filter((environment) => environment.environmentId === project.environmentId);
  const scopedConnected =
    project === null
      ? connected
      : connected.filter((environment) => environment.environmentId === project.environmentId);
  const targets = scopedConnected
    .map((environment) => ({ environmentId: environment.environmentId, input: listInput }))
    .sort((left, right) => left.environmentId.localeCompare(right.environmentId));
  const list = useIssueList(targets);
  // A phone keeps what a machine that went away had said.
  const away = phone ? scopedCapable.filter((item) => item.connectionState !== "connected") : [];
  const kept = useIssueList(
    away.map((environment) => ({ environmentId: environment.environmentId, input: listInput })),
  );

  const { continuable, held, loadMore, loadingMore, moreFailure, needsRetry } = useIssuePages(
    list,
    targets,
    listInput,
  );
  const shown = new Map([...held, ...holdIssuePages(kept.answers, NO_PAGES)]);

  const scopedProjects =
    project === null
      ? projects
      : projects.filter(
          (candidate) =>
            candidate.environmentId === project.environmentId && candidate.id === project.projectId,
        );
  const groups = groupIssues(shown, query, scopedProjects, sort);
  const entries = groups.flatMap((group) => group.rows).sort(issueOrder(sort));
  const filterScopes = issueFilterScopes(held, scopedProjects);
  const orderedProjects = useProjectsInSidebarOrder(
    issueProjectChoices(projects, {
      environmentLabels: new Map(
        environments.map((environment) => [
          environment.environmentId,
          environment.environmentLabel,
        ]),
      ),
      servesIssues: (id) => configs.get(id)?.environment.capabilities.issues === true,
      selected: project,
    }),
  );
  const selectedProject =
    project === null
      ? undefined
      : orderedProjects.find(
          (candidate) =>
            candidate.environmentId === project.environmentId && candidate.id === project.projectId,
        );
  const offlineTitle = phone ? gt`Machine offline` : gt`Environment offline`;
  const hereDetail = phone
    ? gt`Issues from the projects on your machines appear here.`
    : gt`Issues from your environments' projects appear here.`;
  const notices = [
    // An environment that failed while another answered: its issues are missing from the rows.
    ...(entries.length > 0 && list.error ? [list.error] : []),
    ...groups.flatMap((group) => [
      ...(group.tracker.configured
        ? []
        : [
            `${group.tracker.host}: ${group.tracker.detail === null ? gt`This tracker cannot be read.` : issueTrackerDetailText(group.tracker.detail, messages)}`,
          ]),
      ...group.errors.map((error) => `${error.projectTitle}: ${error.message}`),
    ]),
  ];

  const paneRole = usePaneRole();
  const sidebar = props.sidebar === true || (primaryColumn !== null && paneRole === "sidebar");
  const selectedKey = props.selectedIssueKey ?? primaryColumn?.selectedIssueKey;
  const selectDetail = useSelectWorkspaceDetail();
  const selectIssue = (item: EnvironmentIssueEntry) => {
    Keyboard.dismiss();
    selectDetail({
      name: "Issue",
      params: {
        environmentId: String(item.environmentId),
        projectId: String(item.projectId),
        tracker: item.tracker,
        host: item.host,
        scope: item.scope,
        issueKey: item.key,
        initialSummary: item,
      },
    });
  };
  const scrollToTop = () =>
    void listRef.current?.scrollToOffset({ offset: -contentTopInset, animated: false });

  const customized =
    state !== "open" ||
    involvement !== "all" ||
    project !== null ||
    sort !== "updated" ||
    labels.length > 0 ||
    assignee !== null;
  const projectMenuActions = (prefix?: string) => [
    {
      id: prefix ? `${prefix}:all` : "all",
      title: gt`All projects`,
      state: project === null ? ("on" as const) : ("off" as const),
    },
    ...orderedProjects.map((candidate) => {
      const value = issueProjectChoiceKey(candidate.environmentId, candidate.id);
      return {
        id: prefix ? `${prefix}:${value}` : value,
        title: candidate.title,
        state:
          project?.environmentId === candidate.environmentId && project.projectId === candidate.id
            ? ("on" as const)
            : ("off" as const),
      };
    }),
  ];
  const selectProjectChoice = (value: string) => {
    if (value === "all") {
      setProject(null);
    } else {
      const chosen = orderedProjects.find(
        (candidate) => issueProjectChoiceKey(candidate.environmentId, candidate.id) === value,
      );
      setProject(chosen ? { environmentId: chosen.environmentId, projectId: chosen.id } : null);
    }
  };
  const resetFilters = () => {
    setState("open");
    setInvolvement("all");
    setProject(null);
    setSort("updated");
    setFilters({ labels: [], assignee: null });
  };
  // The Android header's filter button opens every filter, as the pull request list's does.
  const headerMenu: PullRequestFilterMenu | null =
    Platform.OS === "android"
      ? {
          actions: [
            {
              id: "state",
              title: gt({ context: "issue state filter" })`State`,
              subactions: choices(STATES, state, messages, "state"),
            },
            {
              id: "involvement",
              title: gt`Involvement`,
              subactions: choices(INVOLVEMENT, involvement, messages, "involvement"),
            },
            {
              id: "project",
              title: selectedProject?.title ?? gt({ context: "filter menu" })`Project`,
              subactions: projectMenuActions("project"),
            },
            {
              id: "labels",
              title: labels.length === 0 ? gt`Labels…` : gt`Labels (${{ count: labels.length }})…`,
            },
            {
              id: "assignee",
              title:
                assignee === null
                  ? gt`Assignee…`
                  : gt`Assignee: ${{ name: assignee.name ?? assignee.login }}…`,
            },
            {
              id: "sort",
              title: gt({ context: "noun, sort order menu" })`Sort`,
              subactions: choices(SORTS, sort, messages, "sort"),
            },
            {
              id: "reset",
              title: gt`Reset filters`,
              attributes: { disabled: !customized },
            },
          ],
          onSelect: (id) => {
            const colon = id.indexOf(":");
            const field = colon === -1 ? id : id.slice(0, colon);
            const value = colon === -1 ? "" : id.slice(colon + 1);
            if (field === "state") setState(value as IssueListState);
            if (field === "involvement") setInvolvement(value as IssueInvolvement);
            if (field === "project") selectProjectChoice(value);
            if (field === "sort") setSort(value as IssueListSort);
            if (field === "labels" || field === "assignee")
              navigation.navigate("IssueFilterSearch", { kind: field, scopes: filterScopes });
            if (field === "reset") resetFilters();
          },
          customized,
          projects: {
            menuId: "project",
            byActionId: new Map(
              orderedProjects.map((candidate) => [
                `project:${issueProjectChoiceKey(candidate.environmentId, candidate.id)}`,
                candidate,
              ]),
            ),
          },
        }
      : null;

  const placeOf = useProjectPlace(
    null,
    environments.map((item) => ({
      environmentId: item.environmentId,
      label: item.environmentLabel,
    })),
  );
  const renderIssue = ({
    item,
    index,
  }: {
    readonly item: EnvironmentIssueEntry;
    readonly index: number;
  }) => {
    if (!phone)
      return (
        <IssueListRow
          item={item}
          onSelect={selectIssue}
          selected={isSelectedIssueRow(selectedKey, item)}
          sidebar={sidebar}
        />
      );
    const place = placeOf(item, item.scope);
    return (
      <PhoneIssueRow
        item={item}
        place={place.title}
        workspaceKey={place.workspaceKey}
        first={index === 0}
        last={index === entries.length - 1}
        onSelect={selectIssue}
      />
    );
  };
  const unreachable = scopedCapable.length === 1 ? away[0] : undefined;
  const count = `${entries.length}${continuable.length > 0 ? "+" : ""}`;
  const summary =
    entries.length === 0
      ? null
      : state === "open"
        ? gt({ context: "how many issues are open" })`${{ count }} open`
        : gt({ context: "how many issues the list shows" })`${{ count }} shown`;
  const savedViewsMenu = (
    <SavedViewsMenu<IssueSavedViewScope>
      read={(preferences) => preferences.issueSavedViews}
      write={(issueSavedViews) => ({ issueSavedViews })}
      list="issue"
      suggestedName={involvement === "assigned" ? gt`Issues Assigned to Me` : ""}
      matches={issueViewMatches}
      scope={{
        query: tab.searchMode === "resting" ? "" : tab.query,
        state,
        involvement,
        sort,
        labels,
        assignee,
        projectId: project?.projectId,
        projectEnvironmentId: project?.environmentId,
      }}
      onApply={(view) => {
        setState(view.state);
        setInvolvement(view.involvement);
        setProject(
          view.projectId !== undefined && view.projectEnvironmentId !== undefined
            ? { environmentId: view.projectEnvironmentId, projectId: view.projectId }
            : null,
        );
        setSort(view.sort);
        setFilters({ labels: view.labels, assignee: view.assignee });
        const viewQuery = view.query.trim();
        workspace.dispatch(
          viewQuery
            ? { type: "search", tab: "issues" }
            : { type: "cancel", tab: "issues", scrollToTop: true },
        );
        workspace.dispatch({ type: "query", tab: "issues", query: viewQuery });
        scrollToTop();
      }}
    />
  );
  const content = (
    <View className={sidebar ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
      <LegendList
        ref={listRef}
        data={entries}
        extraData={`${selectedKey}:${entries.length}:${phone}`}
        keyExtractor={rowKey}
        estimatedItemSize={phone ? 78 : 84}
        drawDistance={1_000}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={list.isPending && (list.answers.length > 0 || !list.awaitingFirstAnswer)}
            onRefresh={list.refresh}
            // The list already accounts for the navigation header in its content inset.
            progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
          />
        }
        alwaysBounceVertical
        showsVerticalScrollIndicator={Platform.OS !== "android"}
        recycleItems
        renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
        contentInsetAdjustmentBehavior="never"
        contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
        initialScrollOffset={
          initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
        }
        contentContainerStyle={{
          paddingBottom: Math.max(bottomSafeArea, workspace.bottomClearance),
        }}
        onScroll={(event) => {
          workspace.recordScrollOffset(
            "issues",
            Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
          );
        }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        renderItem={renderIssue}
        // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
        ListHeaderComponentStyle={{ zIndex: 1 }}
        ListHeaderComponent={
          <>
            {phone ? (
              <PhoneIssueFilters
                state={state}
                involvement={involvement}
                onState={(next) => {
                  setState(next);
                  scrollToTop();
                }}
                onInvolvement={(next) => {
                  setInvolvement(next);
                  scrollToTop();
                }}
                menu={headerMenu}
                customizedFurther={
                  state === "closed" ||
                  involvement === "mentioned" ||
                  project !== null ||
                  sort !== "updated" ||
                  labels.length > 0 ||
                  assignee !== null
                }
                savedViewsMenu={savedViewsMenu}
              />
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ overflow: "visible" }}
                contentContainerStyle={
                  sidebar && Platform.OS === "android"
                    ? { ...FILTER_ROW_STYLE, paddingHorizontal: 20 }
                    : FILTER_ROW_STYLE
                }
              >
                {savedViewsMenu}
                <ListFilterMenu
                  label={messages(STATES[state])}
                  active={state !== "open"}
                  accessibilityLabel={gt`Filter by state`}
                  actions={choices(STATES, state, messages)}
                  onSelect={(id) => {
                    setState(id as IssueListState);
                    scrollToTop();
                  }}
                />
                <ListFilterMenu
                  label={messages(INVOLVEMENT[involvement])}
                  active={involvement !== "all"}
                  accessibilityLabel={gt`Filter by involvement`}
                  actions={choices(INVOLVEMENT, involvement, messages)}
                  onSelect={(id) => {
                    setInvolvement(id as IssueInvolvement);
                    scrollToTop();
                  }}
                />
                <ListFilterMenu
                  label={selectedProject?.title ?? gt({ context: "filter menu" })`Project`}
                  active={project !== null}
                  accessibilityLabel={gt`Filter by project`}
                  actions={projectMenuActions()}
                  onSelect={(id) => {
                    selectProjectChoice(id);
                    scrollToTop();
                  }}
                />
                <Chip
                  label={
                    labels.length === 0
                      ? gt`Labels`
                      : labels.length === 1
                        ? labels[0]!
                        : gt`Labels ${{ count: labels.length }}`
                  }
                  selected={labels.length > 0}
                  trailingIcon="chevron.down"
                  glass
                  colorScheme={themeAppearance}
                  accessibilityLabel={gt`Filter by label`}
                  onPress={() =>
                    navigation.navigate("IssueFilterSearch", {
                      kind: "labels",
                      scopes: filterScopes,
                    })
                  }
                />
                <Chip
                  label={assignee === null ? gt`Assignee` : (assignee.name ?? assignee.login)}
                  selected={assignee !== null}
                  trailingIcon="chevron.down"
                  glass
                  colorScheme={themeAppearance}
                  accessibilityLabel={gt`Filter by assignee`}
                  onPress={() =>
                    navigation.navigate("IssueFilterSearch", {
                      kind: "assignee",
                      scopes: filterScopes,
                    })
                  }
                />
                <ListFilterMenu
                  label={messages(SORTS[sort])}
                  active={sort !== "updated"}
                  accessibilityLabel={gt`Sort issues`}
                  actions={choices(SORTS, sort, messages)}
                  onSelect={(id) => {
                    setSort(id as IssueListSort);
                    scrollToTop();
                  }}
                />
              </ScrollView>
            )}
            {away
              .filter((item) => entries.some((entry) => entry.environmentId === item.environmentId))
              .map((item) => (
                <OfflineBar key={item.environmentId} environmentId={item.environmentId} />
              ))}
            {notices.map((notice) =>
              phone ? (
                <FoldedNotice key={notice} message={notice} />
              ) : (
                <Text key={notice} selectable className="px-4 py-1.5 text-sm text-foreground-muted">
                  {notice}
                </Text>
              ),
            )}
          </>
        }
        ListFooterComponent={
          loadingMore ? (
            <View className="items-center py-5">
              <AppActivityIndicator
                colorClassName="accent-icon"
                accessibilityLabel={gt`Loading more issues`}
              />
            </View>
          ) : needsRetry ? (
            <View className="items-center gap-2 px-8 py-4">
              {moreFailure ? (
                <Text className="text-xs text-foreground-muted">{moreFailure}</Text>
              ) : null}
              <Button
                label={gt`Try again`}
                accessibilityLabel={gt`Retry loading more issues`}
                onPress={() => void loadMore(true)}
              />
            </View>
          ) : continuable.length > 0 ? (
            // A filtered page can be too short to scroll, which leaves nothing to reach the end of.
            <View className="items-center py-4">
              <Button
                label={gt`Load more`}
                accessibilityLabel={gt`Load more issues`}
                onPress={() => void loadMore()}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          list.awaitingFirstAnswer && list.answers.length === 0 ? (
            <View className="items-center py-12">
              <AppActivityIndicator colorClassName="accent-icon" />
            </View>
          ) : unreachable ? (
            <OfflinePage environmentId={unreachable.environmentId} />
          ) : (
            <ListEmptyState
              title={
                list.error
                  ? gt`Couldn't load issues`
                  : scopedConnected.length > 0
                    ? query
                      ? gt`No results`
                      : gt`No matching issues`
                    : scopedCapable.length > 0
                      ? offlineTitle
                      : project !== null && connected.length > 0
                        ? gt`No matching issues`
                        : capable.length > 0
                          ? offlineTitle
                          : environments.length > 0
                            ? gt`Issues unavailable`
                            : phone
                              ? gt`Connect a machine`
                              : gt`Connect an environment`
              }
              detail={
                list.error ??
                (scopedConnected.length > 0
                  ? hereDetail
                  : scopedCapable.length > 0
                    ? gt`Reconnect to load issues.`
                    : project !== null && connected.length > 0
                      ? hereDetail
                      : capable.length > 0
                        ? gt`Reconnect to load issues.`
                        : environments.length > 0
                          ? phone
                            ? gt`Update T3 Code on the machine to see its issues.`
                            : gt`Update the environment's T3 Code server to browse issues.`
                          : phone
                            ? gt`Add a machine to see its issues.`
                            : gt`Add an environment in Settings to browse its issues.`)
              }
              failed={list.error !== null}
              unreachable={scopedConnected.length === 0}
              filtered={customized}
              onRetry={list.refresh}
              onReset={resetFilters}
            />
          )
        }
      />
    </View>
  );
  return props.renderFrame ? props.renderFrame(headerMenu, content, summary) : content;
}
