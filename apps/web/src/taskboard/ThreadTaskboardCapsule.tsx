import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  TaskboardStatus,
  TaskboardTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, Var } from "gt-react";
import { CheckIcon, GitCommitHorizontalIcon, XIcon } from "lucide-react";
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
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { vcsEnvironment } from "~/state/vcs";
import {
  matchTaskForThread,
  resolveCloseCommitDefault,
  resolveClosePrUrlDefaults,
} from "./taskboard.logic";
import { taskboardEnvironment } from "./taskboardAtoms";

interface ThreadTaskboardCapsuleProps {
  readonly activeThreadEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly activeThreadTitle: string;
  readonly visiblePullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
  readonly gitStatusCwd?: string | null | undefined;
}

const NO_PR_SELECTED_VALUE = "__none__";

function statusDotClassName(status: TaskboardStatus): string {
  switch (status) {
    case "doing":
      return "bg-primary";
    case "parked":
      return "bg-warning";
    case "done":
      return "bg-success";
    case "todo":
      return "bg-muted-foreground/70";
  }
}

export function ThreadTaskboardCapsule({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  visiblePullRequests = [],
  gitStatusCwd = null,
}: ThreadTaskboardCapsuleProps) {
  const snapshotResult = useAtomValue(taskboardEnvironment.snapshot(activeThreadEnvironmentId));
  const snapshot = AsyncResult.getOrElse(snapshotResult, () => null);
  const task = snapshot ? matchTaskForThread(snapshot.tasks, activeThreadId) : null;

  if (!task) return null;

  return (
    <ThreadTaskboardCapsuleContent
      key={`${activeThreadEnvironmentId}:${activeThreadId}:${task.id}`}
      activeThreadEnvironmentId={activeThreadEnvironmentId}
      activeThreadId={activeThreadId}
      activeThreadTitle={activeThreadTitle}
      task={task}
      visiblePullRequests={visiblePullRequests}
      gitStatusCwd={gitStatusCwd}
    />
  );
}

