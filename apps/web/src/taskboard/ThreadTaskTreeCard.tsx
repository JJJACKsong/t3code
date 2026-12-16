import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import type {
  SessionTaskTree,
  SessionTaskTreeAgentNode,
  SessionTaskTreeProject,
  SessionTaskTreeTaskAvailability,
  SessionTaskTreeTaskGroup,
} from "@t3tools/client-runtime/taskboard";
import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
  ServerProvider,
  TaskboardStatus,
  TaskboardTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderTreeIcon,
  GitBranchIcon,
  NetworkIcon,
} from "lucide-react";
import { useState } from "react";
import { AgentElapsed } from "~/components/chat/AgentElapsed";
import { SubagentTooltipContent } from "~/components/chat/SubagentTooltipContent";
import { useThreadDetailsDensity } from "~/components/chat/ThreadDetailsCard";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  ThreadRelationshipIcon,
  threadRelationshipStatusLabel,
} from "~/components/chat/ThreadRelationshipIcon";
import { ThreadHoverCardPopup } from "~/components/ThreadHoverCard";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  hasInstanceBadge,
  type ProviderInstanceEntry,
} from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { serverEnvironment } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";
import { TaskboardQuickCloseDialog } from "./TaskboardQuickCloseDialog";

function taskDotClassName(
  status: TaskboardStatus | null,
  availability: SessionTaskTreeTaskAvailability,
): string {
  if (availability === "removed" || status === null) {
    return "bg-muted-foreground/45";
  }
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

function availabilityLabel(
  availability: SessionTaskTreeTaskAvailability,
  gt: ReturnType<typeof useGT>,
): string | null {
  switch (availability) {
    case "active":
      return null;
    case "closed":
      return gt("Closed", { $context: "task tree availability badge" });
    case "reassigned":
      return gt("Reassigned", { $context: "task tree availability badge" });
    case "removed":
      return gt("Removed", { $context: "task tree availability badge" });
  }
}

function agentDisplayTitle(agent: SessionTaskTreeAgentNode, gt: ReturnType<typeof useGT>): string {
  const raw = agent.subagent.title ?? agent.childThread?.title ?? gt("Subagent");
  return formatSubagentDisplayTitle(raw);
}

function TaskTreeSubagentRow({
  agent,
  parentRef,
  parentThread,
  parentProject,
  providersByEnvironment,
  localProviders,
  anyInstanceBadge,
  providerEntries,
  showTaskBadge = false,
}: {
  readonly agent: SessionTaskTreeAgentNode;
  readonly parentRef: ScopedThreadRef;
  readonly parentThread: Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath"> | null;
  readonly parentProject: SessionTaskTreeProject | null;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly localProviders: ReadonlyArray<ServerProvider> | undefined;
  readonly anyInstanceBadge: boolean;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly showTaskBadge?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();

  const title = agentDisplayTitle(agent, gt);
  const remoteOpener = useLinkedThreadOpener(
    parentRef,
    agent.isRemote && agent.remoteChild !== null ? agent.remoteChild : undefined,
    title,
  );

  const timing = {
    status: agent.effectiveStatus,
    startedAt: agent.startedAt ? DateTime.formatIso(agent.startedAt) : null,
    completedAt: agent.completedAt ? DateTime.formatIso(agent.completedAt) : null,
  };
  const showElapsed = !agent.isError && deriveSubagentElapsedMs(timing, 0) !== null;

  const provider =
    agent.isRemote && agent.remoteChild
      ? providersByEnvironment
          .get(agent.remoteChild.environmentId)
          ?.find((entry) => entry.instanceId === agent.subagent.providerInstanceId)
      : localProviders?.find(
          (entry) =>
            entry.instanceId ===
            (agent.subagent.providerInstanceId ?? agent.childThread?.providerInstanceId),
        );
  const providerDriver = agent.isRemote
    ? provider?.driver
    : (agent.subagent.driver ?? provider?.driver);

  const openProps =
    agent.childThreadId !== null
      ? trigger((intent) => {
          openSideThread({
            threadRef: scopeThreadRef(parentRef.environmentId, agent.childThreadId!),
            panelRef: parentRef,
            intent,
            navigate: (targetRef) =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(targetRef),
              }),
          });
        })
      : remoteOpener
        ? trigger(remoteOpener.open, { panel: remoteOpener.mode === "linked" })
        : {};

  const hasSubMetadata =
    Boolean(agent.projectName) ||
    Boolean(agent.branch) ||
    Boolean(agent.worktreePath) ||
    (showTaskBadge && agent.boundTaskId !== null);

  return (
    <li className="group relative flex min-h-8 items-center rounded-lg">
      <Tooltip>
        <TooltipTrigger
          delay={200}
          render={
            <ThreadDetailsControl size="sm" variant="ghost" part="row" multiline {...openProps} />
          }
        >
          <ThreadRelationshipIcon
            driver={providerDriver}
            provider={provider}
            providerEntries={providerEntries}
            anyInstanceBadge={anyInstanceBadge}
            fallbackIcon={BotIcon}
            status={agent.effectiveStatus}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-left text-xs font-medium leading-4 text-foreground/85">
              {title}
            </span>
            {hasSubMetadata ? (
              <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs leading-3.5 text-muted-foreground">
                {showTaskBadge && agent.boundTaskId !== null ? (
                  <span className="shrink-0 font-mono tabular-nums">#{agent.boundTaskId}</span>
                ) : null}
                {agent.projectName ? <span className="truncate">{agent.projectName}</span> : null}
                {agent.branch ? (
                  <span className="inline-flex min-w-0 max-w-28 items-center gap-0.5 rounded bg-muted/70 px-1 py-px font-mono text-3xs text-foreground/75">
                    <GitBranchIcon aria-hidden className="size-2.5 shrink-0" />
                    <span className="truncate">{agent.branch}</span>
                  </span>
                ) : agent.worktreePath ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted/70 px-1 py-px text-3xs text-muted-foreground">
                    <FolderTreeIcon aria-hidden className="size-2.5 shrink-0" />
                    <span>
                      <T context="agent checkout badge">worktree</T>
                    </span>
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
          <span
            className={cn(
              "shrink-0 text-2xs tabular-nums",
              agent.isError ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {showElapsed ? (
              <AgentElapsed agent={timing} compact />
            ) : (
              threadRelationshipStatusLabel(agent.effectiveStatus, m)
            )}
          </span>
        </TooltipTrigger>
        <ThreadHoverCardPopup side="left">
          <SubagentTooltipContent
            title={title}
            model={agent.subagent.model}
            providerInstanceId={agent.subagent.providerInstanceId}
            origin={agent.subagent.origin}
            modelSelection={agent.subagent.modelSelection}
            provider={provider}
            providers={localProviders}
            driver={providerDriver}
            elapsed={<AgentElapsed agent={timing} />}
            status={agent.effectiveStatus}
            result={agent.subagent.result}
            progress={agent.subagent.progress}
            parentThread={parentThread ?? undefined}
            childThread={agent.childThread ?? undefined}
            parentProject={parentProject ?? undefined}
            childProject={agent.project ?? undefined}
          />
        </ThreadHoverCardPopup>
      </Tooltip>
    </li>
  );
}

function TaskGroupBlock({
  group,
  compact,
  parentRef,
  parentThread,
  parentProject,
  providersByEnvironment,
  localProviders,
  anyInstanceBadge,
  providerEntries,
  onOpenBoard,
  onQuickClose,
}: {
  readonly group: SessionTaskTreeTaskGroup;
  readonly compact: boolean;
  readonly parentRef: ScopedThreadRef;
  readonly parentThread: Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath"> | null;
  readonly parentProject: SessionTaskTreeProject | null;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly localProviders: ReadonlyArray<ServerProvider> | undefined;
  readonly anyInstanceBadge: boolean;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly onOpenBoard: (envId: EnvironmentId, taskId: number) => void;
  readonly onQuickClose: (task: TaskboardTask) => void;
}) {
  const gt = useGT();
  const { task } = group;
  const badge = availabilityLabel(group.availability, gt);
  const unresolvedBlockers = task?.linkSummary.unresolvedBlockerIds ?? [];
  const mutualIds = task?.linkSummary.mutualIds ?? [];
  const canNavigate = group.availability !== "removed";
  const canQuickClose = task !== null && task.status !== "done" && group.availability === "active";

  return (
    <div className="flex flex-col gap-0.5">
      <div className="group/task flex min-h-7 items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/[0.045] dark:hover:bg-white/[0.06]">
        <button
          type="button"
          disabled={!canNavigate}
          onClick={() => {
            if (canNavigate) onOpenBoard(group.taskEnvironmentId, group.taskId);
          }}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none",
            canNavigate
              ? "cursor-pointer focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              : "cursor-default",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              taskDotClassName(task?.status ?? null, group.availability),
            )}
          />
          <span className="shrink-0 font-mono text-2xs font-medium text-muted-foreground tabular-nums">
            #{group.taskId}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground/90">
            {task?.title ?? gt("Task #{id}", { id: group.taskId })}
          </span>
        </button>

        {badge ? (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
            {badge}
          </span>
        ) : null}

        {canQuickClose ? (
          <div className="opacity-70 transition-opacity group-hover/task:opacity-100">
            <Tooltip>
              <TooltipTrigger
                render={
                  <ThreadDetailsControl
                    size="icon-xs"
                    variant="ghost"
                    part="icon"
                    aria-label={gt("Close task #{id}", { id: group.taskId })}
                    onClick={() => onQuickClose(task)}
                  />
                }
              >
                <CheckIcon aria-hidden className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="left">
                <T context="thread taskboard capsule">Close</T>
              </TooltipPopup>
            </Tooltip>
          </div>
        ) : null}
      </div>

      {!compact && (unresolvedBlockers.length > 0 || mutualIds.length > 0) ? (
        <div className="flex flex-wrap items-center gap-1 px-2.5 pb-0.5">
          {unresolvedBlockers.length > 0 ? (
            <span className="inline-flex items-center rounded bg-warning/12 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground tabular-nums">
              {unresolvedBlockers.length === 1 ? (
                <T context="taskboard link">
                  Waiting on #<Var>{unresolvedBlockers[0]}</Var>
                </T>
              ) : (
                <T context="taskboard link">
                  Waiting on #<Var>{unresolvedBlockers[0]}</Var> +
                  <Var>{unresolvedBlockers.length - 1}</Var>
                </T>
              )}
            </span>
          ) : null}
          {mutualIds.length > 0 ? (
            <span className="inline-flex items-center rounded bg-primary/10 px-1.5 py-0.5 text-3xs font-medium text-primary tabular-nums">
              {mutualIds.length === 1 ? (
                <T context="taskboard link">
                  Mutual #<Var>{mutualIds[0]}</Var>
                </T>
              ) : (
                <T context="taskboard link">
                  Mutual #<Var>{mutualIds[0]}</Var> +<Var>{mutualIds.length - 1}</Var>
                </T>
              )}
            </span>
          ) : null}
        </div>
      ) : null}

      {group.agents.length > 0 ? (
        <ul className="m-0 ml-2.5 list-none border-l border-border/55 pl-1.5">
          {group.agents.map((agent) => (
            <TaskTreeSubagentRow
              key={agent.key}
              agent={agent}
              parentRef={parentRef}
              parentThread={parentThread}
              parentProject={parentProject}
              providersByEnvironment={providersByEnvironment}
              localProviders={localProviders}
              anyInstanceBadge={anyInstanceBadge}
              providerEntries={providerEntries}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export interface ThreadTaskTreeCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly density?: "full" | "compact" | "essential" | undefined;
  readonly taskTree: SessionTaskTree;
  readonly parentThread: Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath"> | null;
  readonly parentProject: SessionTaskTreeProject | null;
  readonly projects: ReadonlyArray<SessionTaskTreeProject>;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string | null;
}

export function ThreadTaskTreeCard({
  environmentId,
  threadId,
  threadTitle,
  density: densityProp,
  taskTree,
  parentThread,
  parentProject,
  projects,
  visiblePullRequests,
  gitStatusCwd,
}: ThreadTaskTreeCardProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const providersByEnvironment = useEnvironmentProviders();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const contextDensity = useThreadDetailsDensity();
  const density = densityProp ?? contextDensity;
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [closingTask, setClosingTask] = useState<TaskboardTask | null>(null);

  if (taskTree.isEmpty) {
    return null;
  }

  const parentRef = scopeThreadRef(environmentId, threadId);
  const localProviders = providersByEnvironment.get(environmentId);
  const derivedEntries = deriveProviderInstanceEntries(localProviders ?? []);
  const providerEntries = settings
    ? applyProviderInstanceSettings(derivedEntries, settings, parentThread?.projectId ?? null)
    : derivedEntries;
  const anyInstanceBadge = hasInstanceBadge(providerEntries);

  const openBoardTask = (envId: EnvironmentId, taskId: number) => {
    void navigate({
      to: "/board",
      search: {
        env: envId,
        taskId,
      },
    });
  };

  const compactMainTasks = taskTree.mainTasks.filter(
    (group) => group.availability === "active" || group.agents.length > 0,
  );
  const shownMainTasks = density === "compact" ? compactMainTasks : taskTree.mainTasks;

  return (
    <>
      <section aria-label={gt("AgentTeam task tree")} className="px-2 pt-2 pb-2">
        <div className="flex min-h-7 items-center justify-between gap-2 px-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <NetworkIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <h3 className="truncate text-2xs font-medium text-muted-foreground select-none">
              <T>AgentTeam task tree</T>
            </h3>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {taskTree.activeAgentCount > 0 ? (
              <span className="inline-flex items-center rounded-full bg-info/15 px-1.5 py-0.5 text-3xs font-medium text-info tabular-nums">
                <T>
                  <Var>{taskTree.activeAgentCount}</Var> running
                </T>
              </span>
            ) : null}
            {taskTree.attentionCount > 0 ? (
              <span className="inline-flex items-center rounded-full bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground tabular-nums">
                <T>
                  <Var>{taskTree.attentionCount}</Var> attention
                </T>
              </span>
            ) : null}
          </div>
        </div>

        {density === "essential" ? null : (
          <div
            data-thread-task-tree-list
            className={cn(
              "mt-1 flex flex-col gap-1.5 overflow-y-auto",
              density === "compact" ? "max-h-36" : "max-h-64",
            )}
          >
            {shownMainTasks.map((group) => (
              <TaskGroupBlock
                key={`${group.taskEnvironmentId}:${group.taskId}`}
                group={group}
                compact={density === "compact"}
                parentRef={parentRef}
                parentThread={parentThread}
                parentProject={parentProject}
                providersByEnvironment={providersByEnvironment}
                localProviders={localProviders}
                anyInstanceBadge={anyInstanceBadge}
                providerEntries={providerEntries}
                onOpenBoard={openBoardTask}
                onQuickClose={(task) => setClosingTask(task)}
              />
            ))}

            {taskTree.unboundBranches.length > 0 ? (
              <div className="flex flex-col gap-0.5">
                <span className="px-2 pt-1 text-3xs font-medium text-muted-foreground select-none">
                  <T>Ad-hoc dispatches</T>
                </span>
                <ul className="m-0 list-none p-0">
                  {taskTree.unboundBranches.map((agent) => (
                    <TaskTreeSubagentRow
                      key={agent.key}
                      agent={agent}
                      parentRef={parentRef}
                      parentThread={parentThread}
                      parentProject={parentProject}
                      providersByEnvironment={providersByEnvironment}
                      localProviders={localProviders}
                      anyInstanceBadge={anyInstanceBadge}
                      providerEntries={providerEntries}
                    />
                  ))}
                </ul>
              </div>
            ) : null}

            {density === "full" && taskTree.completed.totalCount > 0 ? (
              <div className="border-t border-border/55 pt-1">
                <ThreadDetailsControl
                  aria-expanded={completedExpanded}
                  onClick={() => setCompletedExpanded((current) => !current)}
                  className="h-7"
                >
                  <span className="min-w-0 flex-1 truncate text-left text-xs font-medium text-muted-foreground">
                    <T>
                      Completed (<Var>{taskTree.completed.totalCount}</Var>)
                    </T>
                  </span>
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground transition-transform",
                      !completedExpanded && "-rotate-90",
                    )}
                  />
                </ThreadDetailsControl>
                {completedExpanded ? (
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {taskTree.completed.tasks.map((task) => (
                      <button
                        key={`done-task-${task.id}`}
                        type="button"
                        onClick={() => openBoardTask(environmentId, task.id)}
                        className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 text-left text-xs text-muted-foreground hover:bg-black/[0.045] hover:text-foreground dark:hover:bg-white/[0.06]"
                      >
                        <span aria-hidden className="size-2 shrink-0 rounded-full bg-success" />
                        <span className="shrink-0 font-mono text-2xs tabular-nums">#{task.id}</span>
                        <span className="min-w-0 flex-1 truncate">{task.title}</span>
                      </button>
                    ))}
                    {taskTree.completed.subagents.length > 0 ? (
                      <ul className="m-0 list-none p-0">
                        {taskTree.completed.subagents.map((agent) => (
                          <TaskTreeSubagentRow
                            key={agent.key}
                            agent={agent}
                            parentRef={parentRef}
                            parentThread={parentThread}
                            parentProject={parentProject}
                            providersByEnvironment={providersByEnvironment}
                            localProviders={localProviders}
                            anyInstanceBadge={anyInstanceBadge}
                            providerEntries={providerEntries}
                            showTaskBadge
                          />
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </section>

      <TaskboardQuickCloseDialog
        open={closingTask !== null}
        onOpenChange={(open) => {
          if (!open) setClosingTask(null);
        }}
        environmentId={environmentId}
        threadId={threadId}
        threadTitle={threadTitle}
        task={closingTask}
        visiblePullRequests={visiblePullRequests}
        gitStatusCwd={gitStatusCwd}
        activeProject={parentProject}
        projects={projects}
        taskTree={taskTree}
      />
    </>
  );
}
