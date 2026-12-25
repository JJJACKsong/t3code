import { useAtomValue } from "@effect/atom-react";
import {
  buildSidebarTodayTimeline,
  type SidebarTodayTimelineEntry,
} from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, ListTodoIcon } from "lucide-react";
import { useState } from "react";
import { useNowMinuteMs } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useQuietThreadProjection } from "~/state/entities";
import { taskboardEnvironment } from "./taskboardAtoms";
import { useLocatedTaskId } from "./taskTreeReveal";
import type { SessionTaskTreeWithSnapshot } from "./useSessionTaskTree";

const SIDEBAR_ACTIVITY_LIMIT = 20;
const EMPTY_ACTIVITY_ATOM = Atom.make(AsyncResult.initial()).pipe(
  Atom.withLabel("web-taskboard:empty-sidebar-activity"),
);

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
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

function startOfTodayIso(nowMs: number): string {
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return today.toISOString();
}

export interface ThreadTaskCardPanelProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly taskTree: Pick<
    SessionTaskTreeWithSnapshot,
    "sessionTasks" | "completed" | "allTasks" | "isEmpty"
  >;
  readonly enabled?: boolean;
}

export function ThreadTaskCardPanel({
  environmentId,
  threadId,
  taskTree,
  enabled = true,
}: ThreadTaskCardPanelProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const locatedTaskId = useLocatedTaskId({ environmentId, threadId });
  const nowMs = useNowMinuteMs();
  const [doneExpanded, setDoneExpanded] = useState(false);

  const sinceIso = startOfTodayIso(nowMs);
  const activityResult = useAtomValue(
    enabled
      ? taskboardEnvironment.activity({
          environmentId,
          input: {
            limit: SIDEBAR_ACTIVITY_LIMIT,
            sinceIso,
            highlightsOnly: true,
          },
        })
      : EMPTY_ACTIVITY_ATOM,
  );
  const projection =
    useQuietThreadProjection(enabled ? { environmentId, threadId } : null)?.projection ?? null;
  const remoteSubagents = (projection?.subagents ?? []).filter(
    (sub) => sub.remoteChild !== undefined,
  );
  const activityItems = AsyncResult.getOrElse(activityResult, () => null)?.items ?? [];
  const activityFailed = AsyncResult.isFailure(activityResult);
  const todayEntries = buildSidebarTodayTimeline({
    activities: activityItems,
    remoteSubagents,
    nowMs,
    limit: 8,
    translate: m,
  });

  if (!enabled) return null;

  const activeTasks: ReadonlyArray<TaskboardTask> = taskTree.sessionTasks.filter(
    (task) => task.status !== "done",
  );
  const doneTaskById = new Map<number, TaskboardTask>();
  for (const task of [...taskTree.sessionTasks, ...taskTree.completed.tasks]) {
    if (task.status === "done") doneTaskById.set(task.id, task);
  }
  const doneTasks: ReadonlyArray<TaskboardTask> = [...doneTaskById.values()];

  const openTaskOnBoard = (taskId?: number | null) => {
    void navigate({
      to: "/board",
      search: taskId
        ? { env: environmentId, view: "board", taskId }
        : { env: environmentId, view: "timeline" },
    });
  };

  if (activeTasks.length === 0 && doneTasks.length === 0 && todayEntries.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={gt`Task cards and today's timeline`}
      data-testid="thread-task-card-panel"
      className="flex flex-col gap-2.5 border-b border-border/65 px-2.5 pt-2.5 pb-2.5"
    >
      <div className="flex min-h-6 items-center justify-between gap-2 px-0.5">
        <span className="inline-flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
          <ListTodoIcon aria-hidden className="size-3.5 shrink-0" />
          <span>
            <T>In progress</T>
          </span>
          {activeTasks.length > 0 ? (
            <span className="rounded bg-muted px-1 py-px font-mono text-3xs tabular-nums">
              {activeTasks.length}
            </span>
          ) : null}
        </span>
      </div>

      {activeTasks.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {activeTasks.map((task) => {
            const hint = task.nextStep.trim() || task.parkReason.trim();
            return (
              <li key={task.id}>
                <button
                  id={`task-tree-row-${task.id}`}
                  type="button"
                  aria-current={locatedTaskId === task.id ? "true" : undefined}
                  onClick={() => openTaskOnBoard(task.id)}
                  className={cn(
                    "flex min-h-8 w-full cursor-pointer flex-col gap-0.5 rounded-lg border border-border/80 bg-card/80 px-2.5 py-1.5 text-left transition-colors hover:border-foreground/20 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    locatedTaskId === task.id && "border-primary/60 bg-primary/8",
                  )}
                >
                  <span className="flex items-start gap-1.5">
                    <span
                      aria-hidden
                      className={cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full",
                        task.status === "doing"
                          ? "bg-primary"
                          : task.status === "parked"
                            ? "bg-warning"
                            : "bg-muted-foreground/60",
                      )}
                    />
                    <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug font-medium text-foreground">
                      <span className="mr-1 font-mono text-3xs font-normal text-muted-foreground tabular-nums">
                        #{task.id}
                      </span>
                      {task.title}
                    </span>
                  </span>
                  {hint ? (
                    <span className="line-clamp-1 pl-3 text-3xs text-muted-foreground">{hint}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-1 text-2xs text-muted-foreground">
          <T>No active task cards</T>
        </p>
      )}

      {doneTasks.length > 0 ? (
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
                Done (<Var>{doneTasks.length}</Var>)
              </T>
            </span>
          </button>
          {doneExpanded ? (
            <ul className="flex flex-col gap-0.5 pl-4">
              {doneTasks.map((task) => (
                <li key={task.id}>
                  <button
                    type="button"
                    onClick={() => openTaskOnBoard(task.id)}
                    className="flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded px-1.5 text-left text-2xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="font-mono text-3xs tabular-nums">#{task.id}</span>
                    <span className="min-w-0 flex-1 truncate line-through opacity-80">
                      {task.title}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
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
            onClick={() => openTaskOnBoard(null)}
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
                    onClick={() => openTaskOnBoard(entry.taskId)}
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
    </section>
  );
}
