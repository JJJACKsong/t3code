import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  ThreadId,
  type TaskboardEvent,
  type TaskboardLinkedTask,
  type TaskboardSnapshot,
  type TaskboardTask,
} from "@t3tools/contracts";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { Notice } from "../../components/ui/Notice";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView, ScreenScrollViewSurface } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { m } from "../../i18n/messages";
import { useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import {
  taskboardEnvironment,
  useDefaultTaskboardEnvironmentId,
  useTaskboardPeerHosts,
} from "../../state/taskboard";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { linkedThreadRouteParams } from "../threads/linkedThreadRoute";
import { TaskboardCard } from "./TaskboardCard";
import { TaskboardDetailModal } from "./TaskboardDetailModal";
import { TaskboardDoneModal } from "./TaskboardDoneModal";
import { TaskboardOverviewStrip } from "./TaskboardOverviewStrip";
import {
  buildTaskRelayPrompt,
  buildTaskThreadTitle,
  computeActiveRepoCounts,
  computeTaskboardSummary,
  countActiveTasksByStatus,
  filterAndSortMobileTasks,
  mergeTaskboardEnvironmentOptions,
  parseQuickEntryInput,
  reconcileTaskboardManualRefresh,
  resolveActiveTaskboardEnvironment,
  resolveMobileTaskboardPermissions,
  resolveTargetProjectForTask,
  selectVisibleDirectEnvironments,
  type TaskboardActiveTab,
  type TaskboardEnvironmentOption,
  type TaskboardManualRefreshState,
} from "./taskboard-mobile";

const MANUAL_REFRESH_TIMEOUT_MS = 10_000;

export type TaskboardParams = {
  readonly environmentId?: string;
  readonly targetEnvironmentId?: string;
  readonly taskId?: number;
};

const EMPTY_DIRECT_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<TaskboardSnapshot, never>()).pipe(
  Atom.withLabel("mobile-taskboard:screen-empty-snapshot"),
);

async function prepareTaskDraftParams(input: {
  readonly task: TaskboardTask;
  readonly events: ReadonlyArray<TaskboardEvent>;
  readonly links?: ReadonlyArray<TaskboardLinkedTask>;
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<ReturnType<typeof useProjects>[number]>;
  readonly openScratch: (args: {
    readonly environmentId: EnvironmentId;
    readonly input: Record<string, never>;
  }) => Promise<
    | { readonly _tag: "Success"; readonly value: ReturnType<typeof useProjects>[number] }
    | { readonly _tag: "Failure" }
  >;
}): Promise<
  | {
      readonly ok: true;
      readonly draft: NonNullable<ReactNavigation.RootParamList["Thread"]>["draft"];
    }
  | { readonly ok: false; readonly reason: "no_project" | "error"; readonly message?: string }
> {
  try {
    let targetProject = resolveTargetProjectForTask(
      input.task,
      input.projects,
      input.environmentId,
    );
    if (!targetProject) {
      const scratchResult = await input.openScratch({
        environmentId: input.environmentId,
        input: {},
      });
      if (scratchResult._tag === "Success") {
        targetProject = scratchResult.value;
      } else {
        targetProject =
          input.projects.find((candidate) => candidate.environmentId === input.environmentId) ??
          null;
      }
    }
    if (!targetProject) {
      return { ok: false, reason: "no_project" };
    }
    await waitForComposerDraftsLoaded();
    const draftId = createNewTaskDraft({
      environmentId: input.environmentId,
      projectId: targetProject.id,
    });
    setComposerDraftText(draftId, buildTaskRelayPrompt(input.task, input.events, input.links));
    return {
      ok: true,
      draft: {
        requestId: uuidv4(),
        environmentId: String(input.environmentId),
        projectId: String(targetProject.id),
        title: buildTaskThreadTitle(input.task),
        draftId,
      },
    };
  } catch (error) {
    return {
      ok: false,
      reason: "error",
      message: error instanceof Error ? error.message : undefined,
    };
  }
}

