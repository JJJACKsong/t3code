import type { EnvironmentId, TaskboardTask } from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, CopyIcon, PlayIcon } from "lucide-react";
import { memo, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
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

interface TaskboardCardProps {
  readonly task: TaskboardTask;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly isDragging: boolean;
  readonly isDropBefore: boolean;
  readonly isLaunching: boolean;
  readonly onOpen: (taskId: number) => void;
  readonly onLaunch: (task: TaskboardTask) => void;
  readonly onNavigateThread: (threadId: string, envId?: string) => void;
  readonly onDragStart: (taskId: number, event: DragEvent<HTMLElement>) => void;
  readonly onDragOverCard: (taskId: number, event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}

export const TaskboardCard = memo(function TaskboardCard({
  task,
  environmentId,
  nowMs,
  isDragging,
  isDropBefore,
  isLaunching,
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

  const stale = isStaleDoingTask(task, nowMs);
  const relativeTime = formatTaskRelativeTime(task.updatedAt, nowMs, resolve);
  const hasPr = isSafeHttpUrl(task.prUrl);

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
      draggable
      tabIndex={0}
      aria-label={`#${task.id} ${task.title}`}
      data-task-id={task.id}
      data-dragging={isDragging ? "true" : undefined}
      data-drop-before={isDropBefore ? "true" : undefined}
      onClick={() => onOpen(task.id)}
      onKeyDown={handleCardKeyDown}
      onDragStart={(event) => onDragStart(task.id, event)}
      onDragOver={(event) => onDragOverCard(task.id, event)}
      onDragEnd={onDragEnd}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-2 rounded-lg border border-border bg-card p-3.5 text-left shadow-xs/5 outline-none transition-colors hover:border-foreground/20 hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isDragging && "scale-[0.98] opacity-50",
        isDropBefore &&
          "before:pointer-events-none before:absolute before:-top-1.5 before:inset-x-2 before:h-0.5 before:rounded-full before:bg-primary",
      )}
    >
      {/* Top row: #id + repo badge + copy AI prompt */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground tabular-nums">
            #{task.id}
          </span>
          {task.repo.trim() ? (
            <Badge variant="secondary" size="sm">
              <span className="max-w-36 truncate">{task.repo}</span>
            </Badge>
          ) : null}
        </div>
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

      {/* Title (max 2 lines) */}
      <h3 className="line-clamp-2 text-sm leading-snug font-medium text-foreground wrap-anywhere">
        {task.title}
      </h3>

      {/* Single-line hint: parkReason takes priority when parked, else nextStep */}
      {task.status === "parked" && task.parkReason.trim() ? (
        <p className="truncate text-xs text-warning-foreground">
          <T context="taskboard">
            Parked: <Var>{task.parkReason}</Var>
          </T>
        </p>
      ) : task.nextStep.trim() ? (
        <p className="truncate text-xs text-muted-foreground">
          <T context="taskboard">
            Next: <Var>{task.nextStep}</Var>
          </T>
        </p>
      ) : null}

      {/* Footer metadata & primary action */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>
            <T>
              <Var>{task.relayCount}</Var> relays
            </T>
          </span>
          <span aria-hidden>·</span>
          <span>
            <T>
              <Var>{task.commitCount}</Var> commits
            </T>
          </span>
          {hasPr ? (
            <>
              <span aria-hidden>·</span>
              <Badge variant="outline" size="sm">
                PR
              </Badge>
            </>
          ) : null}
          {relativeTime ? (
            <>
              <span aria-hidden>·</span>
              <span className={cn(stale && "font-medium text-warning-foreground")}>
                {stale ? (
                  <T>
                    <Var>{relativeTime}</Var> · Needs push
                  </T>
                ) : (
                  relativeTime
                )}
              </span>
            </>
          ) : null}
          {task.currentThreadId.trim() && task.status !== "done" ? (
            <>
              <span aria-hidden>·</span>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onNavigateThread(task.currentThreadId, environmentId);
                }}
                className="inline-flex max-w-32 cursor-pointer items-center truncate rounded px-1 py-0.5 font-mono text-xs text-primary outline-none hover:bg-accent hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="truncate">
                  {task.currentThreadTitle.trim() || task.currentThreadId.slice(0, 8)}
                </span>
              </button>
            </>
          ) : null}
        </div>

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
      </div>
    </article>
  );
});
