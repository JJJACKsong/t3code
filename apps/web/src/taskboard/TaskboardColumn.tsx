import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardActiveStatus, TaskboardTask } from "@t3tools/contracts/taskboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { taskMoveGroups } from "@t3tools/client-runtime/taskboard";
import { T, useGT } from "gt-react";
import { CircleDotIcon, PauseCircleIcon, PlayCircleIcon, PlusIcon } from "lucide-react";
import { memo, useRef, useState, type DragEvent, type FormEvent, type RefObject } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { TaskboardCard } from "./TaskboardCard";
import { resolveShiftBeforeTaskId } from "./taskboard.logic";

interface TaskboardColumnProps {
  readonly status: typeof TaskboardActiveStatus.Type;
  readonly waitingIds: ReadonlySet<number>;
  readonly taskThreads?: ReadonlyMap<string, EnvironmentThreadShell | null>;
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly repos?: ReadonlyArray<string>;
  readonly canvasTitleById: ReadonlyMap<number, string>;
  readonly onOpenCanvas: (id: number) => void;
  readonly onQuickAction: (id: number, status: "done" | "parked" | "todo") => Promise<void>;
  readonly environmentId: EnvironmentId;
  readonly draggingTaskId: number | null;
  readonly dropTargetStatus: typeof TaskboardActiveStatus.Type | null;
  readonly dropBeforeTaskId: number | null;
  readonly launchingTaskId: number | null;
  readonly canReorder?: boolean | undefined;
  readonly canLaunch?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly quickEntryRef?: RefObject<HTMLInputElement | null>;
  readonly onQuickCreate?: (raw: string) => Promise<boolean>;
  readonly onOpenTask: (taskId: number) => void;
  readonly onLaunchTask: (task: TaskboardTask) => void;
  readonly onNavigateThread: (threadId: string, envId?: string) => void;
  /** Moves a card without dragging: to the end of a column, or before one of its cards. */
  readonly onMoveTask: (
    taskId: number,
    status: typeof TaskboardActiveStatus.Type,
    beforeTaskId: number | null,
  ) => void;
  readonly onDragStartCard: (taskId: number, event: DragEvent<HTMLElement>) => void;
  readonly onDragOverCard: (
    status: typeof TaskboardActiveStatus.Type,
    taskId: number,
    event: DragEvent<HTMLElement>,
  ) => void;
  readonly onDragOverColumn: (
    status: typeof TaskboardActiveStatus.Type,
    event: DragEvent<HTMLElement>,
  ) => void;
  readonly onDragLeaveColumn: (
    status: typeof TaskboardActiveStatus.Type,
    event: DragEvent<HTMLElement>,
  ) => void;
  readonly onDropColumn: (
    status: typeof TaskboardActiveStatus.Type,
    event: DragEvent<HTMLElement>,
  ) => void;
  readonly onDragEndCard: () => void;
}