export function TaskboardScreen({ route }: StaticScreenProps<TaskboardParams | undefined>) {
  const gt = useGT();
  const resolve = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const barOverlap = useBarOverlap();
  const taskList = useRef<ScrollViewInstance>(null);
  const showFirstResult = () => taskList.current?.scrollTo({ y: 0, animated: false });
  const registry = useContext(RegistryContext);
  const nowMs = useNowMinuteMs();
  const projects = useProjects();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });

  const { directEnvironments, reconnectingDirectEnvironments, peerHosts, peerListsLoading } =
    useTaskboardPeerHosts();
  const defaultEnvironmentId = useDefaultTaskboardEnvironmentId();

  const [selectedEnv, setSelectedEnv] = useState<{
    readonly env: string;
    readonly via?: string;
  } | null>(null);
  const [pinnedTarget, setPinnedTarget] = useState<TaskboardEnvironmentOption | null>(null);

  const requestedEnv =
    selectedEnv?.env ?? route.params?.targetEnvironmentId ?? route.params?.environmentId;
  const requestedVia =
    selectedEnv !== null
      ? selectedEnv.via
      : route.params?.targetEnvironmentId
        ? route.params?.environmentId
        : undefined;

  const visibleDirectEnvironments = selectVisibleDirectEnvironments({
    directEnvironments,
    reconnectingDirectEnvironments,
    peerHosts,
    requestedEnv,
    requestedVia,
    pinnedTarget,
  });
  const environmentOptions = mergeTaskboardEnvironmentOptions({
    directEnvironments: visibleDirectEnvironments,
    peerHosts,
  });

  const activeResolution = resolveActiveTaskboardEnvironment({
    options: environmentOptions,
    requestedEnv,
    requestedVia,
    defaultEnvironmentId,
    pinnedTarget,
    peerListsLoading,
  });
  const activeTarget = activeResolution.option;
  const samePinnedTarget =
    (pinnedTarget === null && activeTarget === null) ||
    (pinnedTarget !== null &&
      activeTarget !== null &&
      pinnedTarget.kind === activeTarget.kind &&
      pinnedTarget.environmentId === activeTarget.environmentId &&
      pinnedTarget.hostEnvironmentId === activeTarget.hostEnvironmentId &&
      pinnedTarget.label === activeTarget.label &&
      pinnedTarget.readOnly === activeTarget.readOnly);
  if (!samePinnedTarget && activeResolution.status !== "resolving") {
    setPinnedTarget(activeTarget);
  }
  const isResolvingEnv = activeResolution.status === "resolving";
  const permissions = resolveMobileTaskboardPermissions(activeTarget);

  const rpcEnvironmentId = activeTarget
    ? activeTarget.kind === "peer"
      ? activeTarget.hostEnvironmentId
      : activeTarget.environmentId
    : null;
  const targetEnvironmentId =
    activeTarget?.kind === "peer" ? activeTarget.environmentId : undefined;

  const activeEnvKey = activeTarget
    ? `${activeTarget.kind}:${activeTarget.hostEnvironmentId ?? ""}:${activeTarget.environmentId}`
    : "";

  const directSnapshotAtom =
    activeTarget?.kind === "direct"
      ? taskboardEnvironment.snapshot(activeTarget.environmentId)
      : EMPTY_DIRECT_SNAPSHOT_ATOM;
  const directSnapshotResult = useAtomValue(directSnapshotAtom);
  const refreshDirectSnapshot = useAtomRefresh(directSnapshotAtom);

  const peerListQuery = useEnvironmentQuery(
    activeTarget?.kind === "peer"
      ? taskboardEnvironment.list({
          environmentId: activeTarget.hostEnvironmentId,
          input: { targetEnvironmentId: activeTarget.environmentId },
        })
      : null,
  );

  const [manualRefresh, setManualRefresh] = useState<TaskboardManualRefreshState | null>(null);
  const refreshTokenRef = useRef(0);
  const quickCreateSeqRef = useRef(0);
  const launchSeqRef = useRef(0);

  const reconciledRefresh = reconcileTaskboardManualRefresh(manualRefresh, {
    activeEnvKey,
    targetKind: activeTarget?.kind ?? null,
    directResult: directSnapshotResult,
    peerIsPending: peerListQuery.isPending,
    peerSuccessResult: peerListQuery.successResult,
    peerError: peerListQuery.error,
  });
  if (reconciledRefresh !== manualRefresh) {
    setManualRefresh(reconciledRefresh);
  }

  const refreshToken = reconciledRefresh?.token ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear stalled manual refresh spinner if the stream or query never settles
  useEffect(() => {
    if (refreshToken === null) return;
    const timer = setTimeout(() => {
      setManualRefresh((current) => (current?.token === refreshToken ? null : current));
    }, MANUAL_REFRESH_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [refreshToken]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate in-flight async handlers when TaskboardScreen unmounts
  useEffect(
    () => () => {
      quickCreateSeqRef.current += 1;
      launchSeqRef.current += 1;
    },
    [],
  );

  const snapshot =
    activeTarget?.kind === "peer"
      ? peerListQuery.data
      : AsyncResult.getOrElse(directSnapshotResult, () => null);
  const snapshotError =
    activeTarget?.kind === "peer"
      ? peerListQuery.error
      : directSnapshotResult._tag === "Failure"
        ? formatEnvironmentQueryError(directSnapshotResult.cause, resolve)
        : null;
  const isInitialLoading =
    isResolvingEnv ||
    (activeTarget?.kind === "peer"
      ? peerListQuery.isPending && peerListQuery.data === null
      : activeTarget?.kind === "direct" && AsyncResult.isInitial(directSnapshotResult));
  const isRefreshing = reconciledRefresh !== null;

  const [activeTab, setActiveTab] = useState<TaskboardActiveTab>("todo");
  const [searchText, setSearchText] = useState("");
  const [repoFilter, setRepoFilter] = useState("");
  const [quickInput, setQuickInput] = useState("");
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [launchingTaskId, setLaunchingTaskId] = useState<number | null>(null);

  const [detailSelection, setDetailSelection] = useState<{
    readonly envKey: string;
    readonly taskId: number;
  } | null>(null);
  const [initialTaskConsumed, setInitialTaskConsumed] = useState(false);
  const [doneModalEnvKey, setDoneModalEnvKey] = useState<string | null>(null);

  const routeRequestedEnv = route.params?.targetEnvironmentId ?? route.params?.environmentId;
  const routeRequestedVia = route.params?.targetEnvironmentId
    ? route.params?.environmentId
    : undefined;
  const routeEnvMatches =
    activeTarget !== null &&
    (routeRequestedEnv === undefined ||
      (activeTarget.environmentId === routeRequestedEnv &&
        (routeRequestedVia === undefined ||
          (activeTarget.kind === "peer" && activeTarget.hostEnvironmentId === routeRequestedVia))));

  const routeTaskId =
    !initialTaskConsumed &&
    routeEnvMatches &&
    activeEnvKey.length > 0 &&
    route.params?.taskId !== undefined
      ? route.params.taskId
      : null;
  const detailTaskId =
    detailSelection?.envKey === activeEnvKey ? detailSelection.taskId : routeTaskId;
  const doneModalOpen = activeEnvKey.length > 0 && doneModalEnvKey === activeEnvKey;

  const openDetailModal = (taskId: number) => {
    if (!activeEnvKey) return;
    setInitialTaskConsumed(true);
    setDetailSelection({ envKey: activeEnvKey, taskId });
  };
  const closeDetailModal = () => {
    setInitialTaskConsumed(true);
    setDetailSelection(null);
  };

  const selectEnvironmentOption = (option: TaskboardEnvironmentOption) => {
    showFirstResult();
    quickCreateSeqRef.current += 1;
    launchSeqRef.current += 1;
    setQuickSubmitting(false);
    setLaunchingTaskId(null);
    setManualRefresh(null);
    setPinnedTarget(option);
    setSelectedEnv({
      env: option.environmentId,
      ...(option.kind === "peer" ? { via: option.hostEnvironmentId } : {}),
    });
    setInitialTaskConsumed(true);
    setRepoFilter("");
    setQuickError(null);
    setDetailSelection(null);
    setDoneModalEnvKey(null);
  };

  const handleRefresh = () => {
    if (!activeTarget || isInitialLoading || isRefreshing) return;
    const token = refreshTokenRef.current + 1;
    refreshTokenRef.current = token;
    if (activeTarget.kind === "peer") {
      setManualRefresh({
        token,
        kind: "peer",
        envKey: activeEnvKey,
        sawPending: peerListQuery.isPending,
        startSuccess: peerListQuery.successResult,
        startError: peerListQuery.error,
      });
      peerListQuery.refresh();
    } else {
      setManualRefresh({
        token,
        kind: "direct",
        envKey: activeEnvKey,
        baseline: directSnapshotResult,
      });
      refreshDirectSnapshot();
    }
  };

  const tasks = snapshot?.tasks ?? [];
  const summary = computeTaskboardSummary(tasks);
  const activeRepoCounts = computeActiveRepoCounts(tasks);
  const effectiveRepoFilter = repoFilter && snapshot?.repos.includes(repoFilter) ? repoFilter : "";
  const tabCounts = countActiveTasksByStatus(tasks, {
    repoFilter: effectiveRepoFilter,
    searchQuery: searchText,
  });
  const visibleTasks = filterAndSortMobileTasks(tasks, {
    status: activeTab,
    repoFilter: effectiveRepoFilter,
    searchQuery: searchText,
  });

  const handleQuickCreate = async () => {
    if (!rpcEnvironmentId || !permissions.canCreate || quickSubmitting) return;
    setQuickError(null);
    const parsed = parseQuickEntryInput(quickInput, effectiveRepoFilter);
    if (!parsed.ok) {
      setQuickError(gt("Task title cannot be empty"));
      return;
    }
    const requestSeq = quickCreateSeqRef.current + 1;
    quickCreateSeqRef.current = requestSeq;
    setQuickSubmitting(true);
    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.create,
      {
        environmentId: rpcEnvironmentId,
        input: {
          ...(targetEnvironmentId ? { targetEnvironmentId } : {}),
          title: parsed.title,
          ...(parsed.repo ? { repo: parsed.repo } : {}),
          status: "todo",
          actor: "user",
          envId: targetEnvironmentId ?? rpcEnvironmentId,
        },
      },
      { label: "taskboard:quick-create", reportFailure: false, reportDefect: true },
    );
    if (requestSeq !== quickCreateSeqRef.current) return;
    setQuickSubmitting(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setQuickError(
          errorDisplayMessage(squashAtomCommandFailure(result), m) ??
            m(msg("Failed to create task")),
        );
      }
      return;
    }
    setQuickInput("");
  };

  const handleNavigateThread = (threadId: string, eventEnvId?: string) => {
    const trimmedThreadId = threadId.trim();
    const rawEnvId = eventEnvId?.trim() || activeTarget?.environmentId;
    if (!trimmedThreadId || !rawEnvId) return;
    closeDetailModal();
    setDoneModalEnvKey(null);
    const isDirectTarget = directEnvironments.some((env) => env.environmentId === rawEnvId);
    if (!isDirectTarget && activeTarget?.kind === "peer") {
      navigation.dispatch(
        StackActions.push(
          "LinkedThread",
          linkedThreadRouteParams(
            {
              environmentId: EnvironmentId.make(rawEnvId),
              threadId: ThreadId.make(trimmedThreadId),
            },
            {
              viaEnvironmentId: activeTarget.hostEnvironmentId,
              label: activeTarget.label,
            },
            null,
          ),
        ),
      );
      return;
    }
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: rawEnvId,
        threadId: trimmedThreadId,
      }),
    );
  };

  const handleLaunchTask = async (
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent> = [],
    links: ReadonlyArray<TaskboardLinkedTask> = [],
  ) => {
    if (!activeTarget || activeTarget.kind !== "direct" || launchingTaskId !== null) return;
    const requestSeq = launchSeqRef.current + 1;
    launchSeqRef.current = requestSeq;
    setLaunchingTaskId(task.id);
    const prepared = await prepareTaskDraftParams({
      task,
      events,
      links,
      environmentId: activeTarget.environmentId,
      projects,
      openScratch,
    });
    if (requestSeq !== launchSeqRef.current) return;
    setLaunchingTaskId(null);
    if (!prepared.ok) {
      Dialog.alert(
        gt("Could not start task thread"),
        prepared.reason === "no_project"
          ? gt("No project is available in this environment.")
          : (prepared.message ?? gt("Failed to prepare draft thread.")),
      );
      return;
    }
    closeDetailModal();
    navigation.dispatch(StackActions.push("Thread", { draft: prepared.draft }));
  };

  const environmentMenuItems: AppBarMenuItem[] = environmentOptions.map((option) => ({
    id: `${option.kind}:${option.hostEnvironmentId ?? ""}:${option.environmentId}`,
    title: option.label,
    subtitle:
      option.kind === "peer"
        ? option.readOnly
          ? gt("Via {host} · Read-only", { host: option.hostLabel })
          : gt("Via {host}", { host: option.hostLabel })
        : undefined,
    selected:
      activeTarget !== null &&
      option.kind === activeTarget.kind &&
      option.environmentId === activeTarget.environmentId &&
      option.hostEnvironmentId === activeTarget.hostEnvironmentId,
    onPress: () => selectEnvironmentOption(option),
  }));

  const subtitle = activeTarget
    ? activeTarget.kind === "peer"
      ? activeTarget.readOnly
        ? gt("{label} · Via {host} · Read-only", {
            label: activeTarget.label,
            host: activeTarget.hostLabel,
          })
        : gt("{label} · Via {host}", {
            label: activeTarget.label,
            host: activeTarget.hostLabel,
          })
      : activeTarget.label
    : null;

  const filters =
    activeTarget && snapshot && !isInitialLoading ? (
      <View
        className="w-full max-w-[720px] self-center gap-2 border-b border-border-subtle px-4 py-2"
        style={{ marginTop: barOverlap }}
      >
        <SegmentedControl
          variant="card"
          size="compact"
          role="tab"
          options={[
            {
              value: "todo",
              label: gt("To do ({count})", { count: tabCounts.todo }),
            },
            {
              value: "doing",
              label: gt("In progress ({count})", { count: tabCounts.doing }),
            },
            {
              value: "parked",
              label: gt("Parked ({count})", { count: tabCounts.parked }),
            },
          ]}
          selected={activeTab}
          onSelect={(value) => {
            setActiveTab(value);
            showFirstResult();
          }}
        />

        <View className="flex-row items-center justify-between gap-2">
          {snapshot.repos.length > 0 ? (
            <View
              testID="taskboard-repo-filter-bar"
              className="min-w-0 shrink flex-row items-center gap-1.5"
            >
              <View className="min-w-0 shrink">
                <ListFilterMenu
                  label={
                    effectiveRepoFilter
                      ? `${effectiveRepoFilter} (${activeRepoCounts.byRepo.get(effectiveRepoFilter) ?? 0})`
                      : `${gt("All repos")} (${activeRepoCounts.total})`
                  }
                  accessibilityLabel={gt("Repository")}
                  active={effectiveRepoFilter !== ""}
                  actions={[
                    {
                      id: "__all__",
                      title: `${gt("All repos")} (${activeRepoCounts.total})`,
                      state: effectiveRepoFilter === "" ? "on" : "off",
                    },
                    ...snapshot.repos.map((repo) => ({
                      id: JSON.stringify(repo),
                      title: `${repo} (${activeRepoCounts.byRepo.get(repo) ?? 0})`,
                      state: effectiveRepoFilter === repo ? ("on" as const) : ("off" as const),
                    })),
                  ]}
                  onSelect={(id) => {
                    showFirstResult();
                    if (id === "__all__") {
                      setRepoFilter("");
                      return;
                    }
                    const matched = snapshot.repos.find((repo) => JSON.stringify(repo) === id);
                    if (matched !== undefined) setRepoFilter(matched);
                  }}
                />
              </View>
              {effectiveRepoFilter !== "" ? (
                <Pressable
                  testID="taskboard-repo-filter-clear"
                  accessibilityRole="button"
                  accessibilityLabel={gt("All repos")}
                  hitSlop={6}
                  className="h-8 w-8 items-center justify-center active:opacity-75"
                  onPress={() => {
                    setRepoFilter("");
                    showFirstResult();
                  }}
                >
                  <SymbolView
                    name="xmark.circle.fill"
                    size={18}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <Pressable
            testID="taskboard-done-button"
            accessibilityRole="button"
            accessibilityLabel={gt("Done ({count})", { count: summary.done })}
            onPress={() => setDoneModalEnvKey(activeEnvKey)}
            hitSlop={6}
            className="ms-auto min-h-8 shrink-0 flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-1 active:opacity-75"
          >
            <SymbolView
              name="checkmark.circle"
              size={13}
              tintColorClassName="accent-adaptive-emerald-700-300"
            />
            <Text className="text-xs font-t3-medium tabular-nums text-foreground">
              {gt("Done ({count})", { count: summary.done })}
            </Text>
          </Pressable>
        </View>
      </View>
    ) : null;

  return (
    <View testID="taskboard-screen" className="flex-1 bg-screen">
      <AppBar
        title={gt("Taskboard")}
        subtitle={subtitle}
        onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined}
        search={
          activeTarget
            ? {
                value: searchText,
                onChangeText: (text) => {
                  setSearchText(text);
                  showFirstResult();
                },
                placeholder: gt("Search tasks…"),
                accessibilityLabel: gt("Search tasks"),
              }
            : undefined
        }
        menus={
          environmentMenuItems.length > 0
            ? [
                {
                  title: gt("Switch environment"),
                  icon: "server.rack",
                  items: environmentMenuItems,
                },
              ]
            : undefined
        }
        refresh={
          activeTarget
            ? {
                accessibilityLabel: gt("Refresh taskboard"),
                disabled: isInitialLoading || isRefreshing,
                onPress: handleRefresh,
              }
            : undefined
        }
        hideBottomBorder
      />

      <ScreenScrollViewSurface value="bg-screen">
        <ScreenContent surface="screen">
          {filters}
          {isInitialLoading ? (
            <View
              testID="taskboard-loading"
              className="flex-1 items-center justify-center gap-3 px-6 py-12"
            >
              <AppActivityIndicator />
              <Text className="text-sm text-foreground-muted">{gt("Loading taskboard…")}</Text>
            </View>
          ) : (
            <ScreenScrollView
              ref={taskList}
              contentInsetAdjustmentBehavior="automatic"
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              className="flex-1"
              contentContainerClassName="gap-3.5 px-4 pt-3"
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 16 }}
              refreshControl={
                activeTarget ? (
                  <RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />
                ) : undefined
              }
            >
              {environmentOptions.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {environmentOptions.map((option) => {
                    const selected =
                      activeTarget !== null &&
                      option.kind === activeTarget.kind &&
                      option.environmentId === activeTarget.environmentId &&
                      option.hostEnvironmentId === activeTarget.hostEnvironmentId;
                    const key = `${option.kind}:${option.hostEnvironmentId ?? ""}:${option.environmentId}`;
                    return (
                      <Pressable
                        key={key}
                        testID={`taskboard-env-pill-${option.environmentId}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => selectEnvironmentOption(option)}
                        className={cn(
                          "rounded-full border px-3 py-1.5 active:opacity-75",
                          selected ? "border-primary bg-primary" : "border-border-subtle bg-card",
                        )}
                      >
                        <Text
                          numberOfLines={1}
                          className={cn(
                            "max-w-[180px] text-xs font-t3-medium",
                            selected ? "text-primary-foreground" : "text-foreground-secondary",
                          )}
                        >
                          {option.kind === "peer"
                            ? gt("{label} (Linked)", { label: option.label })
                            : option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {activeTarget === null ? (
                <View testID="taskboard-no-environment">
                  <EmptyState
                    variant="card"
                    title={gt("No environments connected")}
                    detail={gt("Connect to an environment to view and manage its taskboard.")}
                    actionLabel={gt("Environments")}
                    onAction={() => navigation.navigate("SettingsEnvironments")}
                  />
                </View>
              ) : snapshotError !== null && snapshot === null ? (
                <View testID="taskboard-error">
                  <EmptyState
                    variant="card"
                    title={gt("Could not load taskboard")}
                    detail={snapshotError}
                    actionLabel={gt("Retry")}
                    onAction={handleRefresh}
                  />
                </View>
              ) : (
                <>
                  {snapshotError !== null ? <ErrorBanner message={snapshotError} /> : null}

                  {permissions.isReadOnly ? (
                    <View testID="taskboard-readonly-notice">
                      <Notice
                        message={gt(
                          "Read-only linked environment. Viewing tasks and timelines only.",
                        )}
                        icon="info.circle"
                      />
                    </View>
                  ) : permissions.isPeerTarget ? (
                    <Notice
                      message={gt(
                        "Linked environment via {host}. Direct connection is required to start threads or delete tasks.",
                        { host: activeTarget.hostLabel ?? "" },
                      )}
                      icon="info.circle"
                    />
                  ) : null}

                  <TaskboardOverviewStrip summary={summary} />

                  {activeTab === "todo" ? (
                    <View className="gap-1.5">
                      <View className="flex-row items-center gap-2">
                        <View className="min-w-0 flex-1">
                          <TextInput
                            testID="taskboard-quick-entry-input"
                            value={quickInput}
                            onChangeText={(text) => {
                              setQuickInput(text);
                              if (quickError) setQuickError(null);
                            }}
                            editable={permissions.canCreate && !quickSubmitting}
                            placeholder={
                              permissions.canCreate
                                ? gt("Quick add: @repo Title…")
                                : gt("Read-only environment")
                            }
                            accessibilityLabel={gt("Quick add task")}
                            returnKeyType="done"
                            onSubmitEditing={() => void handleQuickCreate()}
                            className="min-h-11 rounded-xl px-3.5 py-2 text-sm"
                          />
                        </View>
                        <View testID="taskboard-quick-entry-submit">
                          <Button
                            size="compact"
                            tone="primary"
                            icon="plus"
                            label={gt("Add")}
                            loading={quickSubmitting}
                            disabled={
                              !permissions.canCreate || quickSubmitting || !quickInput.trim()
                            }
                            onPress={() => void handleQuickCreate()}
                          />
                        </View>
                      </View>
                      {quickError ? <ErrorBanner message={quickError} /> : null}
                    </View>
                  ) : null}

                  {visibleTasks.length === 0 ? (
                    <View testID="taskboard-empty">
                      <EmptyState
                        variant="card"
                        title={
                          searchText.trim() || effectiveRepoFilter
                            ? gt("No matching tasks")
                            : activeTab === "todo"
                              ? gt("No to-do tasks")
                              : activeTab === "doing"
                                ? gt("Nothing in progress")
                                : gt("No parked tasks")
                        }
                        detail={
                          searchText.trim() || effectiveRepoFilter
                            ? gt("Try clearing the search query or repository filter.")
                            : activeTab === "todo"
                              ? gt("Add a task above with an optional @repo prefix.")
                              : activeTab === "doing"
                                ? gt("Start a task from To do to see active work here.")
                                : gt("Tasks paused with a reason will appear here.")
                        }
                      />
                    </View>
                  ) : (
                    <View className="gap-3">
                      {visibleTasks.map((task) => (
                        <TaskboardCard
                          key={task.id}
                          task={task}
                          environmentId={activeTarget.environmentId}
                          nowMs={nowMs}
                          isLaunching={launchingTaskId === task.id}
                          canLaunch={permissions.canLaunch}
                          readOnly={permissions.isReadOnly}
                          onOpen={openDetailModal}
                          onLaunch={(selectedTask) => void handleLaunchTask(selectedTask)}
                          onNavigateThread={handleNavigateThread}
                        />
                      ))}
                    </View>
                  )}
                </>
              )}
            </ScreenScrollView>
          )}
        </ScreenContent>
      </ScreenScrollViewSurface>

      {rpcEnvironmentId ? (
        <>
          <TaskboardDetailModal
            taskId={detailTaskId}
            environmentId={rpcEnvironmentId}
            targetEnvironmentId={targetEnvironmentId}
            permissions={permissions}
            nowMs={nowMs}
            launchingTaskId={launchingTaskId}
            onClose={closeDetailModal}
            onOpenTask={openDetailModal}
            onLaunch={(task, events, links) => void handleLaunchTask(task, events, links)}
            onNavigateThread={handleNavigateThread}
          />
          <TaskboardDoneModal
            visible={doneModalOpen}
            environmentId={rpcEnvironmentId}
            targetEnvironmentId={targetEnvironmentId}
            readOnly={permissions.isReadOnly}
            tasks={tasks}
            nowMs={nowMs}
            onClose={() => setDoneModalEnvKey(null)}
            onOpenTask={(taskId) => {
              setDoneModalEnvKey(null);
              openDetailModal(taskId);
            }}
          />
        </>
      ) : null}
    </View>
  );
}
