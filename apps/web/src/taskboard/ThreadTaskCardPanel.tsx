import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  buildSidebarTodayTimeline,
  type SessionTaskTree,
  type SessionTaskTreeAgentNode,
  type SessionTaskTreeProject,
  type SessionTaskTreeTaskAvailability,
  type SessionTaskTreeTaskGroup,
  type SidebarTodayTimelineEntry,
} from "@t3tools/client-runtime/taskboard";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  TaskboardActivityItem,
  TaskboardStatus,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderTreeIcon,
  GitBranchIcon,
  ListTodoIcon,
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
import { useNowMinuteMs } from "~/hooks/useNowMinute";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  hasInstanceBadge,
  type ProviderInstanceEntry,
} from "~/providerInstances";
import { useQuietThreadProjection } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScopeDenied } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ExternalIdentity, externalModelLogo } from "./ExternalIdentity";
import { taskboardEnvironment } from "./taskboardAtoms";
import { TaskboardQuickCloseDialog } from "./TaskboardQuickCloseDialog";
import {
  clearTaskTreeReveal,
  scrollLocatedTaskRowIntoView,
  taskTreeRowId,
  useLocatedTaskId,
} from "./taskTreeReveal";

const SIDEBAR_ACTIVITY_LIMIT = 20;
const EMPTY_ACTIVITY_ATOM = Atom.make(AsyncResult.initial()).pipe(
  Atom.withLabel("web-taskboard:empty-sidebar-activity"),
);

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function startOfTodayIso(nowMs: number): string {
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return today.toISOString();
}

function toneDotClass(tone: SidebarTodayTimelineEntry["statusTone"]): string {
  switch (tone) {
    case "decision":
      return "bg-warning";
    case "failed":
      return "bg-destructive";
    case "completed":
      return "bg-success";
    case "running":
      return "bg-primary";
    case "parked":
      return "bg-warning/70";
    default:
      return "bg-muted-foreground/60";
  }
}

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

