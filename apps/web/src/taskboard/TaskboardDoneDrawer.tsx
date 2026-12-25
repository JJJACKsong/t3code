import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ArrowUpRightIcon, RotateCcwIcon, SearchIcon, XIcon } from "lucide-react";
import { useContext, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { toastManager } from "~/components/ui/toast";
import { useNowMinuteMs } from "~/hooks/useNowMinute";
import { formatTaskRelativeTime, isSafeHttpUrl } from "@t3tools/client-runtime/taskboard";
import { taskboardEnvironment } from "./taskboardAtoms";

interface TaskboardDoneDrawerProps {
  readonly environmentId: EnvironmentId;
  readonly targetEnvironmentId?: EnvironmentId | undefined;
  readonly readOnly?: boolean | undefined;
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly onClose: () => void;
  readonly onOpenTask: (taskId: number) => void;
}

export function TaskboardDoneDrawer({
  environmentId,
  targetEnvironmentId,
  readOnly = false,
  tasks,
  onClose,
  onOpenTask,
}: TaskboardDoneDrawerProps) {
  const gt = useGT();
  const m = useMessages();
  const resolve = useMessages();
  const nowMs = useNowMinuteMs();
  const registry = useContext(RegistryContext);
  const [query, setQuery] = useState("");
  const [reopeningId, setReopeningId] = useState<number | null>(null);

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? tasks.filter(
        (task) =>
          task.title.toLowerCase().includes(normalizedQuery) ||
          task.closeSummary.toLowerCase().includes(normalizedQuery) ||
          task.repo.toLowerCase().includes(normalizedQuery),
      )
    : tasks;

  const handleReopen = async (taskId: number) => {
    if (readOnly) return;
    setReopeningId(taskId);
    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.reopen,
      {
        environmentId,
        input: {
          id: taskId,
          status: "todo",
          actor: "user",
          envId: targetEnvironmentId ?? environmentId,
          ...(targetEnvironmentId ? { targetEnvironmentId } : {}),
        },
      },
      { label: "taskboard:reopen", reportFailure: false, reportDefect: true },
    );
    setReopeningId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg`Failed to reopen task`),
      });
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetPopup
        side="right"
        showCloseButton={false}
        aria-label={gt`Done tasks`}
        className="w-full max-w-lg sm:max-w-lg"
      >
        <header className="flex shrink-0 flex-col gap-3 border-b border-border bg-background px-5 pt-4 pb-3.5 max-sm:px-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-foreground tabular-nums">
              <T>
                Done (<Var>{tasks.length}</Var>)
              </T>
            </h2>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Close done drawer`}
              onClick={onClose}
            >
              <XIcon />
            </Button>
          </div>

          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              size="sm"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={gt`Filter completed tasks…`}
              aria-label={gt`Filter completed tasks`}
            />
          </InputGroup>
        </header>

        <div className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-5 py-4 max-sm:px-4">
          {filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
              {tasks.length === 0 ? (
                <T>No completed tasks yet.</T>
              ) : (
                <T>No completed tasks match this filter.</T>
              )}
            </div>
          ) : (
            filtered.map((task) => {
              const closedTime = formatTaskRelativeTime(
                task.closedAt ?? task.updatedAt,
                nowMs,
                resolve,
              );
              const prSafe = isSafeHttpUrl(task.prUrl);
              return (
                <article
                  key={task.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3.5 shadow-xs/5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                        #{task.id}
                      </span>
                      {task.repo.trim() ? (
                        <Badge variant="secondary" size="sm">
                          <span className="max-w-36 truncate">{task.repo}</span>
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      size="compact"
                      variant="outline"
                      disabled={readOnly || reopeningId === task.id}
                      onClick={() => void handleReopen(task.id)}
                    >
                      <RotateCcwIcon />
                      <span>
                        <T>Reopen</T>
                      </span>
                    </Button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenTask(task.id)}
                    className="cursor-pointer text-left text-sm leading-snug font-medium text-foreground hover:text-primary wrap-anywhere"
                  >
                    {task.title}
                  </button>

                  {task.closeSummary.trim() ? (
                    <p className="text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                      {task.closeSummary}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    <span>
                      <T>
                        <Var>{task.relayCount}</Var> relays
                      </T>
                    </span>
                    {task.closeCommit.trim() ? (
                      <>
                        <span aria-hidden>·</span>
                        <Badge variant="outline" size="sm">
                          <span className="font-mono tabular-nums">
                            {task.closeCommit.slice(0, 7)}
                          </span>
                        </Badge>
                      </>
                    ) : null}
                    {prSafe ? (
                      <>
                        <span aria-hidden>·</span>
                        <Badge
                          variant="info"
                          size="sm"
                          render={
                            <a href={task.prUrl.trim()} target="_blank" rel="noopener noreferrer" />
                          }
                        >
                          <span>PR</span>
                          <ArrowUpRightIcon />
                        </Badge>
                      </>
                    ) : null}
                    {closedTime ? (
                      <>
                        <span aria-hidden>·</span>
                        <span>{closedTime}</span>
                      </>
                    ) : null}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}
