import type { EnvironmentId, TaskboardActiveStatus, TaskboardTask } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CircleDotIcon, PauseCircleIcon, PlayCircleIcon, PlusIcon } from "lucide-react";
import { memo, useRef, useState, type DragEvent, type FormEvent, type RefObject } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { TaskboardCard } from "./TaskboardCard";

interface TaskboardColumnProps {
  readonly status: typeof TaskboardActiveStatus.Type;
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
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
  environmentId,
  nowMs,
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

  const isDropTarget = canReorder && dropTargetStatus === status;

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
        "flex h-full min-h-0 flex-1 flex-col gap-3.5 overflow-hidden rounded-2xl border border-border bg-muted/40 p-4 transition-colors dark:bg-card/30",
        isDropTarget && "border-primary/60 bg-primary/4 dark:bg-primary/8",
      )}
    >
      {/* Column Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 px-1 py-1">
        <div className="flex items-center gap-2">
          {status === "todo" ? (
            <CircleDotIcon aria-hidden className="size-4 text-muted-foreground" />
          ) : status === "doing" ? (
            <PlayCircleIcon aria-hidden className="size-4 text-primary" />
          ) : (
            <PauseCircleIcon aria-hidden className="size-4 text-warning-foreground" />
          )}
          <h2 className="text-base font-semibold text-foreground">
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
        <form className="shrink-0" onSubmit={(event) => void handleQuickSubmit(event)}>
          <InputGroup>
            <InputGroupInput
              ref={inputRef}
              type="text"
              size="sm"
              value={draftTitle}
              disabled={submitting}
              onChange={(event) => setDraftTitle(event.target.value)}
              placeholder={gt("Quick add to-do (supports @repo title)…")}
              aria-label={gt("Quick add to-do")}
            />
            <InputGroupAddon align="inline-end">
              <Button
                type="submit"
                size="icon-xs"
                variant="default"
                disabled={submitting || !draftTitle.trim()}
                aria-label={gt("Add task")}
              >
                {submitting ? <Spinner className="size-3.5" /> : <PlusIcon />}
              </Button>
            </InputGroupAddon>
          </InputGroup>
        </form>
      ) : null}

      {/* Card List */}
      <div className="-mr-1.5 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain pr-1.5 pb-1">
        {tasks.length === 0 ? (
          <div
            className={cn(
              "rounded-xl border border-dashed border-border px-5 py-10 text-center text-sm leading-relaxed text-muted-foreground",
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
              key={task.id}
              task={task}
              environmentId={environmentId}
              nowMs={nowMs}
              isDragging={draggingTaskId === task.id}
              isDropBefore={isDropTarget && dropBeforeTaskId === task.id}
              isLaunching={launchingTaskId === task.id}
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