function TaskCardSubagentRow({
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
            <span className="block truncate text-left text-xs leading-4 font-medium text-foreground/85">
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
                  <span className="inline-flex max-w-28 min-w-0 items-center gap-0.5 rounded bg-muted/70 px-1 py-px font-mono text-3xs text-foreground/75">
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
        <div className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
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

function TaskCardGroup({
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
  const hint = task ? task.nextStep.trim() || task.parkReason.trim() : "";
  const canNavigate = group.availability !== "removed";
  const canQuickClose = task !== null && task.status !== "done" && group.availability === "active";

  return (
    <li className="flex flex-col gap-1">
      <div
        id={taskTreeRowId(group.taskId)}
        ref={located ? scrollLocatedTaskRowIntoView : undefined}
        aria-current={located ? "true" : undefined}
        className={cn(
          "group/task flex flex-col gap-0.5 rounded-lg border border-border/80 bg-card/80 px-2 py-1.5 transition-colors hover:border-foreground/20 hover:bg-accent/40",
          located && "border-primary/60 bg-primary/8",
        )}
      >
        <div className="flex min-h-6 items-center gap-1">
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
                    "flex min-w-0 flex-1 items-start gap-1.5 text-left outline-none",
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
                  "mt-1.5 size-1.5 shrink-0 rounded-full",
                  taskDotClassName(task?.status ?? null, group.availability),
                )}
              />
              <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug font-medium text-foreground">
                <span className="mr-1 font-mono text-3xs font-normal text-muted-foreground tabular-nums">
                  #{group.taskId}
                </span>{" "}
                <span>{task?.title ?? gt`Task #${{ id: group.taskId }}`}</span>
              </span>
              {canNavigate ? (
                <>
                  <ArrowUpRightIcon
                    aria-hidden
                    className="mt-0.5 size-3 shrink-0 text-muted-foreground"
                  />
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

        {hint ? (
          <span className="line-clamp-1 pl-3 text-3xs text-muted-foreground">{hint}</span>
        ) : null}

        {!compact && (unresolvedBlockers.length > 0 || mutualIds.length > 0) ? (
          <div className="flex flex-wrap items-center gap-1 pt-0.5 pl-3">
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
      </div>

      {group.agents.length > 0 ? (
        <ul className="m-0 ml-2.5 list-none border-l border-border/55 pl-1.5">
          {group.agents.map((agent) => (
            <TaskCardSubagentRow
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
    </li>
  );
}

export interface ThreadTaskCardPanelProps {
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
  readonly enabled?: boolean;
}

export interface ThreadTaskCardPanelContentProps extends ThreadTaskCardPanelProps {
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly operateDenied: boolean;
  readonly interruptTurn: (
    target: Parameters<typeof threadEnvironment.interruptTurn.run>[1],
  ) => Promise<{ readonly _tag: "Success" | "Failure" }>;
  readonly activityItems?: ReadonlyArray<TaskboardActivityItem> | undefined;
  readonly activityFailed?: boolean | undefined;
  readonly remoteSubagents?: ReadonlyArray<OrchestrationV2Subagent> | undefined;
  readonly nowMs?: number | undefined;
}

export function ThreadTaskCardPanel(props: ThreadTaskCardPanelProps) {
  const enabled = props.enabled ?? true;
  const providersByEnvironment = useEnvironmentProviders();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const nowMs = useNowMinuteMs();

  const sinceIso = startOfTodayIso(nowMs);
  const activityResult = useAtomValue(
    enabled
      ? taskboardEnvironment.activity({
          environmentId: props.environmentId,
          input: {
            limit: SIDEBAR_ACTIVITY_LIMIT,
            sinceIso,
            highlightsOnly: true,
          },
        })
      : EMPTY_ACTIVITY_ATOM,
  );
  const projection =
    useQuietThreadProjection(
      enabled ? { environmentId: props.environmentId, threadId: props.threadId } : null,
    )?.projection ?? null;
  const remoteSubagents = (projection?.subagents ?? []).filter(
    (sub) => sub.remoteChild !== undefined,
  );
  const activityItems = AsyncResult.getOrElse(activityResult, () => null)?.items ?? [];
  const activityFailed = AsyncResult.isFailure(activityResult);

  const derivedEntries = deriveProviderInstanceEntries(
    providersByEnvironment.get(props.environmentId) ?? [],
  );
  const providerEntries = settings
    ? applyProviderInstanceSettings(derivedEntries, settings, props.parentThread?.projectId ?? null)
    : derivedEntries;

  return (
    <ThreadTaskCardPanelContent
      {...props}
      enabled={enabled}
      providersByEnvironment={providersByEnvironment}
      providerEntries={providerEntries}
      operateDenied={operateDenied}
      interruptTurn={interruptTurn}
      activityItems={activityItems}
      activityFailed={activityFailed}
      remoteSubagents={remoteSubagents}
      nowMs={nowMs}
    />
  );
}

export function ThreadTaskCardPanelContent({
  providersByEnvironment,
  providerEntries,
  operateDenied,
  interruptTurn,
  activityItems = [],
  activityFailed = false,
  remoteSubagents = [],
  nowMs,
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
  enabled = true,
}: ThreadTaskCardPanelContentProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const contextDensity = useThreadDetailsDensity();
  const density = densityProp ?? contextDensity;
  const parentRef = scopeThreadRef(environmentId, threadId);
  const locatedTaskId = useLocatedTaskId(parentRef);
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [closingTaskId, setClosingTaskId] = useState<number | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  if (!enabled) return null;

  const todayEntries = buildSidebarTodayTimeline({
    activities: activityItems,
    remoteSubagents,
    ...(nowMs !== undefined ? { nowMs } : {}),
    limit: 8,
    translate: m,
  });

  const doneTaskById = new Map<number, TaskboardTask>();
  for (const task of [...taskTree.sessionTasks, ...taskTree.completed.tasks]) {
    if (task.status === "done") doneTaskById.set(task.id, task);
  }
  const doneTasks: ReadonlyArray<TaskboardTask> = [...doneTaskById.values()];
  const doneCount = doneTasks.length + taskTree.completed.subagents.length;

  const compactMainTasks = taskTree.mainTasks.filter(
    (group) => group.availability === "active" || group.agents.length > 0,
  );
  const shownMainTasks = density === "full" ? taskTree.mainTasks : compactMainTasks;
  const activeTaskCount = taskTree.sessionTasks.filter((task) => task.status !== "done").length;

  const hasVisibleContent =
    !taskTree.isEmpty || doneCount > 0 || todayEntries.length > 0 || activeTaskCount > 0;
  if (!hasVisibleContent && closingTaskId === null) {
    return null;
  }

  const liveTasks = allTasks ?? taskTree.sessionTasks;
  const localProviders = providersByEnvironment.get(environmentId);
  const anyInstanceBadge = hasInstanceBadge(providerEntries);

  const openTaskOnBoard = (envId: EnvironmentId, taskId?: number | null) => {
    void navigate({
      to: "/board",
      search: taskId ? { env: envId, view: "board", taskId } : { env: envId, view: "timeline" },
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

  return (
    <>
      {hasVisibleContent ? (
        <section
          aria-label={gt`Task cards and today's timeline`}
          data-testid="thread-task-card-panel"
          className="flex flex-col gap-2.5 border-b border-border/65 px-2.5 pt-2.5 pb-2.5"
        >
          <div className="flex min-h-6 items-center justify-between gap-2 px-0.5">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-2xs font-medium text-muted-foreground select-none">
              <ListTodoIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">
                <T>In progress</T>
              </span>
              {activeTaskCount > 0 ? (
                <span className="rounded bg-muted px-1 py-px font-mono text-3xs tabular-nums">
                  {activeTaskCount}
                </span>
              ) : null}
            </span>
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
            <>
              <div
                data-thread-task-tree-list
                onPointerDown={() => clearTaskTreeReveal(parentRef)}
                className={cn(
                  "flex flex-col gap-1.5 overflow-y-auto",
                  density === "full" ? "max-h-72" : "max-h-40",
                )}
              >
                {shownMainTasks.length > 0 ? (
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                    {shownMainTasks.map((group) => (
                      <TaskCardGroup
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
                        onOpenBoard={(envId, taskId) => openTaskOnBoard(envId, taskId)}
                        onQuickClose={(id) => setClosingTaskId(id)}
                      />
                    ))}
                  </ul>
                ) : taskTree.unboundBranches.length === 0 ? (
                  <p className="px-1 text-2xs text-muted-foreground">
                    <T>No active task cards</T>
                  </p>
                ) : null}

                {taskTree.unboundBranches.length > 0 ? (
                  <div className="flex flex-col gap-0.5">
                    <span className="px-1 pt-0.5 text-3xs font-medium text-muted-foreground select-none">
                      <T>Ad-hoc dispatches</T>
                    </span>
                    <ul className="m-0 list-none p-0">
                      {taskTree.unboundBranches.map((agent) => (
                        <TaskCardSubagentRow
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
              </div>

              {doneCount > 0 ? (
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    aria-expanded={doneExpanded}
                    onClick={() => setDoneExpanded((prev) => !prev)}
                    className="flex min-h-7 cursor-pointer items-center gap-1 rounded px-1 text-left text-2xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {doneExpanded ? (
                      <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
                    ) : (
                      <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
                    )}
                    <span className="tabular-nums">
                      <T>
                        Completed (<Var>{doneCount}</Var>)
                      </T>
                    </span>
                  </button>
                  {doneExpanded ? (
                    <div className="flex flex-col gap-0.5 pl-3">
                      {doneTasks.length > 0 ? (
                        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                          {doneTasks.map((task) => (
                            <li key={task.id}>
                              <button
                                type="button"
                                onClick={() => openTaskOnBoard(environmentId, task.id)}
                                className="flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded px-1.5 text-left text-2xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                              >
                                <span
                                  aria-hidden
                                  className="size-1.5 shrink-0 rounded-full bg-success"
                                />
                                <span className="font-mono text-3xs tabular-nums">#{task.id}</span>
                                <span className="min-w-0 flex-1 truncate line-through opacity-80">
                                  {task.title}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {taskTree.completed.subagents.length > 0 ? (
                        <ul className="m-0 list-none p-0">
                          {taskTree.completed.subagents.map((agent) => (
                            <TaskCardSubagentRow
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

              <div className="flex flex-col gap-1 border-t border-border/50 pt-2">
                <div className="flex min-h-6 items-center justify-between gap-2 px-0.5">
                  <span className="text-2xs font-medium text-muted-foreground">
                    <T>Today</T>
                  </span>
                  <button
                    type="button"
                    onClick={() => openTaskOnBoard(environmentId, null)}
                    className="cursor-pointer rounded px-1 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <T>View all</T>
                  </button>
                </div>

                {todayEntries.length > 0 ? (
                  <ol className="flex flex-col">
                    {todayEntries.map((entry, index) => {
                      const isLast = index === todayEntries.length - 1;
                      return (
                        <li key={entry.key} className={cn("relative pl-4", !isLast && "pb-1.5")}>
                          {!isLast ? (
                            <span
                              aria-hidden
                              className="absolute top-3.5 bottom-0 left-[5px] w-px bg-border/80"
                            />
                          ) : null}
                          <span
                            aria-hidden
                            className={cn(
                              "absolute top-2.5 left-0.5 size-2 rounded-full",
                              toneDotClass(entry.statusTone),
                            )}
                          />
                          <button
                            type="button"
                            onClick={() => openTaskOnBoard(environmentId, entry.taskId)}
                            className="flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded px-1 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <span className="w-9 shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                              {formatTime(entry.timestamp)}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-2xs text-foreground">
                              {entry.title}
                            </span>
                            {entry.isRemote ? (
                              <span className="shrink-0 rounded bg-muted px-1 text-3xs text-muted-foreground">
                                <T>Remote</T>
                              </span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                ) : activityFailed ? (
                  <p className="px-1 text-2xs text-muted-foreground">
                    <T>Timeline unavailable for this environment</T>
                  </p>
                ) : (
                  <p className="px-1 text-2xs text-muted-foreground">
                    <T>No milestones today</T>
                  </p>
                )}
              </div>
            </>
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
