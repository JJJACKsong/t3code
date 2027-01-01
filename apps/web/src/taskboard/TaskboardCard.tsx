import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardActiveStatus, TaskboardTask } from "@t3tools/contracts/taskboard";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  CornerDownRightIcon,
  EllipsisIcon,
  FolderGit2Icon,
  GitCommitHorizontalIcon,
  NetworkIcon,
  PauseCircleIcon,
  PlayIcon,
  Repeat2Icon,
  RotateCcwIcon,
} from "lucide-react";
import { memo, useState, type DragEvent, type KeyboardEvent } from "react";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowMinuteMs } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { tickLiveDuration } from "~/lib/tickTextContent";
import { cn } from "~/lib/utils";

import {
  buildTaskRelayPrompt,
  formatTaskRelativeTime,
  isSafeHttpUrl,
  isStaleDoingTask,
} from "@t3tools/client-runtime/taskboard";

type ActiveStatus = typeof TaskboardActiveStatus.Type;

const MOVE_TARGETS: ReadonlyArray<ActiveStatus> = ["todo", "doing", "parked"];

interface TaskboardCardProps {
  readonly shell: EnvironmentThreadShell | null;
  readonly task: TaskboardTask;
  readonly canvasTitle: string | null;
  readonly onOpenCanvas: (id: number) => void;
  readonly onQuickAction: (id: number, status: "done" | "parked" | "todo") => Promise<void>;
  readonly environmentId: EnvironmentId;
  readonly isDragging: boolean;
  readonly isDropBefore: boolean;
  readonly isLaunching: boolean;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly canReorder?: boolean | undefined;
  readonly canLaunch?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly onOpen: (taskId: number) => void;
  readonly onLaunch: (task: TaskboardTask) => void;
  readonly onNavigateThread: (threadId: string, envId?: string) => void;
  readonly onMove: (taskId: number, status: ActiveStatus) => void;
  readonly onShift: (taskId: number, direction: -1 | 1) => void;
  readonly onDragStart: (taskId: number, event: DragEvent<HTMLElement>) => void;
  readonly onDragOverCard: (taskId: number, event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}

/** Owns the minute clock, so a tick repaints this label and not the board around it. */
function TaskUpdatedTime({ task }: { readonly task: Pick<TaskboardTask, "status" | "updatedAt"> }) {
  const resolve = useMessages();
  const nowMs = useNowMinuteMs();
  const relativeTime = formatTaskRelativeTime(task.updatedAt, nowMs, resolve);
  if (!relativeTime) return null;
  return isStaleDoingTask(task, nowMs) ? (
    <span className="font-medium text-warning-foreground">
      <T>
        <Var>{relativeTime}</Var> · Needs push
      </T>
    </span>
  ) : (
    <span>{relativeTime}</span>
  );
}

type TaskThreadState = "unknown" | "waiting" | "running" | "idle";

/** The thread a task runs in: a still dot for its state, and how long the current run has taken. */
export function TaskThreadLinkView({
  title,
  state,
  runStartedAtMs,
  onOpen,
}: {
  readonly title: string;
  /** Null for a thread whose state the card does not follow. */
  readonly state: TaskThreadState | null;
  readonly runStartedAtMs: number | null;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const stateLabel =
    state === "unknown"
      ? gt`Status unknown`
      : state === "waiting"
        ? gt`Waiting for you`
        : state === "running"
          ? gt`Running`
          : gt`Idle`;

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className={cn(
        "inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        state === "waiting" && "font-medium text-warning-foreground",
      )}
    >
      {state === "unknown" ? (
        <span className="shrink-0 text-muted-foreground">{stateLabel}</span>
      ) : state === null ? (
        <CornerDownRightIcon aria-hidden className="size-3 shrink-0" />
      ) : (
        <span
          role="img"
          aria-label={stateLabel}
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            state === "waiting"
              ? "bg-warning"
              : state === "running"
                ? "bg-primary"
                : "bg-muted-foreground/50",
          )}
        />
      )}
      <span className="truncate">{state === "waiting" ? stateLabel : title}</span>
      {state === "running" && runStartedAtMs !== null ? (
        <span className="shrink-0 tabular-nums" ref={tickLiveDuration(runStartedAtMs, m, locale)} />
      ) : null}
    </button>
  );
}