export const TaskboardColumn = memo(function TaskboardColumn({
  status,
  tasks,
  taskThreads,
  waitingIds,
  repos = [],
  canvasTitleById,
  onOpenCanvas,
  onQuickAction,
  environmentId,
  draggingTaskId,
  dropTargetStatus,
  dropBeforeTaskId,
  launchingTaskId,
  canReorder = true,
  canLaunch = true,
  readOnly = false,
  quickEntryRef,
  onQuickCreate,
  onOpenTask,
  onLaunchTask,
  onNavigateThread,
  onMoveTask,
  onDragStartCard,
  onDragOverCard,
  onDragOverColumn,
  onDragLeaveColumn,
  onDropColumn,
  onDragEndCard,
}: TaskboardColumnProps) {
  const gt = useGT();
  const [draftTitle, setDraftTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = quickEntryRef ?? localInputRef;

  const [focused, setFocused] = useState(false);
  const [cursor, setCursor] = useState(0);
  const suggestions =
    focused && /^@\S*$/.test(draftTitle)
      ? repos
          .filter(
            (repo) =>
              !/\s/.test(repo) && repo.toLowerCase().startsWith(draftTitle.slice(1).toLowerCase()),
          )
          .slice(0, 8)
      : [];
  const complete = (repo: string) => {
    setDraftTitle("@" + repo + " ");
    inputRef.current?.focus();
  };
  const isDropTarget = canReorder && dropTargetStatus === status;
  const { groupFor } = taskMoveGroups(
    tasks.map((task) => task.id),
    waitingIds,
  );
  const handleShift = (taskId: number, direction: -1 | 1) => {
    const target = resolveShiftBeforeTaskId(groupFor(taskId), taskId, direction);
    if (target) onMoveTask(taskId, status, target.beforeTaskId);
  };

  const handleQuickSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!onQuickCreate || submitting) return;
    const raw = draftTitle;
    if (!raw.trim()) return;
    setSubmitting(true);
    const created = await onQuickCreate(raw);
    setSubmitting(false);
    if (created) {
      setDraftTitle("");
    }
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        const end = el.value.length;
        el.setSelectionRange(end, end);
      }
    });
  };

  return (
    <section
      data-column-status={status}
      data-drop-active={isDropTarget ? "true" : undefined}
      onDragOver={(event) => onDragOverColumn(status, event)}
      onDragLeave={(event) => onDragLeaveColumn(status, event)}
      onDrop={(event) => onDropColumn(status, event)}
      className={cn(
        "flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-xl border border-border bg-muted/40 p-2.5 transition-colors dark:bg-card/30",
        isDropTarget && "border-primary/60 bg-primary/4 dark:bg-primary/8",
      )}
    >
      {/* Column Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 px-1 pt-0.5">
        <div className="flex items-center gap-2">
          {status === "todo" ? (
            <CircleDotIcon aria-hidden className="size-4 text-muted-foreground" />
          ) : status === "doing" ? (
            <PlayCircleIcon aria-hidden className="size-4 text-primary" />
          ) : (
            <PauseCircleIcon aria-hidden className="size-4 text-warning-foreground" />
          )}
          <h2 className="text-sm font-semibold text-foreground">
            {status === "todo" ? (
              <T>To do</T>
            ) : status === "doing" ? (
              <T>In progress</T>
            ) : (
              <T>Parked</T>
            )}
          </h2>
        </div>
        <Badge variant="secondary" size="sm">
          <span className="font-mono tabular-nums">{tasks.length}</span>
        </Badge>
      </header>

      {/* Quick Entry (To do column only) */}
      {status === "todo" && onQuickCreate && !readOnly ? (
        <form className="relative shrink-0" onSubmit={(event) => void handleQuickSubmit(event)}>
          <InputGroup>
            <InputGroupInput
              ref={inputRef}
              type="text"
              size="sm"
              value={draftTitle}
              disabled={submitting}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(event) => {
                setCursor(0);
                setFocused(true);
                setDraftTitle(event.target.value);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || !suggestions.length) return;
                if (e.key === "Escape") {
                  setFocused(false);
                  return;
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setCursor(
                    (cursor + (e.key === "ArrowDown" ? 1 : -1) + suggestions.length) %
                      suggestions.length,
                  );
                }
                if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
                  e.preventDefault();
                  complete(suggestions[cursor] ?? suggestions[0]!);
                }
              }}
              placeholder={gt`Quick add to-do (supports @repo title)…`}
              aria-label={gt`Quick add to-do`}
            />
            <InputGroupAddon align="inline-end">
              <Button
                type="submit"
                size="icon-xs"
                variant="default"
                disabled={submitting || !draftTitle.trim()}
                aria-label={gt`Add task`}
              >
                {submitting ? <Spinner className="size-3.5" /> : <PlusIcon />}
              </Button>
            </InputGroupAddon>
          </InputGroup>
          {suggestions.length > 0 && (
            <div className="absolute inset-x-0 top-full z-20 rounded-lg border bg-popover p-1 shadow-md">
              {suggestions.map((repo, i) => (
                <button
                  type="button"
                  key={repo}
                  className={cn(
                    "block w-full truncate rounded px-2 py-1 text-left text-xs hover:bg-accent",
                    i === cursor && "bg-accent",
                  )}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => complete(repo)}
                >
                  @{repo}
                </button>
              ))}
            </div>
          )}
        </form>
      ) : null}

      {/* Card List */}
      <div className="-mr-1.5 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-y-contain pr-1.5 pb-1">
        {tasks.length === 0 ? (
          <div
            className={cn(
              "rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground",
              isDropTarget && "border-primary text-primary",
            )}
          >
            {status === "todo" ? (
              <T>No queued tasks. Add one above or drag cards here.</T>
            ) : status === "doing" ? (
              <T>Nothing in progress yet. Click Start on a to-do card.</T>
            ) : (
              <T>No parked tasks right now.</T>
            )}
          </div>
        ) : (
          tasks.map((task) => (
            <TaskboardCard
              canvasTitle={
                task.canvasId !== null ? (canvasTitleById.get(task.canvasId) ?? null) : null
              }
              onOpenCanvas={onOpenCanvas}
              onQuickAction={onQuickAction}
              key={task.id}
              task={task}
              shell={taskThreads?.get(task.currentThreadId.trim()) ?? null}
              environmentId={environmentId}
              isDragging={draggingTaskId === task.id}
              isDropBefore={isDropTarget && dropBeforeTaskId === task.id}
              isLaunching={launchingTaskId === task.id}
              isFirst={groupFor(task.id)[0] === task.id}
              isLast={groupFor(task.id).at(-1) === task.id}
              onMove={(taskId, nextStatus) => onMoveTask(taskId, nextStatus, null)}
              onShift={handleShift}
              canReorder={canReorder}
              canLaunch={canLaunch}
              readOnly={readOnly}
              onOpen={onOpenTask}
              onLaunch={onLaunchTask}
              onNavigateThread={onNavigateThread}
              onDragStart={onDragStartCard}
              onDragOverCard={(cardId, event) => onDragOverCard(status, cardId, event)}
              onDragEnd={onDragEndCard}
            />
          ))
        )}
      </div>
    </section>
  );
});
