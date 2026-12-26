import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardEvent,
  TaskboardLinkedTask,
  TaskboardSnapshot,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, useGT, useMessages } from "gt-react-native";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { Notice } from "../../components/ui/Notice";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView, ScreenScrollViewSurface } from "../../components/ui/ScreenScrollView";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useProjects, useThreadShells } from "../../state/entities";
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
import { resolveEnvironmentSwipeDirection } from "../home/environment-swipe";
import { linkedThreadRouteParams } from "../threads/linkedThreadRoute";
import { TaskboardDetailModal } from "./TaskboardDetailModal";
import { TaskboardDoneModal } from "./TaskboardDoneModal";
import { TaskboardListRow } from "./TaskboardListRow";
import { TaskboardQuickCreateModal } from "./TaskboardQuickCreateModal";
import {
  buildTaskRelayPrompt,
  indexTaskThreads,
  taskWaitingForUser,
  buildTaskThreadTitle,
  computeTaskboardSummary,
  mergeTaskboardEnvironmentOptions,
  parseMobileQuickEntry,
  resolveActiveTaskboardEnvironment,
  resolveTargetProjectForTask,
  type TaskboardEnvironmentOption,
} from "@t3tools/client-runtime/taskboard";
import { useTaskWorkspace } from "./useTaskWorkspace";
import {
  buildMobileTaskboardSections,
  computeActiveRepoCounts,
  reconcileTaskboardManualRefresh,
  resolveMobileTaskboardPermissions,
  selectVisibleDirectEnvironments,
  stepTaskboardEnvironmentOption,
  taskboardEnvironmentOptionKey,
  type MobileTaskRowEntry,
  type TaskboardFilterTab,
  type TaskboardManualRefreshState,
  type TaskboardSectionKey,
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
    setComposerDraftText(
      draftId,
      buildTaskRelayPrompt(input.task, input.events, { links: input.links ?? [] }),
    );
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

export function TaskboardScreen({
  route,
  headerTrailing,
  bottomClearance,
  scrollerRef,
}: StaticScreenProps<TaskboardParams | undefined> & {
  readonly headerTrailing?: ReactNode;
  /** Set where a bar floats over the board: how far above the edge its content has to end. */
  readonly bottomClearance?: number;
  readonly scrollerRef?: Ref<{ readonly toTop: () => void }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const resolve = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const bottomInset = bottomClearance ?? insets.bottom;
  const barOverlap = useBarOverlap();
  const taskList = useRef<ScrollViewInstance>(null);
  useImperativeHandle(
    scrollerRef,
    () => ({ toTop: () => taskList.current?.scrollTo({ y: 0, animated: true }) }),
    [],
  );
  const showFirstResult = () => taskList.current?.scrollTo({ y: 0, animated: false });
  const registry = useContext(RegistryContext);
  const nowMs = useNowMinuteMs();
  const projects = useProjects();
  const threadShells = useThreadShells();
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

  const activeEnvKey = activeTarget ? taskboardEnvironmentOptionKey(activeTarget) : "";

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

  const [activeFilter, setActiveFilter] = useState<TaskboardFilterTab>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [repoFilter, setRepoFilter] = useState("");
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [launchingTaskId, setLaunchingTaskId] = useState<number | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Record<TaskboardSectionKey, boolean>>({
    attention: false,
    doing: false,
    todo: false,
    parked: true,
  });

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
    setCreateModalOpen(false);
    setDetailSelection(null);
    setDoneModalEnvKey(null);
  };

  const latestEnvKeyRef = useRef(activeEnvKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep swipe cursor synced with committed environment key outside render
  useLayoutEffect(() => {
    latestEnvKeyRef.current = activeEnvKey;
  }, [activeEnvKey]);

  const environmentSwipeEnabled =
    environmentOptions.length >= 2 &&
    !searchOpen &&
    searchText.trim().length === 0 &&
    !createModalOpen &&
    !doneModalOpen &&
    detailTaskId === null;
  const panOffsetX = useSharedValue(0);
  const environmentSwipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: panOffsetX.get() }],
  }));
  const commitEnvironmentSwipe = useEffectEvent((direction: 1 | -1) => {
    const nextOption = stepTaskboardEnvironmentOption(
      environmentOptions,
      latestEnvKeyRef.current,
      direction,
    );
    if (!nextOption) return;
    latestEnvKeyRef.current = taskboardEnvironmentOptionKey(nextOption);
    selectEnvironmentOption(nextOption);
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

  const threadShellById = indexTaskThreads(threadShells);
  const workspaceOf = useTaskWorkspace(threadShellById, activeTarget?.environmentId);

  const sections = buildMobileTaskboardSections(tasks, {
    repoFilter: effectiveRepoFilter,
    searchQuery: searchText,
    nowMs,
    lookupThreadShell: (threadId) => {
      const shell = threadShellById.get(threadId);
      if (!shell) return null;
      return taskWaitingForUser(shell) ||
        (activeTarget?.kind === "direct" && shell.environmentId === activeTarget.environmentId)
        ? shell
        : null;
    },
    resolve,
  });

  const effectiveFilter: TaskboardFilterTab =
    activeFilter === "attention" && sections.counts.attention === 0 ? "all" : activeFilter;

  const handleQuickCreate = async (rawInput: string, defaultRepo: string): Promise<boolean> => {
    if (!rpcEnvironmentId || !permissions.canCreate || quickSubmitting) return false;
    setQuickError(null);
    const parsed = parseMobileQuickEntry(rawInput, defaultRepo);
    if (!parsed.ok) {
      setQuickError(gt`Task title cannot be empty`);
      return false;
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
    if (requestSeq !== quickCreateSeqRef.current) return false;
    setQuickSubmitting(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setQuickError(
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg`Failed to create task`),
        );
      }
      return false;
    }
    return true;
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
        gt`Could not start task thread`,
        prepared.reason === "no_project"
          ? gt`No project is available in this environment.`
          : (prepared.message ?? gt`Failed to prepare draft thread.`),
      );
      return;
    }
    closeDetailModal();
    navigation.dispatch(StackActions.push("Thread", { draft: prepared.draft }));
  };

  const repoMenuItems: AppBarMenuItem[] =
    snapshot && snapshot.repos.length > 0
      ? [
          {
            id: "__all__",
            title: `${gt`All repos`} (${activeRepoCounts.total})`,
            selected: effectiveRepoFilter === "",
            onPress: () => {
              setRepoFilter("");
              taskList.current?.scrollTo({ y: 0, animated: false });
            },
          },
          ...snapshot.repos.map((repo) => ({
            id: JSON.stringify(repo),
            title: `${repo} (${activeRepoCounts.byRepo.get(repo) ?? 0})`,
            selected: effectiveRepoFilter === repo,
            onPress: () => {
              setRepoFilter(repo);
              taskList.current?.scrollTo({ y: 0, animated: false });
            },
          })),
        ]
      : [];

  const appBarMenus: ReadonlyArray<AppBarMenu> | undefined =
    activeTarget && snapshot && snapshot.repos.length > 0
      ? [
          {
            title: gt`Filter by repository`,
            icon: effectiveRepoFilter
              ? "line.3.horizontal.decrease.circle.fill"
              : "line.3.horizontal.decrease.circle",
            items: repoMenuItems,
          },
        ]
      : undefined;

  const appBarActions: ReadonlyArray<AppBarAction> | undefined =
    activeTarget && snapshot
      ? [
          {
            accessibilityLabel: gt`Done (${{ count: summary.done }})`,
            icon: "checkmark.circle",
            onPress: () => setDoneModalEnvKey(activeEnvKey),
          },
        ]
      : undefined;

  const filterChips: ReadonlyArray<{
    readonly value: TaskboardFilterTab;
    readonly label: string;
    readonly dot?: boolean;
  }> = [
    { value: "all", label: gt`All ${{ count: sections.counts.all }}` },
    ...(sections.counts.attention > 0
      ? [
          {
            value: "attention" as const,
            label: gt`Needs you ${{ count: sections.counts.attention }}`,
            dot: true,
          },
        ]
      : []),
    { value: "doing", label: gt`In progress ${{ count: sections.counts.doing }}` },
    { value: "todo", label: gt`To do ${{ count: sections.counts.todo }}` },
    { value: "parked", label: gt`Parked ${{ count: sections.counts.parked }}` },
  ];

  const toggleSection = (key: TaskboardSectionKey) => {
    setCollapsedSections((current) => ({ ...current, [key]: !current[key] }));
  };

  const renderSection = (
    key: TaskboardSectionKey,
    title: string,
    entries: ReadonlyArray<MobileTaskRowEntry>,
    isAttention: boolean,
  ) => {
    if (entries.length === 0 || !activeTarget) return null;
    const isCollapsed = effectiveFilter === "all" && collapsedSections[key];
    return (
      <View key={key} testID={`taskboard-section-${key}`} className="gap-1.5">
        <Pressable
          testID={`taskboard-section-toggle-${key}`}
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityState={{ expanded: !isCollapsed }}
          onPress={() => toggleSection(key)}
          className="flex-row items-center justify-between px-0.5 py-0.5 active:opacity-70"
        >
          <View className="flex-row items-center gap-1.5">
            <SymbolView
              name={isCollapsed ? "chevron.right" : "chevron.down"}
              size={12}
              tintColorClassName={isAttention ? "accent-warning-foreground" : "accent-icon-muted"}
            />
            <Text
              className={cn(
                "text-xs font-t3-semibold",
                isAttention ? "text-warning-foreground" : "text-foreground-secondary",
              )}
            >
              {title}
            </Text>
          </View>
          <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
            {entries.length}
          </Text>
        </Pressable>

        {isCollapsed ? null : (
          <View
            className={cn(
              "overflow-hidden rounded-2xl border",
              isAttention ? "border-warning-border bg-warning" : "border-border-subtle bg-card",
            )}
          >
            {entries.map((entry, index) => (
              <TaskboardListRow
                key={entry.task.id}
                task={entry.task}
                workspace={workspaceOf(entry.task)}
                live={entry.live}
                environmentId={
                  threadShellById.get(entry.task.currentThreadId.trim())?.environmentId ??
                  activeTarget.environmentId
                }
                nowMs={nowMs}
                isLaunching={launchingTaskId === entry.task.id}
                permissions={permissions}
                showTopDivider={index > 0}
                onOpen={openDetailModal}
                onLaunch={(selectedTask) => void handleLaunchTask(selectedTask)}
                onNavigateThread={handleNavigateThread}
              />
            ))}
          </View>
        )}
      </View>
    );
  };

  const renderedSections =
    effectiveFilter === "all"
      ? [
          renderSection("attention", gt`Needs you`, sections.attention, true),
          renderSection("doing", gt`In progress`, sections.doing, false),
          renderSection("todo", gt`To do`, sections.todo, false),
          renderSection("parked", gt`Parked`, sections.parked, false),
        ].filter(Boolean)
      : effectiveFilter === "attention"
        ? [renderSection("attention", gt`Needs you`, sections.attention, true)].filter(Boolean)
        : effectiveFilter === "doing"
          ? [renderSection("doing", gt`In progress`, sections.doing, false)].filter(Boolean)
          : effectiveFilter === "todo"
            ? [renderSection("todo", gt`To do`, sections.todo, false)].filter(Boolean)
            : [renderSection("parked", gt`Parked`, sections.parked, false)].filter(Boolean);

  const headerControls =
    activeTarget && snapshot && !isInitialLoading ? (
      <View
        className="w-full max-w-[720px] self-center gap-2 border-b border-border-subtle pb-2.5 pt-1"
        style={{ marginTop: barOverlap }}
      >
        {environmentOptions.length > 1 ? (
          <View className="flex-row items-center gap-2 px-4">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, alignItems: "center" }}
              className="min-w-0 flex-1"
            >
              {environmentOptions.map((option) => {
                const selected =
                  option.kind === activeTarget.kind &&
                  option.environmentId === activeTarget.environmentId &&
                  option.hostEnvironmentId === activeTarget.hostEnvironmentId;
                const key = taskboardEnvironmentOptionKey(option);
                return (
                  <Pressable
                    key={key}
                    testID={`taskboard-env-pill-${option.environmentId}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => selectEnvironmentOption(option)}
                    className={cn(
                      "rounded-full border px-3 py-1 active:opacity-75",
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
                        ? gt`${{ label: option.label }} (Linked)`
                        : option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Text className="shrink-0 text-[11px] text-foreground-tertiary">
              {gt`Swipe to switch`}
            </Text>
          </View>
        ) : null}

        <ScrollView
          testID="taskboard-filter-row"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 6, paddingHorizontal: 16, alignItems: "center" }}
        >
          {filterChips.map((chip) => {
            const active = effectiveFilter === chip.value;
            return (
              <Pressable
                key={chip.value}
                testID={`taskboard-filter-${chip.value}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setActiveFilter(chip.value);
                  showFirstResult();
                }}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-75",
                  active ? "bg-foreground" : "bg-subtle",
                )}
              >
                {chip.dot ? (
                  <View className="h-1.5 w-1.5 rounded-full bg-warning-foreground" />
                ) : null}
                <Text
                  numberOfLines={1}
                  className={cn(
                    "text-xs tabular-nums",
                    active
                      ? "font-t3-semibold text-screen"
                      : "font-t3-medium text-foreground-muted",
                  )}
                >
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}

          {effectiveRepoFilter !== "" ? (
            <Pressable
              testID="taskboard-repo-filter-clear"
              accessibilityRole="button"
              accessibilityLabel={gt`Clear repository filter ${{ repo: effectiveRepoFilter }}`}
              onPress={() => {
                setRepoFilter("");
                showFirstResult();
              }}
              className="flex-row items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1.5 active:opacity-75"
            >
              <Text
                numberOfLines={1}
                className="max-w-[120px] text-xs font-t3-medium text-primary-text"
              >
                {effectiveRepoFilter}
              </Text>
              <SymbolView name="xmark" size={11} tintColorClassName="accent-primary" />
            </Pressable>
          ) : null}
        </ScrollView>
      </View>
    ) : null;

  return (
    <View testID="taskboard-screen" className="flex-1 bg-screen">
      <AppBar
        title={gt`Taskboard`}
        titleContent={
          activeTarget && snapshot && !isInitialLoading ? (
            <View className="flex-row items-center gap-2">
              <Text textRole="title" numberOfLines={1} className="shrink text-header-foreground">
                {gt`Taskboard`}
              </Text>
              <View
                testID="taskboard-active-count-badge"
                className="min-w-5 items-center justify-center rounded-full bg-subtle px-1.5 py-0.5"
              >
                <Text className="text-[11px] font-t3-semibold tabular-nums text-foreground-muted">
                  {sections.counts.all}
                </Text>
              </View>
            </View>
          ) : undefined
        }
        onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined}
        search={
          activeTarget
            ? {
                value: searchText,
                onOpen: () => setSearchOpen(true),
                onClose: () => setSearchOpen(false),
                onChangeText: (text) => {
                  setSearchText(text);
                  showFirstResult();
                },
                placeholder: gt`Search tasks…`,
                accessibilityLabel: gt`Search tasks`,
              }
            : undefined
        }
        menus={appBarMenus}
        actions={appBarActions}
        refresh={
          activeTarget
            ? {
                accessibilityLabel: gt`Refresh taskboard`,
                disabled: isInitialLoading || isRefreshing,
                onPress: handleRefresh,
              }
            : undefined
        }
        trailing={headerTrailing}
        hideBottomBorder
      />

      <ScreenScrollViewSurface value="bg-screen">
        <ScreenContent surface="screen">
          {headerControls}
          {isInitialLoading ? (
            <View
              testID="taskboard-loading"
              className="flex-1 items-center justify-center gap-3 px-6 py-12"
            >
              <AppActivityIndicator />
              <Text className="text-sm text-foreground-muted">{gt`Loading taskboard…`}</Text>
            </View>
          ) : (
            <GestureDetector gesture={environmentSwipeGesture}>
              <Animated.View style={[{ flex: 1 }, environmentSwipeStyle]}>
                <ScreenScrollView
                  ref={taskList}
                  contentInsetAdjustmentBehavior="automatic"
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  className="flex-1"
                  contentContainerClassName="gap-3.5 px-4 pt-3"
                  contentContainerStyle={{
                    paddingBottom: Math.max(bottomInset, 20) + (permissions.canCreate ? 76 : 16),
                  }}
                  refreshControl={
                    activeTarget ? (
                      <RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />
                    ) : undefined
                  }
                >
                  {activeTarget === null ? (
                    <View testID="taskboard-no-environment">
                      <EmptyState
                        variant="card"
                        title={gt`No environments connected`}
                        detail={gt`Connect to an environment to view and manage its taskboard.`}
                        actionLabel={gt`Environments`}
                        onAction={() => navigation.navigate("SettingsEnvironments")}
                      />
                    </View>
                  ) : snapshotError !== null && snapshot === null ? (
                    <View testID="taskboard-error">
                      <EmptyState
                        variant="card"
                        title={gt`Could not load taskboard`}
                        detail={snapshotError}
                        actionLabel={gt`Retry`}
                        onAction={handleRefresh}
                      />
                    </View>
                  ) : (
                    <>
                      {snapshotError !== null ? <ErrorBanner message={snapshotError} /> : null}

                      {permissions.isReadOnly ? (
                        <View testID="taskboard-readonly-notice">
                          <Notice
                            message={gt`Read-only linked environment. Viewing tasks and timelines only.`}
                            icon="info.circle"
                          />
                        </View>
                      ) : permissions.isPeerTarget ? (
                        <Notice
                          message={gt`Linked environment via ${{ host: activeTarget.hostLabel ?? "" }}. Direct connection is required to start threads or delete tasks.`}
                          icon="info.circle"
                        />
                      ) : null}

                      {renderedSections.length === 0 ? (
                        <View testID="taskboard-empty">
                          <EmptyState
                            variant="card"
                            title={
                              searchText.trim() || effectiveRepoFilter
                                ? gt`No matching tasks`
                                : effectiveFilter === "todo"
                                  ? gt`No to-do tasks`
                                  : effectiveFilter === "doing"
                                    ? gt`Nothing in progress`
                                    : effectiveFilter === "parked"
                                      ? gt`No parked tasks`
                                      : effectiveFilter === "attention"
                                        ? gt`Nothing waiting on you`
                                        : gt`No active tasks`
                            }
                            detail={
                              searchText.trim() || effectiveRepoFilter
                                ? gt`Try clearing the search query or repository filter.`
                                : effectiveFilter === "todo"
                                  ? gt`Tap New to add a task with an optional #repo prefix.`
                                  : effectiveFilter === "doing"
                                    ? gt`Start a task from To do to see active work here.`
                                    : effectiveFilter === "parked"
                                      ? gt`Tasks paused with a reason will appear here.`
                                      : effectiveFilter === "attention"
                                        ? gt`Tasks needing approval, stalled, or blocked will appear here.`
                                        : gt`Tap New to add your first task.`
                            }
                          />
                        </View>
                      ) : (
                        renderedSections
                      )}
                    </>
                  )}
                </ScreenScrollView>
              </Animated.View>
            </GestureDetector>
          )}
        </ScreenContent>
      </ScreenScrollViewSurface>

      {activeTarget !== null && snapshot !== null && !isInitialLoading && permissions.canCreate ? (
        <View
          testID="taskboard-fab"
          style={{
            position: "absolute",
            right: 16,
            bottom: Math.max(bottomInset, 16) + 8,
          }}
        >
          <FloatingActionButton
            icon="plus"
            label={gt({ context: "taskboard action" })`New`}
            onPress={() => {
              setQuickError(null);
              setCreateModalOpen(true);
            }}
          />
        </View>
      ) : null}

      {rpcEnvironmentId ? (
        <>
          <TaskboardQuickCreateModal
            visible={createModalOpen && permissions.canCreate}
            repos={snapshot?.repos ?? []}
            defaultRepo={effectiveRepoFilter}
            submitting={quickSubmitting}
            error={quickError}
            onClearError={() => setQuickError(null)}
            onClose={() => {
              setQuickError(null);
              setCreateModalOpen(false);
            }}
            onSubmit={handleQuickCreate}
          />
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
