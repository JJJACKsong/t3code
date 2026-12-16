import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { SessionTaskTree } from "@t3tools/client-runtime/taskboard";
import type {
  EnvironmentId,
  TaskboardStatus,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, BotIcon, CheckIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import { TaskboardQuickCloseDialog } from "./TaskboardQuickCloseDialog";
import { useSessionTaskTree } from "./useSessionTaskTree";

interface ThreadTaskboardCapsuleProps {
  readonly activeThreadEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly activeThreadTitle: string;
  readonly activeProject?: EnvironmentProject | null | undefined;
  readonly visiblePullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
  readonly gitStatusCwd?: string | null | undefined;
}

function statusDotClassName(status: TaskboardStatus): string {
  switch (status) {
    case "doing":
      return "bg-primary";
    case "parked":
      return "bg-warning";
    case "done":
      return "bg-success";
    case "todo":
      return "bg-muted-foreground/70";
  }
}

function taskStatusLabel(status: TaskboardStatus, gt: ReturnType<typeof useGT>): string {
  switch (status) {
    case "doing":
      return gt("In progress");
    case "parked":
      return gt("Parked");
    case "done":
      return gt("Done");
    case "todo":
      return gt("To do");
  }
}

export function ThreadTaskboardCapsule({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  activeProject,
  visiblePullRequests = [],
  gitStatusCwd = null,
}: ThreadTaskboardCapsuleProps) {
  const taskTree = useSessionTaskTree({
    environmentId: activeThreadEnvironmentId,
    threadId: activeThreadId,
  });
  const allProjects = useProjects();
  const threadShell = useQuietThreadShell(
    scopeThreadRef(activeThreadEnvironmentId, activeThreadId),
  );

  if (taskTree.sessionTasks.length === 0) return null;

  const envProjects = allProjects.filter(
    (project) => project.environmentId === activeThreadEnvironmentId,
  );
  const resolvedProject =
    activeProject !== undefined
      ? activeProject
      : (envProjects.find((project) => project.id === threadShell?.projectId) ?? null);

  return (
    <ThreadTaskboardCapsuleContent
      key={`${activeThreadEnvironmentId}:${activeThreadId}`}
      activeThreadEnvironmentId={activeThreadEnvironmentId}
      activeThreadId={activeThreadId}
      activeThreadTitle={activeThreadTitle}
      activeProject={resolvedProject}
      projects={envProjects}
      taskTree={taskTree}
      visiblePullRequests={visiblePullRequests}
      gitStatusCwd={gitStatusCwd}
    />
  );
}

function ThreadTaskboardCapsuleContent({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  activeProject,
  projects,
  taskTree,
  visiblePullRequests,
  gitStatusCwd,
}: {
  readonly activeThreadEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly activeThreadTitle: string;
  readonly activeProject: EnvironmentProject | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly taskTree: SessionTaskTree;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();

  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [closingTaskId, setClosingTaskId] = useState<number | null>(null);

  const sessionTasks = taskTree.sessionTasks;
  const primaryTask =
    (selectedTaskId !== null
      ? sessionTasks.find((candidate) => candidate.id === selectedTaskId)
      : undefined) ?? sessionTasks[0]!;
  const extraCount = sessionTasks.length - 1;
  const isMultiTask = sessionTasks.length > 1;
  const openTasks = sessionTasks.filter((candidate) => candidate.status !== "done");
  const closingTask =
    closingTaskId !== null
      ? (sessionTasks.find((candidate) => candidate.id === closingTaskId) ?? null)
      : null;

  const handleNavigateBoard = (taskId: number) => {
    void navigate({
      to: "/board",
      search: {
        env: activeThreadEnvironmentId,
        taskId,
      },
    });
  };

  const handleOpenCloseForPrimary = () => {
    const target = primaryTask.status !== "done" ? primaryTask : (openTasks[0] ?? null);
    if (!target) return;
    setClosingTaskId(target.id);
  };

  const agentBadge =
    taskTree.activeAgentCount > 0 || taskTree.attentionCount > 0 ? (
      <span
        data-slot="capsule-agent-badge"
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-2xs font-medium tabular-nums",
          taskTree.attentionCount > 0
            ? "bg-warning/15 text-warning-foreground"
            : "bg-info/15 text-info",
        )}
      >
        <BotIcon aria-hidden className="size-2.5 shrink-0" />
        <span>
          {taskTree.activeAgentCount > 0 ? taskTree.activeAgentCount : taskTree.attentionCount}
        </span>
      </span>
    ) : null;

  const triggerPillBody = (
    <>
      <span
        aria-hidden
        className={cn("size-2 shrink-0 rounded-full", statusDotClassName(primaryTask.status))}
      />
      <span className="shrink-0 font-mono text-2xs font-medium text-muted-foreground tabular-nums">
        #{primaryTask.id}
      </span>
      <span className="min-w-0 truncate text-xs font-medium text-foreground">
        {primaryTask.title}
      </span>
      {extraCount > 0 ? (
        <span className="shrink-0 rounded bg-background/80 px-1 py-px font-mono text-2xs font-medium text-muted-foreground tabular-nums">
          +{extraCount}
        </span>
      ) : null}
      {agentBadge}
      {isMultiTask ? (
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      ) : null}
    </>
  );

  return (
    <>
      <div
        data-slot="thread-taskboard-capsule"
        className={cn(
          "flex h-6 min-w-0 max-w-72 shrink-0 items-center gap-1 rounded-full border border-border/80 bg-muted/50 py-0.5 pl-2 text-xs [-webkit-app-region:no-drag]",
          openTasks.length === 0 ? "pr-2" : "pr-0.5",
        )}
      >
        {isMultiTask ? (
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <Tooltip>
              <TooltipTrigger
                render={
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt(
                          "Task #{id} and {count, plural, =1 {1 more task} other {{count} more tasks}}",
                          { id: primaryTask.id, count: extraCount },
                        )}
                        className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-full text-left outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      />
                    }
                  />
                }
              >
                {triggerPillBody}
              </TooltipTrigger>
              <TooltipPopup side="bottom">
                <div className="flex max-w-64 flex-col gap-0.5">
                  <span className="font-medium">
                    #{primaryTask.id} {primaryTask.title}
                  </span>
                  <span className="text-muted-foreground">
                    {taskStatusLabel(primaryTask.status, gt)} ·{" "}
                    {gt("{count} tasks in this thread", { count: sessionTasks.length })}
                  </span>
                </div>
              </TooltipPopup>
            </Tooltip>
            <PopoverPopup align="start" padding="compact" width="md" className="w-80">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between px-1.5 pb-1 text-2xs font-medium text-muted-foreground">
                  <span>
                    <T>Session tasks</T>
                  </span>
                  <span className="tabular-nums">{sessionTasks.length}</span>
                </div>
                <ul className="m-0 flex max-h-60 list-none flex-col gap-0.5 overflow-y-auto p-0">
                  {sessionTasks.map((task) => {
                    const group = taskTree.mainTasks.find(
                      (candidate) => candidate.taskId === task.id,
                    );
                    const activeForTask =
                      group?.agents.filter((agent) => agent.isActive).length ?? 0;
                    const isSelected = task.id === primaryTask.id;
                    return (
                      <li
                        key={task.id}
                        className={cn(
                          "flex items-center gap-1 rounded-lg px-1.5 py-1 transition-colors",
                          isSelected ? "bg-accent/70" : "hover:bg-accent/40",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTaskId(task.id);
                            setMenuOpen(false);
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "size-2 shrink-0 rounded-full",
                              statusDotClassName(task.status),
                            )}
                          />
                          <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                            #{task.id}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                            {task.title}
                          </span>
                          {activeForTask > 0 ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-info/15 px-1.5 py-px text-3xs font-medium text-info tabular-nums">
                              <BotIcon aria-hidden className="size-2.5" />
                              {activeForTask}
                            </span>
                          ) : null}
                        </button>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={gt("Open task #{id} in Taskboard", { id: task.id })}
                                onClick={() => {
                                  setMenuOpen(false);
                                  handleNavigateBoard(task.id);
                                }}
                              />
                            }
                          >
                            <ArrowUpRightIcon aria-hidden className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipPopup side="top">{gt("Open in Taskboard")}</TooltipPopup>
                        </Tooltip>
                        {task.status !== "done" ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  type="button"
                                  size="icon-xs"
                                  variant="ghost-muted"
                                  aria-label={gt("Close task #{id}", { id: task.id })}
                                  onClick={() => {
                                    setMenuOpen(false);
                                    setClosingTaskId(task.id);
                                  }}
                                />
                              }
                            >
                              <CheckIcon aria-hidden className="size-3.5" />
                            </TooltipTrigger>
                            <TooltipPopup side="top">
                              <T context="thread taskboard capsule">Close</T>
                            </TooltipPopup>
                          </Tooltip>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </PopoverPopup>
          </Popover>
        ) : (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={() => handleNavigateBoard(primaryTask.id)}
                  aria-label={gt("Open task #{id} in Taskboard", { id: primaryTask.id })}
                  className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-full text-left outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                />
              }
            >
              {triggerPillBody}
            </TooltipTrigger>
            <TooltipPopup side="bottom">
              <div className="flex max-w-64 flex-col gap-0.5">
                <span className="font-medium">
                  #{primaryTask.id} {primaryTask.title}
                </span>
                <span className="text-muted-foreground">
                  {taskStatusLabel(primaryTask.status, gt)} · {gt("Open in Taskboard")}
                  {taskTree.activeAgentCount > 0 ? (
                    <>
                      {" · "}
                      <T>
                        <Var>{taskTree.activeAgentCount}</Var> running
                      </T>
                    </>
                  ) : null}
                </span>
              </div>
            </TooltipPopup>
          </Tooltip>
        )}

        {openTasks.length > 0 ? (
          <Button
            type="button"
            size="micro"
            variant="ghost-muted"
            onClick={handleOpenCloseForPrimary}
          >
            <CheckIcon aria-hidden />
            <span>
              <T context="thread taskboard capsule">Close</T>
            </span>
          </Button>
        ) : null}
      </div>

      <TaskboardQuickCloseDialog
        open={closingTask !== null}
        onOpenChange={(open) => {
          if (!open) setClosingTaskId(null);
        }}
        environmentId={activeThreadEnvironmentId}
        threadId={activeThreadId}
        threadTitle={activeThreadTitle}
        task={closingTask}
        closeableTasks={openTasks}
        onSelectTask={(nextId) => setClosingTaskId(nextId)}
        visiblePullRequests={visiblePullRequests}
        gitStatusCwd={gitStatusCwd}
        activeProject={activeProject}
        projects={projects}
        taskTree={taskTree}
      />
    </>
  );
}
