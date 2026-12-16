import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import type { ThreadId } from "@t3tools/contracts";
import { useQuietThreadShell } from "~/state/entities";
import { NetworkIcon, PauseCircleIcon, RotateCcwIcon } from "lucide-react";
import type { EnvironmentId, TaskboardTask } from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  CornerDownRightIcon,
  FolderGit2Icon,
  GitCommitHorizontalIcon,
  PlayIcon,
  Repeat2Icon,
} from "lucide-react";
import { memo, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import {
  buildTaskRelayPrompt,
  formatTaskRelativeTime,
  isSafeHttpUrl,
  isStaleDoingTask,
} from "./taskboard.logic";
import styles from "./taskboardTypography.module.css";

interface TaskboardCardProps {
  readonly task: TaskboardTask;
  readonly canvasTitle: string | null;
  readonly onOpenCanvas: (id: number) => void;
  readonly onQuickAction: (id: number, status: "done" | "parked" | "todo") => Promise<void>;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly isDragging: boolean;
  readonly isDropBefore: boolean;
  readonly isLaunching: boolean;
  readonly canReorder?: boolean | undefined;
  readonly canLaunch?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly onOpen: (taskId: number) => void;
  readonly onLaunch: (task: TaskboardTask) => void;
  readonly onNavigateThread: (threadId: string, envId?: string) => void;
  readonly onDragStart: (taskId: number, event: DragEvent<HTMLElement>) => void;
  readonly onDragOverCard: (taskId: number, event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}

export const TaskboardCard = memo(function TaskboardCard({
  task,
  canvasTitle,
  onOpenCanvas,
  onQuickAction,
  environmentId,
  nowMs,
  isDragging,
  isDropBefore,
  isLaunching,
  canReorder = true,
  canLaunch = true,
  readOnly = false,
  onOpen,
  onLaunch,
  onNavigateThread,
  onDragStart,
  onDragOverCard,
  onDragEnd,
}: TaskboardCardProps) {
  const gt = useGT();
  const resolve = useMessages();
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const active = task.status === "doing" && task.currentThreadId.trim().length > 0;
  const shell = useQuietThreadShell(
    active ? scopeThreadRef(environmentId, task.currentThreadId as ThreadId) : null,
  );
  const waiting = shell?.hasPendingUserInput || shell?.hasPendingApprovals;
  const running = threadRuntimeIsActive(shell?.runtime);
  const stateLabel = waiting ? gt("Waiting for input") : running ? gt("Running") : gt("Idle");
  const [pending, setPending] = useState(false);
  const stale = isStaleDoingTask(task, nowMs);
  const relativeTime = formatTaskRelativeTime(task.updatedAt, nowMs, resolve);
  const hasPr = isSafeHttpUrl(task.prUrl);
  const { unresolvedBlockerIds, mutualIds, relatedCount } = task.linkSummary;
  const hasLinkBadges = unresolvedBlockerIds.length > 0 || mutualIds.length > 0 || relatedCount > 0;

  const handleCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(task.id);
    }
  };

  const handleCopyPrompt = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    try {
      const copied = await writeTextToClipboard(
        buildTaskRelayPrompt(task),
        namedClipboardTarget("task prompt"),
      );
      if (!copied) return;
      setCopiedPrompt(true);
      toastManager.add({
        type: "success",
        title: m(msg("Copied task prompt for AI")),
      });
      setTimeout(() => setCopiedPrompt(false), 1500);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: error instanceof Error ? error.message : m(msg("Failed to copy task prompt")),
      });
    }
  };

  return (
    <article
      draggable={canReorder}
      tabIndex={0}
      aria-label={`#${task.id} ${task.title}`}
      data-task-id={task.id}
      data-dragging={isDragging ? "true" : undefined}
      data-drop-before={isDropBefore ? "true" : undefined}
      onClick={() => onOpen(task.id)}
      onKeyDown={handleCardKeyDown}
      onDragStart={canReorder ? (event) => onDragStart(task.id, event) : undefined}
      onDragOver={canReorder ? (event) => onDragOverCard(task.id, event) : undefined}
      onDragEnd={canReorder ? onDragEnd : undefined}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-3 rounded-xl border border-border bg-card p-5 text-left shadow-xs/5 outline-none transition-colors hover:border-foreground/20 hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isDragging && "scale-[0.98] opacity-50",
        isDropBefore &&
          "before:pointer-events-none before:absolute before:-top-1.5 before:inset-x-2 before:h-0.5 before:rounded-full before:bg-primary",
      )}
    >
      {/* Top row: #id + repo badge + copy AI prompt */}
      <div className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground tabular-nums">
            #{task.id}
          </span>
          {task.repo.trim() ? (
            <Badge variant="secondary" size="sm">
              <FolderGit2Icon aria-hidden />
              <span className="max-w-36 truncate">{task.repo}</span>
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center">
          {!readOnly && canLaunch && task.status !== "done" && (
            <div className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
              {(["done", task.status === "parked" ? "todo" : "parked"] as const).map((status) => {
                const label =
                  status === "done"
                    ? gt("Mark done")
                    : status === "parked"
                      ? gt("Park")
                      : gt("Resume");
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
                            setPending(true);
                            void onQuickAction(task.id, status).finally(() => setPending(false));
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
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt("Copy prompt for AI")}
                  onClick={(event) => void handleCopyPrompt(event)}
                />
              }
            >
              {copiedPrompt ? <CheckIcon className="text-success-foreground" /> : <CopyIcon />}
            </TooltipTrigger>
            <TooltipPopup side="top">{gt("Copy prompt for AI")}</TooltipPopup>
          </Tooltip>
        </div>
      </div>
      {task.canvasId !== null && (
        <button
          type="button"
          disabled={!canLaunch}
          className="inline-flex max-w-full items-center gap-1 self-start rounded-full bg-muted px-2 py-1 text-xs enabled:hover:underline"
          onClick={(event) => {
            event.stopPropagation();
            if (task.canvasId !== null) onOpenCanvas(task.canvasId);
          }}
        >
          <NetworkIcon className="size-3 shrink-0" />
          <span className="truncate">{canvasTitle ?? `#${task.canvasId}`}</span>
        </button>
      )}

      {/* Title (15px / 1.45, max 2 lines) */}
      <h3 className={cn(styles.cardTitle, "line-clamp-2 text-foreground")}>{task.title}</h3>

      {/* Single-line hint (13px / 1.5, high-contrast) */}
      {task.status === "parked" && task.parkReason.trim() ? (
        <p className={cn(styles.cardHint, "truncate text-warning-foreground")}>
          <T context="taskboard">
            Parked: <Var>{task.parkReason}</Var>
          </T>
        </p>
      ) : task.nextStep.trim() ? (
        <p className={cn(styles.cardHint, "truncate text-foreground/75")}>
          <T context="taskboard">
            Next: <Var>{task.nextStep}</Var>
          </T>
        </p>
      ) : null}

      {/* Metadata icons + primary action */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Repeat2Icon aria-hidden className="size-3.5 shrink-0" />
            <T>
              <Var>{task.relayCount}</Var> relays
            </T>
          </span>
          <span className="inline-flex items-center gap-1">
            <GitCommitHorizontalIcon aria-hidden className="size-3.5 shrink-0" />
            <T>
              <Var>{task.commitCount}</Var> commits
            </T>
          </span>
          {hasPr ? (
            <Badge variant="outline" size="sm">
              <PullRequestGlyph.pullRequest aria-hidden />
              <span>PR</span>
            </Badge>
          ) : null}
          {relativeTime ? (
            <span
              className={cn(
                "inline-flex items-center gap-1",
                stale && "font-medium text-warning-foreground",
              )}
            >
              <ClockIcon aria-hidden className="size-3.5 shrink-0" />
              {stale ? (
                <T>
                  <Var>{relativeTime}</Var> · Needs push
                </T>
              ) : (
                relativeTime
              )}
            </span>
          ) : null}
        </div>

        {!readOnly ? (
          canLaunch ? (
            <Button
              size="xs"
              variant={task.status === "todo" ? "default" : "outline"}
              disabled={isLaunching}
              onClick={(event) => {
                event.stopPropagation();
                onLaunch(task);
              }}
              className="shrink-0"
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
                    className="inline-flex shrink-0"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Button
                      size="xs"
                      variant={task.status === "todo" ? "default" : "outline"}
                      disabled
                      className="shrink-0"
                    >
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
              <TooltipPopup side="top">
                {gt("Direct connection required to start a thread")}
              </TooltipPopup>
            </Tooltip>
          )
        ) : null}
      </div>

      {/* Dedicated single-line active thread link (prevents dangling middots on wrap) */}
      {task.currentThreadId.trim() && task.status !== "done" ? (
        <div className="border-t border-border/60 pt-2">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onNavigateThread(task.currentThreadId, environmentId);
            }}
            className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-xs font-medium text-primary outline-none hover:bg-accent hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {active && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      aria-label={stateLabel}
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        waiting
                          ? "bg-warning"
                          : running
                            ? "animate-pulse bg-primary"
                            : "bg-muted-foreground/50",
                      )}
                    />
                  }
                />
                <TooltipPopup>{stateLabel}</TooltipPopup>
              </Tooltip>
            )}
            <CornerDownRightIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">
              {task.currentThreadTitle.trim() || task.currentThreadId.slice(0, 8)}
            </span>
          </button>
        </div>
      ) : null}

      {hasLinkBadges ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {unresolvedBlockerIds.length > 0 ? (
            <span className="inline-flex items-center rounded-md bg-warning/12 px-1.5 py-0.5 text-2xs font-medium text-warning-foreground tabular-nums">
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
            <span className="inline-flex items-center rounded-md bg-primary/10 px-1.5 py-0.5 text-2xs font-medium text-primary tabular-nums">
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
          {relatedCount > 0 ? (
            <span className="inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground tabular-nums">
              <T context="taskboard link">
                Related <Var>{relatedCount}</Var>
              </T>
            </span>
          ) : null}
        </div>
      ) : null}
    </article>
  );
});