function ThreadTaskboardCapsuleContent({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  task,
  visiblePullRequests,
  gitStatusCwd,
}: {
  readonly activeThreadEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly activeThreadTitle: string;
  readonly task: TaskboardTask;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string | null;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const navigate = useNavigate();

  const [closeOpen, setCloseOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [prUrl, setPrUrl] = useState("");
  const [commitSha, setCommitSha] = useState("");
  const [headSha, setHeadSha] = useState<string | null>(null);
  const [headLoading, setHeadLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const commitDirtyRef = useRef(false);
  const headRequestSeqRef = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate in-flight vcs.head RPC when thread/task key unmounts
  useEffect(() => {
    return () => {
      headRequestSeqRef.current += 1;
    };
  }, []);

  const prDefaults = resolveClosePrUrlDefaults({
    taskPrUrl: task.prUrl,
    visiblePullRequests,
  });
  const commitDefaults = resolveCloseCommitDefault({
    taskCloseCommit: task.closeCommit,
    headCommitSha: headSha,
  });

  const handleNavigateBoard = () => {
    void navigate({
      to: "/board",
      search: {
        env: activeThreadEnvironmentId,
        taskId: task.id,
      },
    });
  };

  const handleOpenCloseDialog = async () => {
    const nextPrDefaults = resolveClosePrUrlDefaults({
      taskPrUrl: task.prUrl,
      visiblePullRequests,
    });
    setSummary(task.closeSummary);
    setPrUrl(nextPrDefaults.initialPrUrl);
    setCommitSha(task.closeCommit.trim());
    setHeadSha(null);
    commitDirtyRef.current = false;
    setCloseOpen(true);

    const cwd = gitStatusCwd?.trim() ?? "";
    if (!cwd) {
      setHeadLoading(false);
      return;
    }

    const requestSeq = headRequestSeqRef.current + 1;
    headRequestSeqRef.current = requestSeq;
    setHeadLoading(true);
    const result = await runAtomCommand(
      registry,
      vcsEnvironment.head,
      {
        environmentId: activeThreadEnvironmentId,
        input: { cwd },
      },
      { label: "taskboard:capsule-head", reportFailure: false, reportDefect: false },
    );
    if (requestSeq !== headRequestSeqRef.current) return;
    setHeadLoading(false);
    if (result._tag === "Success") {
      const resolvedHead = result.value.commitSha?.trim() || null;
      setHeadSha(resolvedHead);
      if (!commitDirtyRef.current && !task.closeCommit.trim() && resolvedHead) {
        setCommitSha(resolvedHead);
      }
    }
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
        environmentId: activeThreadEnvironmentId,
        input: {
          id: task.id,
          summary: trimmedSummary,
          ...(prUrl.trim() ? { prUrl: prUrl.trim() } : {}),
          ...(commitSha.trim() ? { commitSha: commitSha.trim() } : {}),
          actor: "user",
          envId: activeThreadEnvironmentId,
          threadId: activeThreadId,
          threadTitle: activeThreadTitle,
        },
      },
      { label: "taskboard:capsule-close", reportFailure: false, reportDefect: true },
    );
    setSubmitting(false);
    if (result._tag === "Success") {
      setCloseOpen(false);
      toastManager.add({
        type: "success",
        title: m(msg("Task #{id} closed", { id: task.id })),
      });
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

  const statusText =
    task.status === "doing"
      ? gt("In progress")
      : task.status === "parked"
        ? gt("Parked")
        : task.status === "done"
          ? gt("Done")
          : gt("To do");

  const selectedPrLabel =
    prDefaults.prOptions.find((option) => option.url === prUrl.trim()) ?? null;

  return (
    <>
      <div
        data-slot="thread-taskboard-capsule"
        className={cn(
          "flex h-6 min-w-0 max-w-64 shrink-0 items-center gap-1 rounded-full border border-border/80 bg-muted/50 py-0.5 pl-2 text-xs [-webkit-app-region:no-drag]",
          task.status === "done" ? "pr-2" : "pr-0.5",
        )}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={handleNavigateBoard}
                aria-label={gt("Open task #{id} in Taskboard", { id: task.id })}
                className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-full text-left outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              />
            }
          >
            <span
              aria-hidden
              className={cn("size-2 shrink-0 rounded-full", statusDotClassName(task.status))}
            />
            <span className="shrink-0 font-mono text-2xs font-medium text-muted-foreground tabular-nums">
              #{task.id}
            </span>
            <span className="min-w-0 truncate text-xs font-medium text-foreground">
              {task.title}
            </span>
          </TooltipTrigger>
          <TooltipPopup side="bottom">
            <div className="flex max-w-64 flex-col gap-0.5">
              <span className="font-medium">
                #{task.id} {task.title}
              </span>
              <span className="text-muted-foreground">
                {statusText} · {gt("Open in Taskboard")}
              </span>
            </div>
          </TooltipPopup>
        </Tooltip>

        {task.status !== "done" ? (
          <Button
            type="button"
            size="micro"
            variant="ghost-muted"
            onClick={() => void handleOpenCloseDialog()}
          >
            <CheckIcon aria-hidden />
            <span>
              <T context="thread taskboard capsule">Close</T>
            </span>
          </Button>
        ) : null}
      </div>

      <Dialog
        open={closeOpen}
        onOpenChange={(open) => {
          if (!open && !submitting) {
            headRequestSeqRef.current += 1;
            setCloseOpen(false);
          }
        }}
      >
        <DialogPopup className="max-w-md">
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => void handleCloseSubmit(event)}
          >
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
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => {
                  headRequestSeqRef.current += 1;
                  setCloseOpen(false);
                }}
              >
                <T>Cancel</T>
              </Button>
              <Button type="submit" size="sm" disabled={submitting || !summary.trim()}>
                {submitting ? <Spinner className="size-3.5" /> : null}
                <T>Confirm close</T>
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </>
  );
}
