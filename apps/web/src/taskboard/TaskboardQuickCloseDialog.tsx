import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isTaskMatchingThreadRepository,
  type SessionTaskTree,
  type SessionTaskTreeProject,
} from "@t3tools/client-runtime/taskboard";
import type {
  EnvironmentId,
  TaskboardTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { msg, T, useGT, Var } from "gt-react";
import { GitCommitHorizontalIcon, XIcon } from "lucide-react";
import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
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
import { m } from "~/i18n/messages";
import { serverEnvironment } from "~/state/server";
import { vcsEnvironment } from "~/state/vcs";
import { resolveCloseCommitDefault, resolveClosePrUrlDefaults } from "./taskboard.logic";
import { taskboardEnvironment } from "./taskboardAtoms";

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
  readonly task: TaskboardTask | null;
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
  task,
  closeableTasks,
  onSelectTask,
  visiblePullRequests,
  gitStatusCwd,
  activeProject,
  projects,
  taskTree,
}: TaskboardQuickCloseDialogProps) {
  const [submitting, setSubmitting] = useState(false);

  return (
    <Dialog
      open={open && task !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) {
          onOpenChange(false);
        }
      }}
    >
      <DialogPopup className="max-w-md">
        {open && task !== null ? (
          <TaskboardQuickCloseForm
            key={task.id}
            environmentId={environmentId}
            threadId={threadId}
            threadTitle={threadTitle}
            task={task}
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
  readonly task: TaskboardTask;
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
  const registry = useContext(RegistryContext);

  const boundProjectIds = collectBoundProjectIds(taskTree, task.id);
  const canAutoFillFromThread = isTaskMatchingThreadRepository({
    task,
    activeProject,
    projects,
    boundSubagentProjectIds: boundProjectIds,
  });

  const prDefaults = resolveClosePrUrlDefaults({
    taskPrUrl: task.prUrl,
    visiblePullRequests: canAutoFillFromThread ? visiblePullRequests : [],
  });

  const [summary, setSummary] = useState(task.closeSummary);
  const [prUrl, setPrUrl] = useState(prDefaults.initialPrUrl);
  const [commitSha, setCommitSha] = useState(task.closeCommit.trim());
  const [headSha, setHeadSha] = useState<string | null>(null);
  const [headLoading, setHeadLoading] = useState(() =>
    Boolean(canAutoFillFromThread && gitStatusCwd?.trim()),
  );

  const commitDirtyRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads repository HEAD asynchronously when task repo matches the active thread repository
  useEffect(() => {
    const cwd = canAutoFillFromThread ? (gitStatusCwd?.trim() ?? "") : "";
    if (!cwd) return;
    let cancelled = false;
    void runAtomCommand(
      registry,
      vcsEnvironment.head,
      {
        environmentId,
        input: { cwd },
      },
      { label: "taskboard:capsule-head", reportFailure: false, reportDefect: false },
    ).then((result) => {
      if (cancelled) return;
      setHeadLoading(false);
      if (result._tag === "Success") {
        const resolvedHead = result.value.commitSha?.trim() || null;
        setHeadSha(resolvedHead);
        if (!commitDirtyRef.current && !task.closeCommit.trim() && resolvedHead) {
          setCommitSha(resolvedHead);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canAutoFillFromThread, environmentId, gitStatusCwd, registry, task.closeCommit]);

  const commitDefaults = resolveCloseCommitDefault({
    taskCloseCommit: task.closeCommit,
    headCommitSha: canAutoFillFromThread ? headSha : null,
  });

  const triggerDirectedWorktreeCleanup = (closedTaskId: number) => {
    const cleanupThreadIds = collectBoundCleanupThreadIds(taskTree, closedTaskId);
    if (cleanupThreadIds.length === 0) return;

    void runAtomCommand(
      registry,
      serverEnvironment.cleanupTaskWorktrees,
      {
        environmentId,
        input: {
          threadIds: [cleanupThreadIds[0]!, ...cleanupThreadIds.slice(1)],
        },
      },
      { label: "taskboard:cleanup-task-worktrees", reportFailure: false, reportDefect: false },
    ).then((cleanupResult) => {
      if (cleanupResult._tag !== "Success") return;
      const { cleaned, retained } = cleanupResult.value;
      if (cleaned.length === 0 && retained.length === 0) return;
      const reasons = Array.from(new Set(retained.map((entry) => entry.reason)))
        .slice(0, 2)
        .join(", ");
      if (cleaned.length > 0 && retained.length === 0) {
        toastManager.add({
          type: "info",
          title: m(
            msg(
              "Cleaned up {count, plural, =1 {1 merged worktree} other {{count} merged worktrees}}",
              { count: cleaned.length },
            ),
          ),
        });
      } else if (cleaned.length === 0 && retained.length > 0) {
        toastManager.add({
          type: "info",
          title: m(
            msg("Kept {count, plural, =1 {1 worktree} other {{count} worktrees}} ({reasons})", {
              count: retained.length,
              reasons,
            }),
          ),
        });
      } else {
        toastManager.add({
          type: "info",
          title: m(
            msg(
              "Cleaned up {cleanedCount, plural, =1 {1 merged worktree} other {{cleanedCount} merged worktrees}}, kept {retainedCount} ({reasons})",
              {
                cleanedCount: cleaned.length,
                retainedCount: retained.length,
                reasons,
              },
            ),
          ),
        });
      }
    });
  };

  const handleCloseSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedSummary = summary.trim();
    if (!trimmedSummary || submitting) return;
    setSubmitting(true);
    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.close,
      {
        environmentId,
        input: {
          id: task.id,
          summary: trimmedSummary,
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
        title: m(msg("Task #{id} closed", { id: task.id })),
      });
      triggerDirectedWorktreeCleanup(task.id);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const err = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: thrownErrorMessage(err, m) ?? m(msg("Failed to close task")),
      });
    }
  };

  const selectedPrLabel =
    prDefaults.prOptions.find((option) => option.url === prUrl.trim()) ?? null;
  const showTaskSwitcher = (closeableTasks?.length ?? 0) > 1 && onSelectTask !== undefined;

  return (
    <form className="flex min-h-0 flex-col" onSubmit={(event) => void handleCloseSubmit(event)}>
      <DialogHeader>
        <DialogTitle>
          <T context="thread taskboard capsule">Close & archive task</T>
        </DialogTitle>
        <DialogDescription>
          <span className="font-mono font-medium text-foreground">#{task.id}</span>{" "}
          <span>{task.title}</span>
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        {showTaskSwitcher && closeableTasks ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`capsule-close-task-${task.id}`}
              className="text-xs font-medium text-foreground"
            >
              <T>Task</T>
            </label>
            <Select
              value={String(task.id)}
              onValueChange={(value) => {
                const nextId = Number(value);
                if (Number.isInteger(nextId) && nextId > 0) {
                  onSelectTask(nextId);
                }
              }}
            >
              <SelectTrigger
                id={`capsule-close-task-${task.id}`}
                size="sm"
                aria-label={gt("Select task to close")}
              >
                <SelectValue>
                  #{task.id} · {task.title}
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
            htmlFor={`capsule-close-summary-${task.id}`}
            className="text-xs font-medium text-foreground"
          >
            <T>Completion summary</T>
          </label>
          <Textarea
            id={`capsule-close-summary-${task.id}`}
            rows={3}
            required
            autoFocus
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder={gt("Summarize what was completed…")}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`capsule-close-pr-${task.id}`}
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
              value={selectedPrLabel ? selectedPrLabel.url : NO_PR_SELECTED_VALUE}
              onValueChange={(value) => {
                setPrUrl(!value || value === NO_PR_SELECTED_VALUE ? "" : value);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt("Select pull request")}>
                <SelectValue>
                  {selectedPrLabel
                    ? `#${selectedPrLabel.number} · ${selectedPrLabel.title ?? selectedPrLabel.repository}`
                    : gt("Choose linked pull request…")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={NO_PR_SELECTED_VALUE}>
                  {gt("No pull request selected")}
                </SelectItem>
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
              id={`capsule-close-pr-${task.id}`}
              type="text"
              size="sm"
              value={prUrl}
              onChange={(event) => setPrUrl(event.target.value)}
              placeholder={gt("PR URL (optional)")}
              className="min-w-0 flex-1"
            />
            {prUrl.length > 0 ? (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt("Clear PR URL")}
                onClick={() => setPrUrl("")}
              >
                <XIcon />
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`capsule-close-commit-${task.id}`}
              className="text-xs font-medium text-foreground"
            >
              <T>Commit SHA</T>
            </label>
            {headLoading ? (
              <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                <Spinner className="size-3" />
                <T>Reading HEAD…</T>
              </span>
            ) : commitDefaults.autoFilledFromHead &&
              commitSha.trim() === commitDefaults.commitSha &&
              headSha ? (
              <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                <GitCommitHorizontalIcon aria-hidden className="size-3" />
                <T>
                  Auto-filled HEAD (<Var>{headSha.slice(0, 7)}</Var>)
                </T>
              </span>
            ) : headSha && commitSha.trim() !== headSha ? (
              <Button
                type="button"
                size="micro"
                variant="outline"
                onClick={() => {
                  commitDirtyRef.current = true;
                  setCommitSha(headSha);
                }}
              >
                <GitCommitHorizontalIcon aria-hidden />
                <T>
                  Use HEAD (<Var>{headSha.slice(0, 7)}</Var>)
                </T>
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            <Input
              id={`capsule-close-commit-${task.id}`}
              type="text"
              size="sm"
              font="mono"
              value={commitSha}
              onChange={(event) => {
                commitDirtyRef.current = true;
                setCommitSha(event.target.value);
              }}
              placeholder={gt("Commit SHA (optional)")}
              className="min-w-0 flex-1"
            />
            {commitSha.length > 0 ? (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt("Clear commit SHA")}
                onClick={() => {
                  commitDirtyRef.current = true;
                  setCommitSha("");
                }}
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
        <Button type="submit" size="sm" disabled={submitting || !summary.trim()}>
          {submitting ? <Spinner className="size-3.5" /> : null}
          <T>Confirm close</T>
        </Button>
      </DialogFooter>
    </form>
  );
}
