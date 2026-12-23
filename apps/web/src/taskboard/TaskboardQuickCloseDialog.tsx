import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  type AtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isTaskMatchingThreadRepository,
  type SessionTaskTree,
  type SessionTaskTreeProject,
} from "@t3tools/client-runtime/taskboard";
import type {
  EnvironmentId,
  CleanupTaskWorktreesResult,
  TaskboardTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { msg, T, useGT, Var, useMessages } from "gt-react";
import { GitCommitHorizontalIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { createContext, useContext, useEffect, useState, type FormEvent } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { serverEnvironment } from "~/state/server";
import { vcsEnvironment } from "~/state/vcs";
import { resolveCloseCommitDefault, resolveClosePrUrlDefaults } from "./taskboard.logic";
import { taskboardEnvironment } from "./taskboardAtoms";

interface QuickCloseCommands {
  readonly head: AtomCommand<
    Parameters<typeof vcsEnvironment.head.run>[1],
    { readonly commitSha?: string | null | undefined },
    unknown
  >;
  readonly close: AtomCommand<
    Parameters<typeof taskboardEnvironment.close.run>[1],
    unknown,
    unknown
  >;
  readonly cleanup: AtomCommand<
    Parameters<typeof serverEnvironment.cleanupTaskWorktrees.run>[1],
    CleanupTaskWorktreesResult,
    unknown
  >;
}

export const QuickCloseCommandsContext = createContext<QuickCloseCommands>({
  head: vcsEnvironment.head,
  close: taskboardEnvironment.close,
  cleanup: serverEnvironment.cleanupTaskWorktrees,
});

const NO_PR_SELECTED_VALUE = "__none__";

function collectBoundCleanupThreadIds(
  taskTree: SessionTaskTree,
  taskId: number,
): ReadonlyArray<ThreadId> {
  const fromMain = taskTree.mainTasks.find((group) => group.taskId === taskId)?.agents ?? [];
  const fromCompleted = taskTree.completed.subagents.filter(
    (agent) => agent.boundTaskId === taskId,
  );
  const combined = [...fromMain, ...fromCompleted];
  if (combined.some((agent) => agent.isActive)) {
    return [];
  }
  const seen = new Set<ThreadId>();
  const threadIds: ThreadId[] = [];
  for (const agent of combined) {
    if (
      agent.isRemote ||
      agent.childThreadId === null ||
      agent.worktreePath === null ||
      agent.isActive
    ) {
      continue;
    }
    if (seen.has(agent.childThreadId)) continue;
    seen.add(agent.childThreadId);
    threadIds.push(agent.childThreadId);
    if (threadIds.length >= 100) break;
  }
  return threadIds;
}

function collectBoundProjectIds(taskTree: SessionTaskTree, taskId: number): ReadonlyArray<string> {
  const fromMain = taskTree.mainTasks.find((group) => group.taskId === taskId)?.agents ?? [];
  const fromCompleted = taskTree.completed.subagents.filter(
    (agent) => agent.boundTaskId === taskId,
  );
  const projectIds: string[] = [];
  for (const agent of [...fromMain, ...fromCompleted]) {
    const id = agent.project?.id ?? agent.childThread?.projectId;
    if (id) projectIds.push(id);
  }
  return projectIds;
}

export interface TaskboardQuickCloseDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly taskId: number | null;
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly closeableTasks?: ReadonlyArray<TaskboardTask> | undefined;
  readonly onSelectTask?: ((taskId: number) => void) | undefined;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string | null;
  readonly activeProject: SessionTaskTreeProject | null;
  readonly projects: ReadonlyArray<SessionTaskTreeProject>;
  readonly taskTree: SessionTaskTree;
}

export function TaskboardQuickCloseDialog({
  open,
  onOpenChange,
  environmentId,
  threadId,
  threadTitle,
  taskId,
  tasks,
  closeableTasks,
  onSelectTask,
  visiblePullRequests,
  gitStatusCwd,
  activeProject,
  projects,
  taskTree,
}: TaskboardQuickCloseDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const liveTask =
    taskId !== null ? (tasks.find((candidate) => candidate.id === taskId) ?? null) : null;

  return (
    <Dialog
      open={open && taskId !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) {
          onOpenChange(false);
        }
      }}
    >
      <DialogPopup className="max-w-md">
        {open && taskId !== null ? (
          <TaskboardQuickCloseForm
            key={taskId}
            environmentId={environmentId}
            threadId={threadId}
            threadTitle={threadTitle}
            taskId={taskId}
            task={liveTask}
            closeableTasks={closeableTasks}
            onSelectTask={onSelectTask}
            visiblePullRequests={visiblePullRequests}
            gitStatusCwd={gitStatusCwd}
            activeProject={activeProject}
            projects={projects}
            taskTree={taskTree}
            submitting={submitting}
            setSubmitting={setSubmitting}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function TaskboardQuickCloseForm({
  environmentId,
  threadId,
  threadTitle,
  taskId,
  task,
  closeableTasks,
  onSelectTask,
  visiblePullRequests,
  gitStatusCwd,
  activeProject,
  projects,
  taskTree,
  submitting,
  setSubmitting,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly taskId: number;
  readonly task: TaskboardTask | null;
  readonly closeableTasks?: ReadonlyArray<TaskboardTask> | undefined;
  readonly onSelectTask?: ((taskId: number) => void) | undefined;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string | null;
  readonly activeProject: SessionTaskTreeProject | null;
  readonly projects: ReadonlyArray<SessionTaskTreeProject>;
  readonly taskTree: SessionTaskTree;
  readonly submitting: boolean;
  readonly setSubmitting: (submitting: boolean) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const commands = useContext(QuickCloseCommandsContext);

  const staleState =
    task === null
      ? ("deleted" as const)
      : task.status === "done"
        ? ("already_closed" as const)
        : task.currentThreadId.trim() !== threadId
          ? ("reassigned" as const)
          : null;

  const boundProjectIds = collectBoundProjectIds(taskTree, taskId);
  const canAutoFillFromThread =
    task !== null &&
    staleState === null &&
    isTaskMatchingThreadRepository({
      task,
      activeProject,
      projects,
      boundSubagentProjectIds: boundProjectIds,
    });

  const prDefaults = resolveClosePrUrlDefaults({
    taskPrUrl: task?.prUrl ?? "",
    visiblePullRequests: canAutoFillFromThread ? visiblePullRequests : [],
    targetRepository: canAutoFillFromThread
      ? { taskRepo: task?.repo, project: activeProject }
      : undefined,
  });

  const [summary, setSummary] = useState(task?.closeSummary ?? "");
  // Keep null until manually edited so unedited defaults clear immediately if repo matching changes while open.
  const [prDraft, setPrDraft] = useState<string | null>(null);
  const [commitDraft, setCommitDraft] = useState<string | null>(null);
  const [headSha, setHeadSha] = useState<string | null>(null);
  const [headLoading, setHeadLoading] = useState(() =>
    Boolean(canAutoFillFromThread && gitStatusCwd?.trim()),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads repository HEAD asynchronously when task repo matches the active thread repository
  useEffect(() => {
    const cwd = canAutoFillFromThread ? (gitStatusCwd?.trim() ?? "") : "";
    if (!cwd) return;
    let cancelled = false;
    void runAtomCommand(
      registry,
      commands.head,
      {
        environmentId,
        input: { cwd },
      },
      { label: "taskboard:capsule-head", reportFailure: false, reportDefect: false },
    ).then((result) => {
      if (cancelled) return;
      setHeadLoading(false);
      if (result._tag === "Success") {
        setHeadSha(result.value.commitSha?.trim() || null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canAutoFillFromThread, environmentId, gitStatusCwd, registry, commands.head]);

  const effectiveHeadLoading = canAutoFillFromThread && headLoading;
  const effectiveHeadSha = canAutoFillFromThread ? headSha : null;
  const commitDefaults = resolveCloseCommitDefault({
    taskCloseCommit: task?.closeCommit ?? "",
    headCommitSha: effectiveHeadSha,
  });

  const prUrl = prDraft !== null ? prDraft : prDefaults.initialPrUrl;
  const commitSha = commitDraft !== null ? commitDraft : commitDefaults.commitSha;

  const triggerDirectedWorktreeCleanup = (closedTaskId: number) => {
    const cleanupThreadIds = collectBoundCleanupThreadIds(taskTree, closedTaskId);
    if (cleanupThreadIds.length === 0) return;

    const notifyCleanupFailed = () => {
      toastManager.add({
        type: "warning",
        title: m(msg`Task closed, but worktree cleanup check failed`),
      });
    };

    void runAtomCommand(
      registry,
      commands.cleanup,
      {
        environmentId,
        input: {
          threadIds: [cleanupThreadIds[0]!, ...cleanupThreadIds.slice(1)],
        },
      },
      { label: "taskboard:cleanup-task-worktrees", reportFailure: false, reportDefect: false },
    )
      .then((cleanupResult) => {
        if (cleanupResult._tag !== "Success") {
          notifyCleanupFailed();
          return;
        }
        const { cleaned, retained } = cleanupResult.value;
        if (cleaned.length === 0 && retained.length === 0) return;
        const reasons = Array.from(new Set(retained.map((entry) => entry.reason)))
          .slice(0, 2)
          .join(", ");
        if (cleaned.length > 0 && retained.length === 0) {
          toastManager.add({
            type: "info",
            title:
              cleaned.length === 1
                ? m(msg`Cleaned up 1 merged worktree`)
                : m(msg`Cleaned up ${{ count: cleaned.length }} merged worktrees`),
          });
        } else if (cleaned.length === 0 && retained.length > 0) {
          toastManager.add({
            type: "info",
            title:
              retained.length === 1
                ? m(msg`Kept 1 worktree (${{ reasons }})`)
                : m(msg`Kept ${{ count: retained.length }} worktrees (${{ reasons }})`),
          });
        } else {
          toastManager.add({
            type: "info",
            title:
              cleaned.length === 1
                ? m(
                    msg`Cleaned up 1 merged worktree, kept ${{ retainedCount: retained.length }} (${{ reasons }})`,
                  )
                : m(
                    msg`Cleaned up ${{ cleanedCount: cleaned.length }} merged worktrees, kept ${{ retainedCount: retained.length }} (${{ reasons }})`,
                  ),
          });
        }
      })
      .catch(notifyCleanupFailed);
  };

  const handleCloseSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedSummary = summary.trim();
    if (!trimmedSummary || submitting || staleState !== null || task === null) return;
    setSubmitting(true);
    const result = await runAtomCommand(
      registry,
      commands.close,
      {
        environmentId,
        input: {
          id: task.id,
          summary: trimmedSummary,
          expectedCurrentThreadId: threadId,
          ...(prUrl.trim() ? { prUrl: prUrl.trim() } : {}),
          ...(commitSha.trim() ? { commitSha: commitSha.trim() } : {}),
          actor: "user",
          envId: environmentId,
          threadId,
          threadTitle,
        },
      },
      { label: "taskboard:capsule-close", reportFailure: false, reportDefect: true },
    );
    setSubmitting(false);
    if (result._tag === "Success") {
      onClose();
      toastManager.add({
        type: "success",
        title: m(msg`Task #${{ id: task.id }} closed`),
      });
      triggerDirectedWorktreeCleanup(task.id);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const err = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: thrownErrorMessage(err, m) ?? m(msg`Failed to close task`),
      });
    }
  };

  const selectedPrLabel =
    prDefaults.prOptions.find((option) => option.url === prUrl.trim()) ?? null;
  const showTaskSwitcher = (closeableTasks?.length ?? 0) > 1 && onSelectTask !== undefined;
  const formDisabled = submitting || staleState !== null;

  return (
    <form className="flex min-h-0 flex-col" onSubmit={(event) => void handleCloseSubmit(event)}>
      <DialogHeader>
        <DialogTitle>
          <T context="thread taskboard capsule">Close & archive task</T>
        </DialogTitle>
        <DialogDescription>
          <span className="font-mono font-medium text-foreground">#{taskId}</span>{" "}
          <span>{task?.title ?? gt`Removed task`}</span>
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        {staleState !== null ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
          >
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {staleState === "deleted" ? (
                <T>
                  Task #<Var>{taskId}</Var> was deleted or is no longer available.
                </T>
              ) : staleState === "already_closed" ? (
                <T>
                  Task #<Var>{taskId}</Var> is already closed.
                </T>
              ) : (
                <T>
                  Task #<Var>{taskId}</Var> is no longer claimed by this thread.
                </T>
              )}
            </span>
          </div>
        ) : null}

        {showTaskSwitcher && closeableTasks ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`capsule-close-task-${taskId}`}
              className="text-xs font-medium text-foreground"
            >
              <T>Task</T>
            </label>
            <Select
              value={String(taskId)}
              onValueChange={(value) => {
                const nextId = Number(value);
                if (Number.isInteger(nextId) && nextId > 0) {
                  onSelectTask(nextId);
                }
              }}
            >
              <SelectTrigger
                id={`capsule-close-task-${taskId}`}
                size="sm"
                aria-label={gt`Select task to close`}
              >
                <SelectValue>
                  #{taskId} · {task?.title ?? gt`Removed task`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {closeableTasks.map((candidate) => (
                  <SelectItem key={candidate.id} value={String(candidate.id)}>
                    #{candidate.id} · {candidate.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`capsule-close-summary-${taskId}`}
            className="text-xs font-medium text-foreground"
          >
            <T>Completion summary</T>
          </label>
          <Textarea
            id={`capsule-close-summary-${taskId}`}
            rows={3}
            required
            autoFocus
            disabled={formDisabled}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder={gt`Summarize what was completed…`}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`capsule-close-pr-${taskId}`}
              className="text-xs font-medium text-foreground"
            >
              <T>Pull request URL</T>
            </label>
            {prDefaults.autoFilled && prUrl.trim() === prDefaults.initialPrUrl ? (
              <span className="text-2xs text-muted-foreground">
                <T>Auto-filled from thread PR</T>
              </span>
            ) : null}
          </div>

          {prDefaults.prOptions.length > 1 ? (
            <Select
              disabled={formDisabled}
              value={selectedPrLabel ? selectedPrLabel.url : NO_PR_SELECTED_VALUE}
              onValueChange={(value) => {
                setPrDraft(!value || value === NO_PR_SELECTED_VALUE ? "" : value);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Select pull request`}>
                <SelectValue>
                  {selectedPrLabel
                    ? `#${selectedPrLabel.number} · ${selectedPrLabel.title ?? selectedPrLabel.repository}`
                    : gt`Choose linked pull request…`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={NO_PR_SELECTED_VALUE}>{gt`No pull request selected`}</SelectItem>
                {prDefaults.prOptions.map((option) => (
                  <SelectItem key={option.url} value={option.url}>
                    #{option.number} · {option.title ?? option.repository}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}

          <div className="flex items-center gap-1.5">
            <Input
              id={`capsule-close-pr-${taskId}`}
              type="text"
              size="sm"
              disabled={formDisabled}
              value={prUrl}
              onChange={(event) => setPrDraft(event.target.value)}
              placeholder={gt`PR URL (optional)`}
              className="min-w-0 flex-1"
            />
            {prUrl.length > 0 ? (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                disabled={formDisabled}
                aria-label={gt`Clear PR URL`}
                onClick={() => setPrDraft("")}
              >
                <XIcon />
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`capsule-close-commit-${taskId}`}
              className="text-xs font-medium text-foreground"
            >
              <T>Commit SHA</T>
            </label>
            {effectiveHeadLoading ? (
              <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                <Spinner className="size-3" />
                <T>Reading HEAD…</T>
              </span>
            ) : commitDefaults.autoFilledFromHead &&
              commitSha.trim() === commitDefaults.commitSha &&
              effectiveHeadSha ? (
              <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                <GitCommitHorizontalIcon aria-hidden className="size-3" />
                <T>
                  Auto-filled HEAD (<Var>{effectiveHeadSha.slice(0, 7)}</Var>)
                </T>
              </span>
            ) : effectiveHeadSha && commitSha.trim() !== effectiveHeadSha ? (
              <Button
                type="button"
                size="micro"
                variant="outline"
                disabled={formDisabled}
                onClick={() => setCommitDraft(effectiveHeadSha)}
              >
                <GitCommitHorizontalIcon aria-hidden />
                <T>
                  Use HEAD (<Var>{effectiveHeadSha.slice(0, 7)}</Var>)
                </T>
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            <Input
              id={`capsule-close-commit-${taskId}`}
              type="text"
              size="sm"
              font="mono"
              disabled={formDisabled}
              value={commitSha}
              onChange={(event) => setCommitDraft(event.target.value)}
              placeholder={gt`Commit SHA (optional)`}
              className="min-w-0 flex-1"
            />
            {commitSha.length > 0 ? (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                disabled={formDisabled}
                aria-label={gt`Clear commit SHA`}
                onClick={() => setCommitDraft("")}
              >
                <XIcon />
              </Button>
            ) : null}
          </div>
        </div>
      </DialogPanel>

      <DialogFooter>
        <Button type="button" size="sm" variant="outline" disabled={submitting} onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="sm" disabled={formDisabled || !summary.trim()}>
          {submitting ? <Spinner className="size-3.5" /> : null}
          <T>Confirm close</T>
        </Button>
      </DialogFooter>
    </form>
  );
}
