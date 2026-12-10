import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  type TaskboardActiveStatus,
  type TaskboardEvent,
  type TaskboardSnapshot,
  type TaskboardTask,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, T, useGT, Var } from "gt-react";
import { CheckCircle2Icon, KanbanSquareIcon, NetworkIcon, SearchIcon, XIcon } from "lucide-react";
import { lazy, Suspense, useContext, useEffect, useRef, useState, type DragEvent } from "react";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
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
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { useDebouncedValue } from "~/state/queries";
import { TaskboardColumn } from "./TaskboardColumn";
import { TaskboardDetailDrawer } from "./TaskboardDetailDrawer";
import { TaskboardDoneDrawer } from "./TaskboardDoneDrawer";
import { TaskboardOverviewStrip } from "./TaskboardOverviewStrip";
import type { BoardViewMode } from "./boardSearch";
import { computeColumnReorder, parseQuickEntryInput } from "./taskboard.logic";
import { taskboardEnvironment, useDefaultTaskboardEnvironmentId } from "./taskboardAtoms";
import { useLaunchTaskThread, useNavigateToTaskThread } from "./useLaunchTaskThread";

const LazyCanvasWorkspace = lazy(() =>
  import("../canvas/CanvasWorkspace").then((mod) => ({ default: mod.CanvasWorkspace })),
);

const EMPTY_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<TaskboardSnapshot>()).pipe(
  Atom.withLabel("web-taskboard:page-empty-snapshot"),
);