function TaskThreadLink({
  shell,
  task,
  environmentId,
  onNavigateThread,
}: Pick<TaskboardCardProps, "shell" | "task" | "environmentId" | "onNavigateThread">) {
  const waiting = Boolean(
    shell?.hasPendingUserInput || shell?.hasPendingApprovals || shell?.pendingSubagentRequest,
  );
  const tracked = task.status === "doing" || waiting;
  const running = threadRuntimeIsActive(shell?.runtime);
  const startedAtMs = Date.parse(shell?.runtime?.activityStartedAt ?? "");

  return (
    <TaskThreadLinkView
      title={task.currentThreadTitle.trim() || task.currentThreadId.slice(0, 8)}
      state={
        !tracked ? null : !shell ? "unknown" : waiting ? "waiting" : running ? "running" : "idle"
      }
      runStartedAtMs={Number.isFinite(startedAtMs) ? startedAtMs : null}
      onOpen={() => onNavigateThread(task.currentThreadId, shell?.environmentId ?? environmentId)}
    />
  );
}

export const TaskboardCard = memo(function TaskboardCard({
  shell,
  task,
  canvasTitle,
  onOpenCanvas,
  onQuickAction,
  environmentId,
  isDragging,
  isDropBefore,
  isLaunching,
  isFirst,
  isLast,
  canReorder = true,
  canLaunch = true,
  readOnly = false,
  onOpen,
  onLaunch,
  onNavigateThread,
  onMove,
  onShift,
  onDragStart,
  onDragOverCard,
  onDragEnd,
}: TaskboardCardProps) {
  const gt = useGT();
  const m = useMessages();
  const [pending, setPending] = useState(false);

  const canAct = !readOnly && canLaunch && task.status !== "done";
  const hasThread = task.currentThreadId.trim().length > 0 && task.status !== "done";
  const hasPr = isSafeHttpUrl(task.prUrl);
  const { unresolvedBlockerIds, mutualIds } = task.linkSummary;
  const nextStepText = task.nextStep.trim();
  const parkReason = task.status === "parked" ? task.parkReason.trim() : "";
  const faceSummary = nextStepText || (!parkReason ? task.closeSummary.trim() : "");

  const hasException = parkReason !== "" || unresolvedBlockerIds.length > 0 || mutualIds.length > 0;
  const columnLabel = (status: ActiveStatus) =>
    status === "todo" ? gt`To do` : status === "doing" ? gt`In progress` : gt`Parked`;

  const handleCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(task.id);
    }
  };

  const handleCopyPrompt = async () => {
    try {
      const copied = await writeTextToClipboard(
        buildTaskRelayPrompt(task),
        namedClipboardTarget("task prompt"),
      );
      if (!copied) return;
      toastManager.add({ type: "success", title: m(msg`Copied task prompt for AI`) });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: error instanceof Error ? error.message : m(msg`Failed to copy task prompt`),
      });
    }
  };

  const runQuickAction = (status: "done" | "parked" | "todo") => {
    setPending(true);
    void onQuickAction(task.id, status).finally(() => setPending(false));
  };

  return (
    <article
      draggable={canReorder}
      tabIndex={0}
      aria-label={`#${task.id} ${task.title}`}
      data-task-id={task.id}
      data-dragging={isDragging ? "true" : undefined}
      data-drop-before={isDropBefore ? "true" : undefined}
      onClick={(event) => {
        // Menu items live in a portal: their clicks bubble here through React, not the DOM.
        if (event.currentTarget.contains(event.target as Node)) onOpen(task.id);
      }}
      onKeyDown={handleCardKeyDown}
      onDragStart={canReorder ? (event) => onDragStart(task.id, event) : undefined}
      onDragOver={canReorder ? (event) => onDragOverCard(task.id, event) : undefined}
      onDragEnd={canReorder ? onDragEnd : undefined}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left shadow-xs/5 outline-none transition-colors hover:border-foreground/20 hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isDragging && "opacity-50",
        isDropBefore &&
          "before:pointer-events-none before:absolute before:-top-1.5 before:inset-x-2 before:h-0.5 before:rounded-full before:bg-primary",
      )}
    >
      <div className="flex items-start gap-2">
        <h3 className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug font-medium wrap-anywhere text-foreground">
          <span className="mr-1.5 font-mono text-xs font-normal text-muted-foreground tabular-nums">
            #{task.id}
          </span>
          {task.title}
        </h3>
        <div className="-my-0.5 -mr-1 flex shrink-0 items-center">
          {canAct ? (
            <div className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden">
              {(["done", task.status === "parked" ? "todo" : "parked"] as const).map((status) => {
                const label =
                  status === "done" ? gt`Mark done` : status === "parked" ? gt`Park` : gt`Resume`;
                return (
                  <Tooltip key={status}>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          disabled={pending}
                          aria-label={label}
                          onClick={(event) => {
                            event.stopPropagation();
                            runQuickAction(status);
                          }}
                        />
                      }
                    >
                      {status === "done" ? (
                        <CheckIcon />
                      ) : status === "parked" ? (
                        <PauseCircleIcon />
                      ) : (
                        <RotateCcwIcon />
                      )}
                    </TooltipTrigger>
                    <TooltipPopup>{label}</TooltipPopup>
                  </Tooltip>
                );
              })}
            </div>
          ) : null}
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Actions for task #${{ id: task.id }}`}
                  onClick={(event) => event.stopPropagation()}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end" width="content">
              {canAct && canReorder ? (
                <>
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T context="taskboard card menu, followed by column names">Move to</T>
                    </MenuGroupLabel>
                    {MOVE_TARGETS.filter((status) => status !== task.status).map((status) => (
                      <MenuItem key={status} inset onClick={() => onMove(task.id, status)}>
                        {columnLabel(status)}
                      </MenuItem>
                    ))}
                  </MenuGroup>
                  <MenuItem disabled={isFirst} onClick={() => onShift(task.id, -1)}>
                    <ArrowUpIcon />
                    <T context="taskboard card order">Move up</T>
                  </MenuItem>
                  <MenuItem disabled={isLast} onClick={() => onShift(task.id, 1)}>
                    <ArrowDownIcon />
                    <T context="taskboard card order">Move down</T>
                  </MenuItem>
                  <MenuSeparator />
                </>
              ) : null}
              {canAct ? (
                <>
                  <MenuItem disabled={pending} onClick={() => runQuickAction("done")}>
                    <CheckIcon />
                    <T>Mark done</T>
                  </MenuItem>
                  {canReorder ? null : (
                    <MenuItem
                      disabled={pending}
                      onClick={() => runQuickAction(task.status === "parked" ? "todo" : "parked")}
                    >
                      {task.status === "parked" ? <RotateCcwIcon /> : <PauseCircleIcon />}
                      {task.status === "parked" ? gt`Resume` : gt`Park`}
                    </MenuItem>
                  )}
                </>
              ) : null}
              <MenuItem onClick={() => void handleCopyPrompt()}>
                <CopyIcon />
                <T>Copy prompt for AI</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {faceSummary ? (
        <p className="line-clamp-1 min-w-0 text-xs text-muted-foreground">
          {nextStepText ? (
            <T context="taskboard card next step">
              Next: <Var>{faceSummary}</Var>
            </T>
          ) : (
            faceSummary
          )}
        </p>
      ) : null}

      {/* On a narrow card the action drops under the facts instead of squeezing them out. */}
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
        <div className="flex min-w-28 flex-1 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
          {hasThread ? (
            <TaskThreadLink
              shell={shell}
              task={task}
              environmentId={environmentId}
              onNavigateThread={onNavigateThread}
            />
          ) : null}
          {task.repo.trim() ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <FolderGit2Icon aria-hidden className="size-3 shrink-0" />
              <span className="max-w-32 truncate">{task.repo}</span>
            </span>
          ) : null}
          {task.canvasId !== null ? (
            <button
              type="button"
              disabled={!canLaunch}
              className="inline-flex min-w-0 items-center gap-1 rounded outline-none enabled:cursor-pointer enabled:hover:text-foreground enabled:hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={(event) => {
                event.stopPropagation();
                if (task.canvasId !== null) onOpenCanvas(task.canvasId);
              }}
            >
              <NetworkIcon aria-hidden className="size-3 shrink-0" />
              <span className="max-w-32 truncate">{canvasTitle ?? `#${task.canvasId}`}</span>
            </button>
          ) : null}
          {task.relayCount > 0 ? (
            <span className="inline-flex items-center gap-1">
              <Repeat2Icon aria-hidden className="size-3 shrink-0" />
              <T>
                <Var>{task.relayCount}</Var> relays
              </T>
            </span>
          ) : null}
          {task.commitCount > 0 ? (
            <span className="inline-flex items-center gap-1">
              <GitCommitHorizontalIcon aria-hidden className="size-3 shrink-0" />
              <T>
                <Var>{task.commitCount}</Var> commits
              </T>
            </span>
          ) : null}
          {hasPr ? (
            <a
              href={task.prUrl.trim()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
              onDragStart={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
            >
              <PullRequestGlyph.pullRequest aria-hidden className="size-3 shrink-0" />
              <span>PR</span>
            </a>
          ) : null}
          <TaskUpdatedTime task={task} />
        </div>

        {readOnly ? null : canLaunch ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={isLaunching}
            onClick={(event) => {
              event.stopPropagation();
              onLaunch(task);
            }}
            className="-my-1 -mr-1.5 shrink-0"
          >
            {isLaunching ? (
              <Spinner className="size-3" />
            ) : task.status === "todo" ? (
              <PlayIcon />
            ) : (
              <ArrowUpRightIcon />
            )}
            <span>
              {task.status === "todo" ? (
                <T context="taskboard action">Start</T>
              ) : (
                <T context="taskboard action">Continue</T>
              )}
            </span>
          </Button>
        ) : (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  className="-my-1 -mr-1.5 inline-flex shrink-0"
                  onClick={(event) => event.stopPropagation()}
                >
                  <Button size="xs" variant="ghost" disabled>
                    {task.status === "todo" ? <PlayIcon /> : <ArrowUpRightIcon />}
                    <span>
                      {task.status === "todo" ? (
                        <T context="taskboard action">Start</T>
                      ) : (
                        <T context="taskboard action">Continue</T>
                      )}
                    </span>
                  </Button>
                </span>
              }
            />
            <TooltipPopup side="top">{gt`Direct connection required to start a thread`}</TooltipPopup>
          </Tooltip>
        )}
      </div>

      {hasException ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-warning-foreground tabular-nums">
          {parkReason ? (
            <span className="min-w-0 truncate">
              <T context="taskboard">
                Parked: <Var>{parkReason}</Var>
              </T>
            </span>
          ) : null}
          {unresolvedBlockerIds.length > 0 ? (
            <span>
              {unresolvedBlockerIds.length === 1 ? (
                <T context="taskboard link">
                  Waiting on #<Var>{unresolvedBlockerIds[0]}</Var>
                </T>
              ) : (
                <T context="taskboard link">
                  Waiting on #<Var>{unresolvedBlockerIds[0]}</Var> +
                  <Var>{unresolvedBlockerIds.length - 1}</Var>
                </T>
              )}
            </span>
          ) : null}
          {mutualIds.length > 0 ? (
            <span>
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
    </article>
  );
});
