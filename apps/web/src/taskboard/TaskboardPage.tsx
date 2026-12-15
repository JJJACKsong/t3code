import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type TaskboardActiveStatus,
  type TaskboardEvent,
  type TaskboardSnapshot,
  type TaskboardTask,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, T, useGT, Var } from "gt-react";
import {
  CheckCircle2Icon,
  FolderGit2Icon,
  KanbanSquareIcon,
  NetworkIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { m } from "~/i18n/messages";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { peerLinkListsAtom, usePeerLinkHosts } from "~/state/peerLinks";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { TaskboardColumn } from "./TaskboardColumn";
import { TaskboardDetailDrawer } from "./TaskboardDetailDrawer";
import { TaskboardDoneDrawer } from "./TaskboardDoneDrawer";
import { TaskboardOverviewStrip } from "./TaskboardOverviewStrip";
import type { BoardViewMode } from "./boardSearch";
import {
  computeColumnReorder,
  mergeTaskboardEnvironmentOptions,
  matchesTaskboardSearch,
  parseQuickEntryInput,
  resolveActiveTaskboardEnvironment,
} from "./taskboard.logic";
import { taskboardEnvironment, useDefaultTaskboardEnvironmentId } from "./taskboardAtoms";
import { TaskboardSendToAgentDialog } from "./TaskboardSendToAgentDialog";
import { useNavigateToTaskThread } from "./useLaunchTaskThread";

const LazyCanvasWorkspace = lazy(() =>
  import("../canvas/CanvasWorkspace").then((mod) => ({ default: mod.CanvasWorkspace })),
);

import { canvasEnvironment } from "../canvas/canvasAtoms";
import type { CanvasSnapshot } from "@t3tools/contracts";
const emptyCanvas = Atom.make(AsyncResult.initial<CanvasSnapshot>());
const EMPTY_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<TaskboardSnapshot>()).pipe(
  Atom.withLabel("web-taskboard:page-empty-snapshot"),
);

const ACTIVE_COLUMNS: ReadonlyArray<typeof TaskboardActiveStatus.Type> = [
  "todo",
  "doing",
  "parked",
];

const ALL_REPOS_VALUE = "__all__";