const ACTIVE_COLUMNS: ReadonlyArray<typeof TaskboardActiveStatus.Type> = [
  "todo",
  "doing",
  "parked",
];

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

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const activeEnvironmentId =
    selectedEnvironmentId !== null &&
    (connectedIds.length === 0 || connectedIds.includes(selectedEnvironmentId))
      ? selectedEnvironmentId
      : defaultEnvironmentId;

  const snapshotResult = useAtomValue(
    activeEnvironmentId === null
      ? EMPTY_SNAPSHOT_ATOM
      : taskboardEnvironment.snapshot(activeEnvironmentId),
  );
  const snapshot = AsyncResult.getOrElse(snapshotResult, () => null);
  const isLoading = activeEnvironmentId !== null && AsyncResult.isInitial(snapshotResult);

  const [searchText, setSearchText] = useState("");
  const debouncedSearch = useDebouncedValue(searchText, 160);
  const [repoFilter, setRepoFilter] = useState("");
  const [mobileColumn, setMobileColumn] = useState<typeof TaskboardActiveStatus.Type>("todo");
  const [detailTaskId, setDetailTaskId] = useState<number | null>(null);
  const [doneDrawerOpen, setDoneDrawerOpen] = useState(false);

  const effectiveDetailTaskId =
    detailTaskId ?? (activeView === "board" && search.taskId !== undefined ? search.taskId : null);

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

  const { launchTaskThread, launchingTaskId } = useLaunchTaskThread();
  const navigateToThread = useNavigateToTaskThread(activeEnvironmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- global keyboard shortcuts (/, n, Escape) scoped to the mounted board page
  useEffect(() => {
    if (activeView !== "board") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") {
        if (effectiveDetailTaskId !== null) {
          handleCloseDetailDrawer();
          return;
        }
        if (doneDrawerOpen) {
          setDoneDrawerOpen(false);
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
  }, [activeView, doneDrawerOpen, effectiveDetailTaskId, handleCloseDetailDrawer, searchText]);

  const allTasks = snapshot?.tasks ?? [];
  const queryNeedle = debouncedSearch.trim().toLowerCase();
  const filterByQueryAndRepo = (task: TaskboardTask) => {
    if (repoFilter && task.repo !== repoFilter) return false;
    if (!queryNeedle) return true;
    return (
      task.title.toLowerCase().includes(queryNeedle) ||
      task.description.toLowerCase().includes(queryNeedle) ||
      task.repo.toLowerCase().includes(queryNeedle)
    );
  };

  const tasksByStatus = {
    todo: allTasks
      .filter((task) => task.status === "todo" && filterByQueryAndRepo(task))
      .toSorted((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    doing: allTasks
      .filter((task) => task.status === "doing" && filterByQueryAndRepo(task))
      .toSorted((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    parked: allTasks
      .filter((task) => task.status === "parked" && filterByQueryAndRepo(task))
      .toSorted((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    done: allTasks
      .filter((task) => task.status === "done")
      .toSorted((a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt)),
  };

  const handleQuickCreate = async (raw: string): Promise<boolean> => {
    if (!activeEnvironmentId) return false;
    const parsed = parseQuickEntryInput(raw, repoFilter);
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
        environmentId: activeEnvironmentId,
        input: {
          title: parsed.title,
          ...(parsed.repo ? { repo: parsed.repo } : {}),
          status: "todo",
          actor: "user",
          envId: activeEnvironmentId,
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

  const handleLaunch = async (task: TaskboardTask, events: ReadonlyArray<TaskboardEvent> = []) => {
    if (!activeEnvironmentId) return;
    await launchTaskThread(activeEnvironmentId, task, events);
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
    const rawId = Number(event.dataTransfer.getData("text/plain"));
    const movingId = draggingTaskId ?? (Number.isInteger(rawId) && rawId > 0 ? rawId : null);
    const beforeId = dropTargetStatus === targetStatus ? dropBeforeTaskId : null;
    clearDragState();
    if (!activeEnvironmentId || movingId === null) return;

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
        environmentId: activeEnvironmentId,
        input: {
          id: movingId,
          status: targetStatus,
          orderedIds,
          actor: "user",
          envId: activeEnvironmentId,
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

  const environmentOptions = connectedIds.map((envId) => ({
    environmentId: envId,
    label: environments.find((env) => env.environmentId === envId)?.label ?? envId,
  }));
  const activeEnvironmentLabel =
    environmentOptions.find((option) => option.environmentId === activeEnvironmentId)?.label ?? "";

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
            {environmentOptions.length > 1 && activeEnvironmentId ? (
              <Select
                value={activeEnvironmentId}
                onValueChange={(value) => {
                  if (!value) return;
                  setSelectedEnvironmentId(EnvironmentId.make(value));
                  setRepoFilter("");
                  setDetailTaskId(null);
                  setDoneDrawerOpen(false);
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={gt("Environment")}
                  className="w-auto min-w-32 max-w-44"
                >
                  <SelectValue>{activeEnvironmentLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {environmentOptions.map((option) => (
                    <SelectItem key={option.environmentId} value={option.environmentId}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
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
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center text-muted-foreground">
                <Spinner className="size-5" />
              </div>
            }
          >
            <LazyCanvasWorkspace
              environmentId={activeEnvironmentId}
              initialCanvasId={search.canvasId}
              onOpenLinkedTask={handleOpenTaskFromCanvas}
            />
          </Suspense>
        ) : (
          <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer width="expanded" className="min-h-full max-w-7xl gap-4">
              {/* Filter & Search Bar */}
              <div className="flex flex-wrap items-center gap-2">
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
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="sm"
                      variant={repoFilter === "" ? "secondary" : "ghost-muted"}
                      onClick={() => setRepoFilter("")}
                    >
                      <T>All repos</T>
                    </Button>
                    {snapshot.repos.map((repo) => (
                      <Button
                        key={repo}
                        size="sm"
                        variant={repoFilter === repo ? "secondary" : "ghost-muted"}
                        onClick={() => setRepoFilter(repoFilter === repo ? "" : repo)}
                        className="max-w-40"
                      >
                        <span className="truncate">{repo}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>

              {activeEnvironmentId !== null && !isLoading ? (
                <TaskboardOverviewStrip tasks={allTasks} />
              ) : null}

              {/* Narrow-screen 3-tab switcher */}
              <div
                role="tablist"
                aria-label={gt("Taskboard columns")}
                className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/60 p-1 lg:hidden"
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

              {activeEnvironmentId === null ? (
                <div className="rounded-lg border border-dashed border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
                  <T>Connect to an environment to view its taskboard.</T>
                </div>
              ) : isLoading ? (
                <div className="flex items-center justify-center py-16 text-muted-foreground">
                  <Spinner className="size-5" />
                </div>
              ) : (
                <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
                  {ACTIVE_COLUMNS.map((status) => (
                    <div key={status} className={cn(mobileColumn !== status && "max-lg:hidden")}>
                      <TaskboardColumn
                        status={status}
                        tasks={tasksByStatus[status]}
                        environmentId={activeEnvironmentId}
                        nowMs={nowMs}
                        draggingTaskId={draggingTaskId}
                        dropTargetStatus={dropTargetStatus}
                        dropBeforeTaskId={dropBeforeTaskId}
                        launchingTaskId={launchingTaskId}
                        {...(status === "todo" ? { quickEntryRef } : {})}
                        {...(status === "todo" ? { onQuickCreate: handleQuickCreate } : {})}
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

        {activeEnvironmentId !== null && effectiveDetailTaskId !== null ? (
          <TaskboardDetailDrawer
            environmentId={activeEnvironmentId}
            taskId={effectiveDetailTaskId}
            projects={projects}
            nowMs={nowMs}
            launchingTaskId={launchingTaskId}
            onClose={handleCloseDetailDrawer}
            onLaunch={(task, events) => void handleLaunch(task, events)}
            onNavigateThread={navigateToThread}
          />
        ) : null}

        {activeEnvironmentId !== null && doneDrawerOpen ? (
          <TaskboardDoneDrawer
            environmentId={activeEnvironmentId}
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
