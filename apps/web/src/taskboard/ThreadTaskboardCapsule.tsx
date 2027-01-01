import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardStatus } from "@t3tools/contracts/taskboard";
import { T, useGT, Var } from "gt-react";
import { BotIcon } from "lucide-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { revealTaskInTree } from "./taskTreeReveal";
import { useSessionTaskTree, type SessionTaskTreeWithSnapshot } from "./useSessionTaskTree";

interface ThreadTaskboardCapsuleProps {
  readonly activeThreadEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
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
      return gt`In progress`;
    case "parked":
      return gt`Parked`;
    case "done":
      return gt`Done`;
    case "todo":
      return gt`To do`;
  }
}

export function ThreadTaskboardCapsule({
  activeThreadEnvironmentId,
  activeThreadId,
}: ThreadTaskboardCapsuleProps) {
  const taskTree = useSessionTaskTree({
    environmentId: activeThreadEnvironmentId,
    threadId: activeThreadId,
  });

  if (taskTree.sessionTasks.length === 0) return null;

  return (
    <ThreadTaskboardCapsuleContent
      activeThreadEnvironmentId={activeThreadEnvironmentId}
      activeThreadId={activeThreadId}
      taskTree={taskTree}
    />
  );
}

/** Status only: every click opens the thread's task tree at this task, where the actions live. */
export function ThreadTaskboardCapsuleContent({
  activeThreadEnvironmentId,
  activeThreadId,
  taskTree,
}: ThreadTaskboardCapsuleProps & {
  readonly taskTree: Pick<
    SessionTaskTreeWithSnapshot,
    "sessionTasks" | "activeAgentCount" | "attentionCount"
  >;
}) {
  const gt = useGT();
  const sessionTasks = taskTree.sessionTasks;
  const activeTaskCount = sessionTasks.filter((task) => task.status !== "done").length;
  const primaryTask = sessionTasks[0]!;
  const extraCount = sessionTasks.length - 1;
  const { attentionCount, activeAgentCount } = taskTree;

  const agentSummary =
    attentionCount > 0
      ? attentionCount === 1
        ? gt`1 agent needs you`
        : gt`${{ count: attentionCount }} agents need you`
      : activeAgentCount > 0
        ? activeAgentCount === 1
          ? gt`1 agent running`
          : gt`${{ count: activeAgentCount }} agents running`
        : null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-slot="thread-taskboard-capsule"
            aria-label={
              extraCount === 0
                ? gt`Task #${{ id: primaryTask.id }}`
                : extraCount === 1
                  ? gt`Task #${{ id: primaryTask.id }} and 1 more task`
                  : gt`Task #${{ id: primaryTask.id }} and ${{ count: extraCount }} more tasks`
            }
            onClick={(event) =>
              revealTaskInTree(
                scopeThreadRef(activeThreadEnvironmentId, activeThreadId),
                primaryTask.id,
                event.currentTarget.ownerDocument,
              )
            }
            className="flex h-6 min-w-0 max-w-72 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-muted/50 px-1.5 py-0.5 text-left text-xs outline-none transition-colors [-webkit-app-region:no-drag] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:gap-1.5 sm:px-2"
          />
        }
      >
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", statusDotClassName(primaryTask.status))}
        />
        <span className="min-w-0 truncate text-xs font-medium text-foreground tabular-nums">
          {attentionCount > 0 ? (
            <T>
              Needs you <Var>{attentionCount}</Var> · Active <Var>{activeTaskCount}</Var>
            </T>
          ) : activeTaskCount > 0 ? (
            <T>
              Active <Var>{activeTaskCount}</Var>
            </T>
          ) : (
            <T context="taskboard capsule when all linked tasks are done">Done</T>
          )}
        </span>
        {extraCount > 0 ? (
          <span className="shrink-0 rounded bg-background/80 px-1 py-px font-mono text-2xs font-medium text-muted-foreground tabular-nums">
            +{extraCount}
          </span>
        ) : null}
        {agentSummary ? (
          <span
            data-slot="capsule-agent-badge"
            data-tone={attentionCount > 0 ? "attention" : "running"}
            className={cn(
              "inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-2xs font-medium tabular-nums",
              attentionCount > 0
                ? "bg-warning/15 text-warning-foreground"
                : "bg-background/80 text-muted-foreground",
            )}
          >
            <BotIcon aria-hidden className="size-2.5 shrink-0" />
            <span>{attentionCount > 0 ? attentionCount : activeAgentCount}</span>
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <div className="flex max-w-64 flex-col gap-0.5">
          <span className="font-medium">
            #{primaryTask.id} {primaryTask.title}
          </span>
          <span className="text-muted-foreground">
            {[
              taskStatusLabel(primaryTask.status, gt),
              extraCount > 0 ? gt`${{ count: sessionTasks.length }} tasks in this thread` : null,
              agentSummary,
            ]
              .filter((part) => part !== null)
              .join(" · ")}
          </span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