export function TaskboardPage() {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const navigate = useNavigate({ from: "/board" });
  const search = useSearch({ from: "/_chat/board" });
  const activeView: BoardViewMode = search.view === "canvas" ? "canvas" : "board";
  const nowIso = useNowMinute();
  const parsedNow = Date.parse(nowIso);
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : 0;
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const defaultEnvironmentId = useDefaultTaskboardEnvironmentId();
  const peerHosts = usePeerLinkHosts();
  const peerHostIds = peerHosts.map((host) => host.environmentId);
  const peerLinkLists = useAtomValue(peerLinkListsAtom(environmentIdsKey(peerHostIds)));
  const peerListsLoading =
    peerHosts.length > 0 && peerLinkLists.some((result) => AsyncResult.isInitial(result));

  const environmentOptions = mergeTaskboardEnvironmentOptions({
    directEnvironments: connectedIds.map((envId) => ({
      environmentId: envId,
      label: environments.find((env) => env.environmentId === envId)?.label ?? envId,
    })),
    peerHosts: peerHosts.map((host, index) => {
      const listResult = peerLinkLists[index];
      return {
        hostEnvironmentId: host.environmentId,
        hostLabel: host.label,
        links: listResult?._tag === "Success" ? listResult.value.links : [],
      };
    }),
  });

  const activeResolution = resolveActiveTaskboardEnvironment({
    options: environmentOptions,
    requestedEnv: search.env,
    requestedVia: search.via,
    defaultEnvironmentId,
    peerListsLoading,
  });
  const activeTarget = activeResolution.option;
  const isResolvingEnv = activeResolution.status === "resolving";
  const rpcEnvironmentId = activeTarget
    ? activeTarget.kind === "peer"
      ? activeTarget.hostEnvironmentId
      : activeTarget.environmentId
    : null;
  const targetEnvironmentId =
    activeTarget?.kind === "peer" ? activeTarget.environmentId : undefined;
  const isPeerTarget = activeTarget?.kind === "peer";
  const isReadOnly = activeTarget?.readOnly === true;
  const canReorder = activeTarget?.supportsReorderAndDelete === true;
  const canLaunch = activeTarget?.kind === "direct";
  const activeEnvKey = activeTarget
    ? `${activeTarget.kind}:${activeTarget.hostEnvironmentId ?? ""}:${activeTarget.environmentId}`
    : "";

  const directSnapshotResult = useAtomValue(
    activeTarget?.kind === "direct"
      ? taskboardEnvironment.snapshot(activeTarget.environmentId)
      : EMPTY_SNAPSHOT_ATOM,
  );
  const peerListQuery = useEnvironmentQuery(
    activeTarget?.kind === "peer"
      ? taskboardEnvironment.list({
          environmentId: activeTarget.hostEnvironmentId,
          input: { targetEnvironmentId: activeTarget.environmentId },
        })
      : null,
  );
  const snapshot =
    activeTarget?.kind === "peer"
      ? peerListQuery.data
      : AsyncResult.getOrElse(directSnapshotResult, () => null);
  const isLoading =
    isResolvingEnv ||
    (activeTarget?.kind === "peer"
      ? peerListQuery.data === null && peerListQuery.error === null
      : activeTarget !== null && AsyncResult.isInitial(directSnapshotResult));

  const [searchText, setSearchText] = useState("");
  const debouncedSearch = useDebouncedValue(searchText, 160);
  const [repoFilter, setRepoFilter] = useState("");
  const [mobileColumn, setMobileColumn] = useState<typeof TaskboardActiveStatus.Type>("todo");
  const [detailSelection, setDetailSelection] = useState<{
    readonly envKey: string;
    readonly taskId: number;
  } | null>(null);
  const [doneDrawerSelection, setDoneDrawerSelection] = useState<string | null>(null);
  const detailTaskId = detailSelection?.envKey === activeEnvKey ? detailSelection.taskId : null;
  const doneDrawerOpen = activeEnvKey.length > 0 && doneDrawerSelection === activeEnvKey;
  const setDetailTaskId = (taskId: number | null) => {
    setDetailSelection(taskId === null || !activeEnvKey ? null : { envKey: activeEnvKey, taskId });
  };
  const setDoneDrawerOpen = (open: boolean) => {
    setDoneDrawerSelection(open && activeEnvKey ? activeEnvKey : null);
  };

  const canUseSearchTaskId =
    activeView === "board" &&
    search.taskId !== undefined &&
    activeTarget !== null &&
    (search.env === undefined || activeTarget.environmentId === search.env);
  const effectiveDetailTaskId = detailTaskId ?? (canUseSearchTaskId ? search.taskId! : null);

  const handleViewChange = (nextView: BoardViewMode) => {
    if (nextView === activeView) return;
    void navigate({
      search: (prev) => {
        const { taskId: _taskId, ...rest } = prev;
        return { ...rest, view: nextView };
      },
    });
  };

  const handleOpenTaskFromCanvas = (taskId: number) => {
    setDetailTaskId(taskId);
    void navigate({
      search: (prev) => ({ ...prev, view: "board", taskId }),
    });
  };

  const handleCloseDetailDrawer = () => {
    setDetailTaskId(null);
    if (search.taskId !== undefined) {
      void navigate({
        search: (prev) => {
          const { taskId: _taskId, ...rest } = prev;
          return rest;
        },
        replace: true,
      });
    }
  };

  const [draggingTaskId, setDraggingTaskId] = useState<number | null>(null);
  const [dropTargetStatus, setDropTargetStatus] = useState<
    typeof TaskboardActiveStatus.Type | null
  >(null);
  const [dropBeforeTaskId, setDropBeforeTaskId] = useState<number | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const quickEntryRef = useRef<HTMLInputElement | null>(null);

  const [sendTarget, setSendTarget] = useState<{
    envKey: string;
    task: TaskboardTask;
    events: readonly TaskboardEvent[];
  } | null>(null);
  const sending = sendTarget?.envKey === activeEnvKey ? sendTarget : null;
  const navigateToThread = useNavigateToTaskThread(
    activeTarget?.environmentId ?? null,
    activeTarget?.kind === "peer" ? activeTarget.hostEnvironmentId : null,
  );

  const onEscapeCloseDetail = useEffectEvent(() => {
    handleCloseDetailDrawer();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- global keyboard shortcuts (/, n, Escape) scoped to the mounted board page
  useEffect(() => {
    if (activeView !== "board" || sending) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") {
        if (effectiveDetailTaskId !== null) {
          onEscapeCloseDetail();
          return;
        }
        if (doneDrawerOpen) {
          setDoneDrawerSelection(null);
          return;
        }
        if (searchText.length > 0) {
          setSearchText("");
          return;
        }
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      if (isEditableFocused(event.target)) return;
      if (event.key === "/") {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        setMobileColumn("todo");
        quickEntryRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sending, activeView, doneDrawerOpen, effectiveDetailTaskId, searchText]);

  const canvasResult = useAtomValue(
    activeTarget?.kind === "direct"
      ? canvasEnvironment.snapshot(activeTarget.environmentId)
      : emptyCanvas,
  );
  const canvases = AsyncResult.getOrElse(canvasResult, () => null)?.canvases ?? [];
  const canvasTitleById = new Map(canvases.map((c) => [c.id, c.title]));
  const handleOpenCanvas = (canvasId: number) => {
    if (activeTarget?.kind !== "direct") return;
    setDetailTaskId(null);
    setDoneDrawerOpen(false);
    setSendTarget(null);
    void navigate({
      search: ({ taskId: _id, ...rest }) => ({ ...rest, view: "canvas", canvasId }),
    });
  };
  const handleQuickAction = async (id: number, status: "done" | "parked" | "todo") => {
    if (activeTarget?.kind !== "direct" || isReadOnly) return;
    const environmentId = activeTarget.environmentId;
    const input = { id, actor: "user" as const, envId: environmentId };
    const options = { label: "taskboard:quick-action", reportFailure: false, reportDefect: true };
    const result =
      status === "parked"
        ? await runAtomCommand(
            registry,
            taskboardEnvironment.park,
            { environmentId, input },
            options,
          )
        : await runAtomCommand(
            registry,
            taskboardEnvironment.update,
            { environmentId, input: { ...input, status } },
            options,
          );
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result))
        toastManager.add({ type: "error", title: gt("Task update failed") });
      return;
    }
    toastManager.add({
      type: "success",
      title:
        status === "done"
          ? gt("Task marked done")
          : status === "parked"
            ? gt("Task parked")
            : gt("Task resumed"),
    });
  };
  const allTasks = snapshot?.tasks ?? [];
  const effectiveRepoFilter =
    repoFilter && snapshot && snapshot.repos.includes(repoFilter) ? repoFilter : "";
  const activeRepoCounts = new Map<string, number>();
  let activeTotalCount = 0;
  const queryNeedle = debouncedSearch.trim().toLowerCase();
  const todoTasks: TaskboardTask[] = [];
  const doingTasks: TaskboardTask[] = [];
  const parkedTasks: TaskboardTask[] = [];
  const doneTasks: TaskboardTask[] = [];
  const overviewTasks: TaskboardTask[] = [];
  if (activeView === "board") {
    for (const task of allTasks) {
      const matchesRepo = !effectiveRepoFilter || task.repo === effectiveRepoFilter;
      if (matchesRepo) overviewTasks.push(task);
      if (task.status === "done") {
        if (matchesRepo) doneTasks.push(task);
        continue;
      }
      activeTotalCount += 1;
      if (task.repo) {
        activeRepoCounts.set(task.repo, (activeRepoCounts.get(task.repo) ?? 0) + 1);
      }
      if (!matchesRepo) continue;
      if (queryNeedle && !matchesTaskboardSearch(task, queryNeedle)) continue;
      if (task.status === "todo") todoTasks.push(task);
      else if (task.status === "doing") doingTasks.push(task);
      else if (task.status === "parked") parkedTasks.push(task);
    }
    const compareActive = (a: TaskboardTask, b: TaskboardTask) =>
      a.sortOrder - b.sortOrder || a.id - b.id;
    todoTasks.sort(compareActive);
    doingTasks.sort(compareActive);
    parkedTasks.sort(compareActive);
    doneTasks.sort((a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt));
  }
  const tasksByStatus = {
    todo: todoTasks,
    doing: doingTasks,
    parked: parkedTasks,
    done: doneTasks,
  };

  const handleQuickCreate = async (raw: string): Promise<boolean> => {
    if (!rpcEnvironmentId || isReadOnly) return false;
    const parsed = parseQuickEntryInput(raw, effectiveRepoFilter);
    if (!parsed.ok) {
      toastManager.add({
        type: "error",
        title: m(msg("Task title cannot be empty")),
      });
      return false;
    }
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
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            m(msg("Failed to create task")),
        });
      }
      return false;
    }
    return true;
  };

  const handleLaunch = (task: TaskboardTask, events: ReadonlyArray<TaskboardEvent> = []) => {
    if (!activeTarget || activeTarget.kind !== "direct") return;
    setSendTarget({ envKey: activeEnvKey, task, events });
  };

  const clearDragState = () => {
    setDraggingTaskId(null);
    setDropTargetStatus(null);
    setDropBeforeTaskId(null);
  };

  const handleDragStartCard = (taskId: number, event: DragEvent<HTMLElement>) => {
    setDraggingTaskId(taskId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(taskId));
  };

  const handleDragOverCard = (
    status: typeof TaskboardActiveStatus.Type,
    taskId: number,
    event: DragEvent<HTMLElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (dropTargetStatus !== status) setDropTargetStatus(status);
    if (dropBeforeTaskId !== taskId) setDropBeforeTaskId(taskId);
  };

  const handleDragOverColumn = (
    status: typeof TaskboardActiveStatus.Type,
    event: DragEvent<HTMLElement>,
  ) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTargetStatus !== status) setDropTargetStatus(status);
    if (event.target === event.currentTarget && dropBeforeTaskId !== null) {
      setDropBeforeTaskId(null);
    }
  };

  const handleDragLeaveColumn = (
    status: typeof TaskboardActiveStatus.Type,
    event: DragEvent<HTMLElement>,
  ) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    if (dropTargetStatus === status) {
      setDropTargetStatus(null);
      setDropBeforeTaskId(null);
    }
  };

  const handleDropColumn = async (
    targetStatus: typeof TaskboardActiveStatus.Type,
    event: DragEvent<HTMLElement>,
  ) => {
    event.preventDefault();
    if (!canReorder) {
      clearDragState();
      toastManager.add({
        type: "info",
        title: m(
          msg("Drag-and-drop reordering is only available on directly connected environments."),
        ),
      });
      return;
    }
    const rawId = Number(event.dataTransfer.getData("text/plain"));
    const movingId = draggingTaskId ?? (Number.isInteger(rawId) && rawId > 0 ? rawId : null);
    const beforeId = dropTargetStatus === targetStatus ? dropBeforeTaskId : null;
    clearDragState();
    if (!rpcEnvironmentId || movingId === null) return;

    const { orderedIds, changed } = computeColumnReorder({
      tasks: allTasks,
      movingTaskId: movingId,
      targetStatus,
      beforeTaskId: beforeId,
    });
    if (!changed) return;

    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.reorder,
      {
        environmentId: rpcEnvironmentId,
        input: {
          id: movingId,
          status: targetStatus,
          orderedIds,
          actor: "user",
          envId: rpcEnvironmentId,
        },
      },
      { label: "taskboard:reorder", reportFailure: false, reportDefect: true },
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          m(msg("Failed to reorder task")),
      });
    }
  };

  const handleSelectEnvironment = (nextEnvironmentId: string | null) => {
    if (!nextEnvironmentId) return;
    const nextOption = environmentOptions.find(
      (option) => option.environmentId === nextEnvironmentId,
    );
    if (!nextOption) return;
    setRepoFilter("");
    setDetailTaskId(null);
    setDoneDrawerOpen(false);
    clearDragState();
    void navigate({
      search: (prev) => {
        const { taskId: _taskId, via: _via, ...rest } = prev;
        return nextOption.kind === "peer"
          ? { ...rest, env: nextOption.environmentId, via: nextOption.hostEnvironmentId }
          : { ...rest, env: nextOption.environmentId };
      },
      replace: true,
    });
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader
          electron={isElectron}
          reserveNativeControls
          className="relative bg-background"
        >
          <WorkspaceBreadcrumb ariaLabel={gt("Board breadcrumb")}>
            <WorkspaceBreadcrumbItem current>
              <span className="inline-flex items-center gap-1.5">
                {activeView === "canvas" ? (
                  <NetworkIcon aria-hidden className="size-3.5 text-muted-foreground" />
                ) : (
                  <KanbanSquareIcon aria-hidden className="size-3.5 text-muted-foreground" />
                )}
                <h1 className="truncate max-sm:hidden">
                  {activeView === "canvas" ? (
                    <T context="page title, thinking canvas">Thinking Canvas</T>
                  ) : (
                    <T context="page title, taskboard">Taskboard</T>
                  )}
                </h1>
              </span>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>

          <ToggleGroup
            aria-label={gt("Board workspace mode")}
            variant="segmented"
            value={[activeView]}
            onValueChange={(next) => {
              const selected = next[0];
              if (selected === "board" || selected === "canvas") {
                handleViewChange(selected);
              }
            }}
            className="[-webkit-app-region:no-drag]"
          >
            <Toggle value="board">
              <KanbanSquareIcon aria-hidden className="size-3.5" />
              <span>
                <T context="board view switcher">Taskboard</T>
              </span>
            </Toggle>
            <Toggle value="canvas">
              <NetworkIcon aria-hidden className="size-3.5" />
              <span>
                <T context="board view switcher">Canvas</T>
              </span>
            </Toggle>
          </ToggleGroup>

          <div className="min-w-0 flex-1" />

          <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
            {(environmentOptions.length > 1 || isPeerTarget) && activeTarget ? (
              <Select value={activeTarget.environmentId} onValueChange={handleSelectEnvironment}>
                <SelectTrigger
                  size="sm"
                  aria-label={gt("Environment")}
                  className="w-auto min-w-32 max-w-60"
                >
                  <SelectValue>
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <span className="truncate">{activeTarget.label}</span>
                      {activeTarget.kind === "peer" ? (
                        <Badge variant="secondary" size="sm">
                          <T>Paired</T>
                        </Badge>
                      ) : null}
                      {activeTarget.readOnly ? (
                        <Badge variant="warning" size="sm">
                          <T>Read-only</T>
                        </Badge>
                      ) : null}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {environmentOptions.map((option) => (
                    <SelectItem key={option.environmentId} value={option.environmentId}>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="truncate">{option.label}</span>
                        {option.kind === "peer" ? (
                          <Badge variant="secondary" size="sm">
                            <T>Paired</T>
                          </Badge>
                        ) : null}
                        {option.readOnly ? (
                          <Badge variant="warning" size="sm">
                            <T>Read-only</T>
                          </Badge>
                        ) : null}
                        {option.linkStatus === "unreachable" ? (
                          <Badge variant="error" size="sm">
                            <T>Offline</T>
                          </Badge>
                        ) : null}
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}

            {activeView === "board" && isPeerTarget ? (
              <Button
                size="sm"
                variant="outline"
                disabled={peerListQuery.isPending}
                onClick={() => peerListQuery.refresh()}
                aria-label={gt("Refresh remote taskboard")}
              >
                <RefreshCwIcon
                  aria-hidden
                  className={cn(peerListQuery.isPending && "animate-spin")}
                />
                <span>
                  <T>Refresh</T>
                </span>
              </Button>
            ) : null}

            {activeView === "board" ? (
              <Button size="sm" variant="outline" onClick={() => setDoneDrawerOpen(true)}>
                <CheckCircle2Icon aria-hidden className="text-success-foreground" />
                <span className="tabular-nums">
                  <T>
                    Done (<Var>{tasksByStatus.done.length}</Var>)
                  </T>
                </span>
              </Button>
            ) : null}
          </div>
        </WorkspacePageHeader>

        {activeView === "canvas" ? (
          isPeerTarget ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="max-w-md rounded-lg border border-dashed border-border bg-card px-6 py-8 text-center text-sm text-muted-foreground">
                <T>Thinking Canvas requires a direct connection to this environment.</T>
              </div>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center text-muted-foreground">
                  <Spinner className="size-5" />
                </div>
              }
            >
              <LazyCanvasWorkspace
                environmentId={activeTarget?.environmentId ?? null}
                initialCanvasId={search.canvasId}
                onOpenLinkedTask={handleOpenTaskFromCanvas}
              />
            </Suspense>
          )
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <WorkspacePageContainer
              width="expanded"
              className="min-h-0 flex-1 max-w-[1600px] gap-4 overflow-hidden px-6 pt-4 pb-5 sm:px-8"
            >
              {/* Filter & Search Bar */}
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <div className="min-w-56 flex-1">
                  <InputGroup>
                    <InputGroupAddon>
                      <SearchIcon aria-hidden />
                    </InputGroupAddon>
                    <InputGroupInput
                      ref={searchInputRef}
                      type="text"
                      size="sm"
                      value={searchText}
                      onChange={(event) => setSearchText(event.target.value)}
                      placeholder={gt("Search tasks (/ to focus)…")}
                      aria-label={gt("Search tasks")}
                    />
                    {searchText ? (
                      <InputGroupAddon align="inline-end">
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt("Clear search")}
                          onClick={() => setSearchText("")}
                        >
                          <XIcon />
                        </Button>
                      </InputGroupAddon>
                    ) : null}
                  </InputGroup>
                </div>

                {snapshot && snapshot.repos.length > 0 ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Select
                      value={effectiveRepoFilter || ALL_REPOS_VALUE}
                      onValueChange={(next) => {
                        if (next === null || next === ALL_REPOS_VALUE) {
                          setRepoFilter("");
                        } else {
                          setRepoFilter(next);
                        }
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label={gt("Repository")}
                        className="w-auto min-w-36 max-w-56"
                      >
                        <SelectValue>
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <FolderGit2Icon
                              aria-hidden
                              className={cn(
                                "size-3.5 shrink-0",
                                effectiveRepoFilter ? "text-primary" : "text-muted-foreground",
                              )}
                            />
                            <span className="truncate">
                              {effectiveRepoFilter ? effectiveRepoFilter : <T>All repos</T>}
                            </span>
                            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                              {effectiveRepoFilter
                                ? (activeRepoCounts.get(effectiveRepoFilter) ?? 0)
                                : activeTotalCount}
                            </span>
                          </span>
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup
                        align="end"
                        alignItemWithTrigger={false}
                        className="max-h-72 min-w-48"
                      >
                        <SelectItem value={ALL_REPOS_VALUE}>
                          <span className="flex w-full min-w-0 items-center justify-between gap-3">
                            <span className="truncate">
                              <T>All repos</T>
                            </span>
                            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                              {activeTotalCount}
                            </span>
                          </span>
                        </SelectItem>
                        {snapshot.repos.map((repo) => (
                          <SelectItem key={repo} value={repo}>
                            <span className="flex w-full min-w-0 items-center justify-between gap-3">
                              <span className="inline-flex min-w-0 items-center gap-1.5">
                                <FolderGit2Icon
                                  aria-hidden
                                  className="size-3.5 shrink-0 text-muted-foreground"
                                />
                                <span className="truncate">{repo}</span>
                              </span>
                              <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                                {activeRepoCounts.get(repo) ?? 0}
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                    {effectiveRepoFilter ? (
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt("All repositories")}
                        onClick={() => setRepoFilter("")}
                      >
                        <XIcon />
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {activeTarget !== null && !isLoading ? (
                <TaskboardOverviewStrip
                  onOpenDone={() => setDoneDrawerOpen(true)}
                  tasks={overviewTasks}
                />
              ) : null}

              {/* Narrow-screen 3-tab switcher */}
              <div
                role="tablist"
                aria-label={gt("Taskboard columns")}
                className="grid shrink-0 grid-cols-3 gap-1 rounded-lg border border-border bg-muted/60 p-1 lg:hidden"
              >
                {ACTIVE_COLUMNS.map((status) => {
                  const selected = mobileColumn === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setMobileColumn(status)}
                      className={cn(
                        "inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors tabular-nums",
                        selected
                          ? "bg-background text-foreground shadow-xs/5"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span>
                        {status === "todo" ? (
                          <T>To do</T>
                        ) : status === "doing" ? (
                          <T>In progress</T>
                        ) : (
                          <T>Parked</T>
                        )}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {tasksByStatus[status].length}
                      </span>
                    </button>
                  );
                })}
              </div>

              {isLoading ? (
                <div className="flex flex-1 items-center justify-center py-16 text-muted-foreground">
                  <Spinner className="size-5" />
                </div>
              ) : activeTarget === null ? (
                <div className="rounded-lg border border-dashed border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
                  <T>Connect to an environment to view its taskboard.</T>
                </div>
              ) : isPeerTarget && peerListQuery.error && snapshot === null ? (
                <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-destructive/40 bg-card px-6 py-10 text-center">
                  <p className="text-sm text-foreground">{peerListQuery.error}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={peerListQuery.isPending}
                    onClick={() => peerListQuery.refresh()}
                  >
                    <RefreshCwIcon
                      aria-hidden
                      className={cn(peerListQuery.isPending && "animate-spin")}
                    />
                    <span>
                      <T>Retry</T>
                    </span>
                  </Button>
                </div>
              ) : (
                <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 gap-5 overflow-hidden lg:grid-cols-3">
                  {ACTIVE_COLUMNS.map((status) => (
                    <div
                      key={status}
                      className={cn(
                        "flex min-h-0 flex-col",
                        mobileColumn !== status && "max-lg:hidden",
                      )}
                    >
                      <TaskboardColumn
                        repos={snapshot?.repos ?? []}
                        canvasTitleById={canvasTitleById}
                        onOpenCanvas={handleOpenCanvas}
                        onQuickAction={handleQuickAction}
                        status={status}
                        tasks={tasksByStatus[status]}
                        environmentId={activeTarget.environmentId}
                        nowMs={nowMs}
                        draggingTaskId={draggingTaskId}
                        dropTargetStatus={dropTargetStatus}
                        dropBeforeTaskId={dropBeforeTaskId}
                        launchingTaskId={null}
                        canReorder={canReorder}
                        canLaunch={canLaunch}
                        readOnly={isReadOnly}
                        {...(status === "todo" ? { quickEntryRef } : {})}
                        {...(status === "todo" && !isReadOnly
                          ? { onQuickCreate: handleQuickCreate }
                          : {})}
                        onOpenTask={setDetailTaskId}
                        onLaunchTask={(task) => void handleLaunch(task)}
                        onNavigateThread={navigateToThread}
                        onDragStartCard={handleDragStartCard}
                        onDragOverCard={handleDragOverCard}
                        onDragOverColumn={handleDragOverColumn}
                        onDragLeaveColumn={handleDragLeaveColumn}
                        onDropColumn={(colStatus, event) => void handleDropColumn(colStatus, event)}
                        onDragEndCard={clearDragState}
                      />
                    </div>
                  ))}
                </div>
              )}
            </WorkspacePageContainer>
          </div>
        )}

        {rpcEnvironmentId !== null && effectiveDetailTaskId !== null ? (
          <TaskboardDetailDrawer
            availableRepos={snapshot?.repos ?? []}
            canvases={canvases}
            onOpenCanvas={handleOpenCanvas}
            environmentId={rpcEnvironmentId}
            targetEnvironmentId={targetEnvironmentId}
            readOnly={isReadOnly}
            isPeerTarget={isPeerTarget}
            taskId={effectiveDetailTaskId}
            projects={projects}
            nowMs={nowMs}
            launchingTaskId={null}
            onClose={handleCloseDetailDrawer}
            onLaunch={(task, events) => void handleLaunch(task, events)}
            onNavigateThread={navigateToThread}
          />
        ) : null}

        {sending && activeTarget?.kind === "direct" ? (
          <TaskboardSendToAgentDialog
            canvases={canvases}
            onOpenCanvas={handleOpenCanvas}
            environmentId={activeTarget.environmentId}
            task={sending.task}
            initialEvents={sending.events}
            onClose={() => setSendTarget(null)}
          />
        ) : null}
        {rpcEnvironmentId !== null && doneDrawerOpen ? (
          <TaskboardDoneDrawer
            environmentId={rpcEnvironmentId}
            targetEnvironmentId={targetEnvironmentId}
            readOnly={isReadOnly}
            tasks={tasksByStatus.done}
            nowMs={nowMs}
            onClose={() => setDoneDrawerOpen(false)}
            onOpenTask={(taskId) => {
              setDoneDrawerOpen(false);
              setDetailTaskId(taskId);
            }}
          />
        ) : null}
      </div>
    </SidebarInset>
  );
}
