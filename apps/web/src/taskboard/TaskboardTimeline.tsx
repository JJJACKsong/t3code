import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardEvent,
  TaskboardTask,
  TaskboardRemoteWork,
} from "@t3tools/contracts/taskboard";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CopyIcon,
  GitCommitHorizontalIcon,
  MessageSquareTextIcon,
  PauseCircleIcon,
  PlayIcon,
  PlusCircleIcon,
  RotateCcwIcon,
} from "lucide-react";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowMinuteMs } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import {
  formatTaskRelativeTime,
  remoteWorkLabel,
  isSafeHttpUrl,
  projectTaskTimeline,
  summarizeRemoteWorkAttempts,
} from "@t3tools/client-runtime/taskboard";
import styles from "./taskboardTypography.module.css";

interface TaskboardTimelineProps {
  readonly task: TaskboardTask;
  readonly remoteWork?: readonly TaskboardRemoteWork[] | undefined;
  readonly events: ReadonlyArray<TaskboardEvent>;
  readonly environmentId: EnvironmentId;
  readonly onNavigateThread: (threadId: string, envId?: string, linkedLabel?: string) => void;
}

function eventNodeTone(kind: TaskboardEvent["kind"]): string {
  switch (kind) {
    case "claim":
    case "handoff":
      return "border-primary/30 bg-primary/10 text-primary";
    case "commit":
      return "border-border bg-secondary text-foreground";
    case "park":
      return "border-warning/30 bg-warning-surface text-warning-foreground";
    case "close":
      return "border-success/30 bg-success/10 text-success-foreground";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

function EventNodeIcon({ kind }: { readonly kind: TaskboardEvent["kind"] }) {
  switch (kind) {
    case "claim":
    case "handoff":
      return <PlayIcon className="size-3" />;
    case "commit":
      return <GitCommitHorizontalIcon className="size-3" />;
    case "park":
      return <PauseCircleIcon className="size-3" />;
    case "close":
      return <CheckCircle2Icon className="size-3" />;
    case "reopen":
      return <RotateCcwIcon className="size-3" />;
    case "created":
      return <PlusCircleIcon className="size-3" />;
    case "note":
      return <MessageSquareTextIcon className="size-3" />;
  }
}

export function TaskboardTimeline({
  task,
  events,
  environmentId,
  onNavigateThread,
  remoteWork,
}: TaskboardTimelineProps) {
  const gt = useGT();
  const m = useMessages();
  const resolve = useMessages();
  const nowMs = useNowMinuteMs();
  const ordered = [...events].toSorted((a, b) => a.id - b.id);
  const { roundByEventId } = projectTaskTimeline(task, ordered);
  const attempts = summarizeRemoteWorkAttempts(remoteWork);

  const handleCopy = async (label: string, text: string) => {
    try {
      const ok = await writeTextToClipboard(text, namedClipboardTarget(label));
      if (ok) {
        toastManager.add({
          type: "success",
          title: m(msg`Copied ${{ target: label }}`),
        });
      }
    } catch {
      // Clipboard helper throws user-friendly errors if unavailable
    }
  };

  if (ordered.length === 0 && !remoteWork?.length) {
    return (
      <p className="py-2 text-xs text-muted-foreground">
        <T>No activity recorded yet.</T>
      </p>
    );
  }

  return (
    <ol className="flex flex-col">
      {remoteWork && remoteWork.length > 0 ? (
        <li className="mb-3 min-w-0 rounded-md border border-border bg-muted/30 p-2.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              {attempts.hasHistory ? (
                <T>
                  Attempt comparison (<Var>{remoteWork.length}</Var>)
                </T>
              ) : (
                <T>Remote attempt</T>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {attempts.unstoppedCount > 0 ? (
                <Badge variant="warning" size="sm">
                  <T>Stop unconfirmed</T>
                </Badge>
              ) : null}
              {attempts.pendingRequestCount > 0 ? (
                <Badge variant="warning" size="sm">
                  <T>
                    Pending requests (<Var>{attempts.pendingRequestCount}</Var>)
                  </T>
                </Badge>
              ) : null}
            </div>
          </div>
          <div data-testid="remote-work-comparison" className="flex flex-col gap-2">
            {remoteWork.map((work, idx) => {
              const isLatest = idx === 0;
              const pendingCount = work.pendingRequests?.length ?? 0;
              return (
                <div
                  key={`${work.environmentId}:${work.id}`}
                  data-testid={`remote-work-attempt-${work.id}`}
                  className={cn(
                    "min-w-0 rounded-md border p-2",
                    isLatest ? "border-primary/40 bg-background" : "border-border/70 bg-muted/40",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onNavigateThread(work.threadId, work.environmentId, work.label)}
                    className="flex w-full min-w-0 flex-wrap items-center gap-1.5 text-left text-xs hover:underline"
                  >
                    <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                    <Badge variant={isLatest ? "info" : "secondary"} size="sm">
                      {isLatest ? <T>Latest</T> : <T>Prior</T>}
                    </Badge>
                    <span className="truncate font-medium">{work.label}</span>
                    <span className="font-mono text-3xs text-muted-foreground">
                      {work.id.slice(0, 8)}
                    </span>
                    <span
                      className={cn(
                        "font-medium",
                        work.status === "failed"
                          ? "text-destructive"
                          : work.status === "waiting"
                            ? "text-warning-foreground"
                            : "text-foreground",
                      )}
                    >
                      {remoteWorkLabel(work, resolve)}
                    </span>
                    <span className="ml-auto text-muted-foreground tabular-nums">
                      {formatTaskRelativeTime(work.updatedAt, nowMs, resolve)}
                    </span>
                  </button>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-3xs text-muted-foreground">
                    <span>{work.environmentId}</span>
                    {work.startedAt ? (
                      <span>
                        <T>Started</T> {formatTaskRelativeTime(work.startedAt, nowMs, resolve)}
                      </span>
                    ) : null}
                    {work.completedAt ? (
                      <span>
                        <T>Completed</T> {formatTaskRelativeTime(work.completedAt, nowMs, resolve)}
                      </span>
                    ) : null}
                    {work.stoppedThere === false ? (
                      <Badge variant="warning" size="sm">
                        <T>Not confirmed stopped</T>
                      </Badge>
                    ) : null}
                    {pendingCount > 0 ? (
                      <Badge variant="warning" size="sm">
                        {work.pendingRequests
                          ?.map((req) =>
                            req.kind === "approval" ? gt`Approval pending` : gt`Input pending`,
                          )
                          .join(" · ")}
                      </Badge>
                    ) : null}
                  </div>
                  {work.summary ? (
                    <p className="mt-1.5 max-h-40 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap break-words select-text">
                      {work.summary}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </li>
      ) : null}
      {ordered.map((event, index) => {
        const isLast = index === ordered.length - 1;
        const round = roundByEventId.get(event.id);
        const targetEnvId = event.envId.trim() || environmentId;
        const prSafe = isSafeHttpUrl(event.prUrl);

        return (
          <li
            key={event.id}
            className={cn("relative flex flex-col gap-1.5 pl-8.5", !isLast && "pb-4")}
          >
            {/* Vertical connector line */}
            {!isLast ? (
              <span aria-hidden className="absolute top-6 bottom-0 left-3 w-px bg-border" />
            ) : null}

            {/* 24x24 event node centered with min-h-6 headline */}
            <span
              aria-hidden
              className={cn(
                "absolute top-0 left-0 flex size-6 items-center justify-center rounded-full border",
                eventNodeTone(event.kind),
              )}
            >
              <EventNodeIcon kind={event.kind} />
            </span>

            {/* Header: headline + actor badge + time */}
            <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-foreground">
                  {event.kind === "claim" || event.kind === "handoff" ? (
                    round === 1 ? (
                      <T>Relay #1 · Main thread claimed</T>
                    ) : (
                      <T>
                        Relay #<Var>{round ?? 2}</Var> · Session handoff
                      </T>
                    )
                  ) : event.kind === "commit" ? (
                    <T>Commit recorded</T>
                  ) : event.kind === "note" ? (
                    <T>Progress note</T>
                  ) : event.kind === "park" ? (
                    <T>Task parked</T>
                  ) : event.kind === "close" ? (
                    <T>Closed</T>
                  ) : event.kind === "reopen" ? (
                    <T>Reopened</T>
                  ) : (
                    <T>Created</T>
                  )}
                </span>
                <Badge variant="secondary" size="sm">
                  {event.actor === "agent" ? <T>Agent</T> : <T>User</T>}
                </Badge>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatTaskRelativeTime(event.createdAt, nowMs, resolve)}
              </span>
            </div>

            {/* Body text (15px / 1.75) */}
            {event.message.trim() ? (
              <p className={cn(styles.drawerBodyText, "whitespace-pre-wrap text-foreground")}>
                {event.message}
              </p>
            ) : null}

            {/* Metadata row: chips on left, strictly aligned action buttons on right */}
            {event.repo.trim() ||
            event.commitSha.trim() ||
            event.threadId.trim() ||
            event.prUrl.trim() ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {event.repo.trim() ? (
                    <Badge variant="secondary" size="sm">
                      {event.repo}
                    </Badge>
                  ) : null}
                  {event.commitSha.trim() ? (
                    <Button
                      size="micro"
                      variant="outline"
                      onClick={() => void handleCopy("commit SHA", event.commitSha)}
                    >
                      <span className="font-mono tabular-nums">{event.commitSha.slice(0, 7)}</span>
                      <CopyIcon />
                    </Button>
                  ) : null}
                  {event.threadTitle.trim() ? (
                    <Badge variant="secondary" size="sm">
                      <span className="max-w-48 truncate">{event.threadTitle}</span>
                    </Badge>
                  ) : null}
                  {event.prUrl.trim() ? (
                    prSafe ? (
                      <Badge
                        variant="info"
                        size="sm"
                        render={
                          <a href={event.prUrl.trim()} target="_blank" rel="noopener noreferrer" />
                        }
                      >
                        <PullRequestGlyph.pullRequest aria-hidden />
                        <span>PR</span>
                        <ArrowUpRightIcon />
                      </Badge>
                    ) : (
                      <Badge variant="secondary" size="sm">
                        <span className="max-w-48 truncate">{event.prUrl}</span>
                      </Badge>
                    )
                  ) : null}
                </div>

                {event.threadId.trim() ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="compact"
                      variant="outline"
                      onClick={() => onNavigateThread(event.threadId, targetEnvId)}
                    >
                      <span>
                        <T>Open thread</T>
                      </span>
                      <ArrowUpRightIcon />
                    </Button>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="compact"
                            variant="ghost-muted"
                            aria-label={gt`Copy thread ID`}
                            onClick={() => void handleCopy("thread ID", event.threadId)}
                          />
                        }
                      >
                        <span className="font-mono tabular-nums">{event.threadId.slice(0, 8)}</span>
                        <CopyIcon />
                      </TooltipTrigger>
                      <TooltipPopup side="top">{event.threadId}</TooltipPopup>
                    </Tooltip>
                  </div>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
