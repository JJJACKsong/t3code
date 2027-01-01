import { ExternalIdentity, externalModelLogo } from "./ExternalIdentity";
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
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { TaskboardStatus, TaskboardTask } from "@t3tools/contracts/taskboard";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderTreeIcon,
  GitBranchIcon,
  NetworkIcon,
  SquareIcon,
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
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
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
import { useEnvironmentScopeDenied } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { TaskboardQuickCloseDialog } from "./TaskboardQuickCloseDialog";
import {
  clearTaskTreeReveal,
  scrollLocatedTaskRowIntoView,
  taskTreeRowId,
  useLocatedTaskId,
} from "./taskTreeReveal";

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
      return gt({ context: "task tree availability badge" })`Closed`;
    case "reassigned":
      return gt({ context: "task tree availability badge" })`Reassigned`;
    case "removed":
      return gt({ context: "task tree availability badge" })`Removed`;
  }
}

function agentDisplayTitle(agent: SessionTaskTreeAgentNode, gt: ReturnType<typeof useGT>): string {
  const raw = agent.subagent.title ?? agent.childThread?.title ?? gt`Subagent`;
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
  operateDenied,
  stoppingId,
  onStopSubagent,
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
  readonly operateDenied: boolean;
  readonly stoppingId: string | null;
  readonly onStopSubagent: (
    childThreadId: ThreadId,
    subagent: Pick<OrchestrationV2Subagent, "id" | "threadId">,
  ) => void;
  readonly showTaskBadge?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();

  const title = agentDisplayTitle(agent, gt);
  const external = agent.subagent.external;
  const logo = external ? externalModelLogo(agent.subagent) : undefined;
  const externalStatus =
    external && agent.effectiveStatus === "completed"
      ? gt`Awaiting review`
      : external && agent.effectiveStatus === "waiting"
        ? gt`Blocked`
        : null;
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

  const canStop =
    !operateDenied &&
    agent.childThreadId !== null &&
    agent.subagent.origin === "app_owned" &&
    Boolean(agent.startedAt) &&
    ["pending", "running", "waiting"].includes(agent.effectiveStatus);
  const trailingVisibilityClass = canStop
    ? "group-hover:opacity-0 group-focus-within:opacity-0 pointer-coarse:opacity-0 [@media(hover:none)]:opacity-0"
    : "";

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
    agent.recoveryCount > 0 ||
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
          {logo ? (
            <img src={logo} alt="" className="size-4 shrink-0" />
          ) : (
            <ThreadRelationshipIcon
              driver={external ? undefined : providerDriver}
              provider={provider}
              providerEntries={providerEntries}
              anyInstanceBadge={anyInstanceBadge}
              fallbackIcon={BotIcon}
              status={agent.effectiveStatus}
            />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-left text-xs font-medium leading-4 text-foreground/85">
              {title}
            </span>
            {external ? <ExternalIdentity task={agent.subagent} /> : null}
            {hasSubMetadata ? (
              <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-2xs leading-3.5 text-muted-foreground">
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
                {agent.recoveryCount > 0 ? (
                  <span className="inline-flex shrink-0 items-center rounded bg-warning/15 px-1 py-px text-3xs font-medium text-warning-foreground tabular-nums">
                    <T context="subagent self-recovery count">
                      Recovered <Var>{agent.recoveryCount}</Var>x
                    </T>
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
          <span
            className={cn(
              "shrink-0 text-2xs tabular-nums",
              agent.isError ? "text-destructive" : "text-muted-foreground",
              trailingVisibilityClass,
            )}
          >
            {externalStatus ??
              (showElapsed ? (
                <AgentElapsed agent={timing} compact />
              ) : (
                threadRelationshipStatusLabel(agent.effectiveStatus, m)
              ))}
          </span>
        </TooltipTrigger>
        <ThreadHoverCardPopup side="left">
          {external ? (
            <div className="grid max-w-xs gap-1 break-words text-xs">
              <div className="flex items-center gap-2">
                {logo ? (
                  <img src={logo} alt="" className="size-4" />
                ) : (
                  <BotIcon className="size-4" />
                )}
                {title}
              </div>
              <ExternalIdentity task={agent.subagent} />
              <span>
                {external.source} · {external.sourceTaskId}
              </span>
              <span>
                {externalStatus ?? threadRelationshipStatusLabel(agent.effectiveStatus, m)}
              </span>
              <span className="whitespace-pre-wrap">
                {agent.subagent.result ?? agent.subagent.progress}
              </span>
            </div>
          ) : (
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
          )}
          {agent.recoveryCount > 0 ? (
            <div className="mt-1 border-t border-border/60 pt-1 text-2xs font-medium text-warning-foreground tabular-nums">
              {agent.recoveryCount === 1
                ? gt`Auto-recovered 1 time`
                : gt`Auto-recovered ${{ count: agent.recoveryCount }} times`}
            </div>
          ) : null}
        </ThreadHoverCardPopup>
      </Tooltip>
      {canStop && agent.childThreadId !== null ? (
        <div className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
          <Tooltip>
            <TooltipTrigger
              render={
                <ThreadDetailsControl
                  size="icon-xs"
                  variant="ghost"
                  part="icon"
                  tone="destructive"
                  aria-label={gt`Stop subagent ${{ threadTitle: title }}`}
                  disabled={stoppingId !== null}
                  onClick={() => onStopSubagent(agent.childThreadId!, agent.subagent)}
                />
              }
            >
              {stoppingId === agent.childThreadId ? (
                <Spinner aria-hidden size="xs" />
              ) : (
                <SquareIcon aria-hidden className="size-3 fill-current" />
              )}
            </TooltipTrigger>
            <TooltipPopup side="left">
              <T>Stop subagent</T>
            </TooltipPopup>
          </Tooltip>
        </div>
      ) : null}
    </li>
  );
}

function TaskGroupBlock({
  group,
  compact,
  located,
  parentRef,
  parentThread,
  parentProject,
  providersByEnvironment,
  localProviders,
  anyInstanceBadge,
  providerEntries,
  operateDenied,
  stoppingId,
  onStopSubagent,
  onOpenBoard,
  onQuickClose,
}: {
  readonly group: SessionTaskTreeTaskGroup;
  readonly compact: boolean;
  /** The header capsule pointed here. */
  readonly located: boolean;
  readonly parentRef: ScopedThreadRef;
  readonly parentThread: Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath"> | null;
  readonly parentProject: SessionTaskTreeProject | null;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly localProviders: ReadonlyArray<ServerProvider> | undefined;
  readonly anyInstanceBadge: boolean;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly operateDenied: boolean;
  readonly stoppingId: string | null;
  readonly onStopSubagent: (
    childThreadId: ThreadId,
    subagent: Pick<OrchestrationV2Subagent, "id" | "threadId">,
  ) => void;
  readonly onOpenBoard: (envId: EnvironmentId, taskId: number) => void;
  readonly onQuickClose: (taskId: number) => void;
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
      <div
        id={taskTreeRowId(group.taskId)}
        ref={located ? scrollLocatedTaskRowIntoView : undefined}
        aria-current={located ? "true" : undefined}
        className={cn(
          "group/task flex min-h-7 items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/[0.045] dark:hover:bg-white/[0.06]",
          located && "bg-black/[0.045] dark:bg-white/[0.06]",
        )}
      >
        <Tooltip>
          <TooltipTrigger
            delay={400}
            render={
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
              />
            }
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
            <span className="min-w-0 truncate text-xs font-medium text-foreground/90">
              {task?.title ?? gt`Task #${{ id: group.taskId }}`}
            </span>
            {canNavigate ? (
              <>
                <ArrowUpRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                <span className="sr-only">
                  <T>Open in Taskboard</T>
                </span>
              </>
            ) : null}
          </TooltipTrigger>
          <TooltipPopup side="left">
            <T>Open in Taskboard</T>
          </TooltipPopup>
        </Tooltip>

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
                    aria-label={gt`Complete task #${{ id: group.taskId }}…`}
                    onClick={() => onQuickClose(group.taskId)}
                  />
                }
              >
                <CheckIcon aria-hidden className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="left">
                <T>Complete task…</T>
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
              operateDenied={operateDenied}
              stoppingId={stoppingId}
              onStopSubagent={onStopSubagent}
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
  readonly allTasks?: ReadonlyArray<TaskboardTask> | undefined;
  readonly parentThread: Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath"> | null;
  readonly parentProject: SessionTaskTreeProject | null;
  readonly projects: ReadonlyArray<SessionTaskTreeProject>;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string | null;
}

export function ThreadTaskTreeCard(props: ThreadTaskTreeCardProps) {
  const providersByEnvironment = useEnvironmentProviders();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const derivedEntries = deriveProviderInstanceEntries(
    providersByEnvironment.get(props.environmentId) ?? [],
  );
  const providerEntries = settings
    ? applyProviderInstanceSettings(derivedEntries, settings, props.parentThread?.projectId ?? null)
    : derivedEntries;
  return (
    <ThreadTaskTreeCardContent
      {...props}
      providersByEnvironment={providersByEnvironment}
      operateDenied={operateDenied}
      interruptTurn={interruptTurn}
      providerEntries={providerEntries}
    />
  );
}

export function ThreadTaskTreeCardContent({
  providersByEnvironment,
  operateDenied,
  interruptTurn,
  providerEntries,
  environmentId,
  threadId,
  threadTitle,
  density: densityProp,
  taskTree,
  allTasks,
  parentThread,
  parentProject,
  projects,
  visiblePullRequests,
  gitStatusCwd,
}: ThreadTaskTreeCardProps & {
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly operateDenied: boolean;
  readonly interruptTurn: (
    target: Parameters<typeof threadEnvironment.interruptTurn.run>[1],
  ) => Promise<{ readonly _tag: "Success" | "Failure" }>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const contextDensity = useThreadDetailsDensity();
  const density = densityProp ?? contextDensity;
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [closingTaskId, setClosingTaskId] = useState<number | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const parentRef = scopeThreadRef(environmentId, threadId);
  const locatedTaskId = useLocatedTaskId(parentRef);

  if (taskTree.isEmpty && closingTaskId === null) {
    return null;
  }

  const liveTasks = allTasks ?? taskTree.sessionTasks;
  const localProviders = providersByEnvironment.get(environmentId);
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

  const handleStopSubagent = (
    childThreadId: ThreadId,
    agent: Pick<OrchestrationV2Subagent, "id" | "threadId">,
  ) => {
    if (stoppingId !== null) return;
    setStoppingId(childThreadId);
    void interruptTurn({
      environmentId,
      input: { threadId: agent.threadId, subagentId: agent.id },
    })
      .then((result) => {
        setStoppingId(null);
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Could not stop subagent` });
        }
      })
      .catch(() => {
        setStoppingId(null);
        toastManager.add({ type: "error", title: gt`Could not stop subagent` });
      });
  };

  const compactMainTasks = taskTree.mainTasks.filter(
    (group) => group.availability === "active" || group.agents.length > 0,
  );
  const shownMainTasks = density === "full" ? taskTree.mainTasks : compactMainTasks;

  return (
    <>
      {!taskTree.isEmpty ? (
        <section aria-label={gt`AgentTeam task tree`} className="px-2 pt-2 pb-2">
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

          {density === "essential" && locatedTaskId === null ? null : (
            <div
              data-thread-task-tree-list
              onPointerDown={() => clearTaskTreeReveal(parentRef)}
              className={cn(
                "mt-1 flex flex-col gap-1.5 overflow-y-auto",
                density === "full" ? "max-h-64" : "max-h-36",
              )}
            >
              {shownMainTasks.map((group) => (
                <TaskGroupBlock
                  key={`${group.taskEnvironmentId}:${group.taskId}`}
                  group={group}
                  compact={density !== "full"}
                  located={group.taskId === locatedTaskId}
                  parentRef={parentRef}
                  parentThread={parentThread}
                  parentProject={parentProject}
                  providersByEnvironment={providersByEnvironment}
                  localProviders={localProviders}
                  anyInstanceBadge={anyInstanceBadge}
                  providerEntries={providerEntries}
                  operateDenied={operateDenied}
                  stoppingId={stoppingId}
                  onStopSubagent={handleStopSubagent}
                  onOpenBoard={openBoardTask}
                  onQuickClose={(id) => setClosingTaskId(id)}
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
                        operateDenied={operateDenied}
                        stoppingId={stoppingId}
                        onStopSubagent={handleStopSubagent}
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
                          <span className="shrink-0 font-mono text-2xs tabular-nums">
                            #{task.id}
                          </span>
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
                              operateDenied={operateDenied}
                              stoppingId={stoppingId}
                              onStopSubagent={handleStopSubagent}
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
      ) : null}

      <TaskboardQuickCloseDialog
        open={closingTaskId !== null}
        onOpenChange={(open) => {
          if (!open) setClosingTaskId(null);
        }}
        environmentId={environmentId}
        threadId={threadId}
        threadTitle={threadTitle}
        taskId={closingTaskId}
        tasks={liveTasks}
        visiblePullRequests={visiblePullRequests}
        gitStatusCwd={gitStatusCwd}
        activeProject={parentProject}
        projects={projects}
        taskTree={taskTree}
      />
    </>
  );
}
