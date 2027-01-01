import { CanvasPicker, type CanvasOptions } from "./TaskboardCanvasPicker";
import { TaskboardNotes } from "./TaskboardNotes";
import { toggleMarkdownChecklistLine } from "./taskboard.logic";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardDetail,
  TaskboardEvent,
  TaskboardLinkKind,
  TaskboardLinkedTask,
  TaskboardStatus,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, type Msg, T, useGT, Var, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleDotIcon,
  CopyIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  PlayIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useContext, useState, type FormEvent } from "react";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { cn, randomUUID } from "~/lib/utils";
import {
  buildTaskRelayPrompt,
  isSafeHttpUrl,
  isTaskboardRevisionConflictError,
  summarizeRemoteWorkAttempts,
} from "@t3tools/client-runtime/taskboard";
import {
  clearSubmittedTaskDraftOverrides,
  clearTaskDraftOverrides,
  resolveTaskDraftFields,
  updateTaskDraftOverride,
  type TaskboardDraftOverrides,
} from "./taskboard.logic";
import { taskboardEnvironment } from "./taskboardAtoms";
import { TaskboardTimeline } from "./TaskboardTimeline";
import styles from "./taskboardTypography.module.css";

interface TaskboardDetailDrawerProps extends CanvasOptions {
  readonly availableRepos: ReadonlyArray<string>;
  readonly allTasks?: ReadonlyArray<TaskboardTask> | undefined;
  readonly environmentId: EnvironmentId;
  readonly targetEnvironmentId?: EnvironmentId | undefined;
  readonly readOnly?: boolean | undefined;
  readonly isPeerTarget?: boolean | undefined;
  readonly taskId: number;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly launchingTaskId: number | null;
  readonly onClose: () => void;
  readonly onSelectTask?: ((taskId: number) => void) | undefined;
  readonly onLaunch: (
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent>,
    links?: ReadonlyArray<TaskboardLinkedTask>,
  ) => void;
  readonly onNavigateThread: (threadId: string, envId?: string, linkedLabel?: string) => void;
}

const STATUS_OPTIONS: ReadonlyArray<{
  readonly value: TaskboardStatus;
  readonly label: string | Msg;
}> = [
  { value: "todo", label: msg`To do` },
  { value: "doing", label: msg`In progress` },
  { value: "parked", label: msg`Parked` },
  { value: "done", label: msg`Done` },
];

const AUTO_PROJECT_VALUE = "__auto__";

function StatusSegmentIcon({ status }: { readonly status: TaskboardStatus }) {
  switch (status) {
    case "todo":
      return <CircleDotIcon aria-hidden className="size-3.5" />;
    case "doing":
      return <PlayCircleIcon aria-hidden className="size-3.5" />;
    case "parked":
      return <PauseCircleIcon aria-hidden className="size-3.5" />;
    case "done":
      return <CheckCircle2Icon aria-hidden className="size-3.5" />;
  }
}

const NO_LINK_TARGET_VALUE = "__none__";

function linkRelationshipLabel(
  link: Pick<TaskboardLinkedTask, "kind" | "direction">,
  gt: ReturnType<typeof useGT>,
): string {
  if (link.kind === "depends_on") {
    return link.direction === "outgoing" ? gt`Blocked by` : gt`Blocks`;
  }
  return link.kind === "mutual" ? gt`Mutual` : gt`Related`;
}

function linkStatusLabel(status: TaskboardStatus, gt: ReturnType<typeof useGT>): string {
  switch (status) {
    case "todo":
      return gt`To do`;
    case "doing":
      return gt`In progress`;
    case "parked":
      return gt`Parked`;
    case "done":
      return gt`Done`;
  }
}

export function TaskboardDetailDrawer({
  environmentId,
  targetEnvironmentId,
  readOnly = false,
  isPeerTarget = false,
  taskId,
  allTasks = [],
  projects,
  canvases,
  onOpenCanvas,
  availableRepos,
  launchingTaskId,
  onClose,
  onSelectTask,
  onLaunch,
  onNavigateThread,
}: TaskboardDetailDrawerProps) {
  const detailResult = useAtomValue(
    taskboardEnvironment.get({
      environmentId,
      input: {
        id: taskId,
        ...(targetEnvironmentId ? { targetEnvironmentId } : {}),
      },
    }),
  );
  const detail = AsyncResult.getOrElse(detailResult, () => null);
  const loading = AsyncResult.isInitial(detailResult) && detail === null;

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetPopup
        side="right"
        showCloseButton={false}
        aria-label={`#${taskId}`}
        className="w-full max-w-xl sm:max-w-xl"
      >
        {detail ? (
          <TaskboardDetailDrawerContent
            key={`${environmentId}:${targetEnvironmentId ?? "local"}:${detail.task.id}`}
            environmentId={environmentId}
            targetEnvironmentId={targetEnvironmentId}
            readOnly={readOnly}
            isPeerTarget={isPeerTarget}
            detail={detail}
            allTasks={allTasks}
            projects={projects}
            canvases={canvases}
            onOpenCanvas={onOpenCanvas}
            availableRepos={availableRepos}
            isLaunching={launchingTaskId === detail.task.id}
            onClose={onClose}
            onSelectTask={onSelectTask}
            onLaunch={onLaunch}
            onNavigateThread={onNavigateThread}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-muted-foreground">
            {loading ? (
              <Spinner className="size-5" />
            ) : (
              <p className="text-sm">
                <T>Task not found.</T>
              </p>
            )}
            <Button variant="outline" size="sm" onClick={onClose}>
              <T>Close</T>
            </Button>
          </div>
        )}
      </SheetPopup>
    </Sheet>
  );
}

function TaskboardDetailDrawerContent({
  environmentId,
  targetEnvironmentId,
  readOnly,
  isPeerTarget,
  detail,
  allTasks,
  projects,
  canvases,
  onOpenCanvas,
  availableRepos,
  isLaunching,
  onClose,
  onSelectTask,
  onLaunch,
  onNavigateThread,
}: CanvasOptions & {
  readonly availableRepos: ReadonlyArray<string>;
  readonly allTasks: ReadonlyArray<TaskboardTask>;
  readonly environmentId: EnvironmentId;
  readonly targetEnvironmentId: EnvironmentId | undefined;
  readonly readOnly: boolean;
  readonly isPeerTarget: boolean;
  readonly detail: TaskboardDetail;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly isLaunching: boolean;
  readonly onClose: () => void;
  readonly onSelectTask?: ((taskId: number) => void) | undefined;
  readonly onLaunch: (
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent>,
    links?: ReadonlyArray<TaskboardLinkedTask>,
  ) => void;
  readonly onNavigateThread: (threadId: string, envId?: string, linkedLabel?: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const { task, events, links } = detail;
  const taskEnvId = targetEnvironmentId ?? environmentId;
  const canEditFields = !readOnly && !isPeerTarget;
  const canDelete = !readOnly && !isPeerTarget;
  const canLaunch = !readOnly && !isPeerTarget;

  // Only dirty user edits live in `overrides`; untouched fields stay synced with live server updates.
  const [overrides, setOverrides] = useState<TaskboardDraftOverrides>({});
  const drafts = resolveTaskDraftFields(task, overrides);

  const [editingDescription, setEditingDescription] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [closeFormOpen, setCloseFormOpen] = useState(false);
  const [parkFormOpen, setParkFormOpen] = useState(false);
  const [reworkFormOpen, setReworkFormOpen] = useState(false);
  const [reworkMessage, setReworkMessage] = useState("");

  const [appendMode, setAppendMode] = useState<"note" | "commit">("note");
  const [appendMessage, setAppendMessage] = useState("");
  const [appendSha, setAppendSha] = useState("");
  const [pendingNoteRequestId, setPendingNoteRequestId] = useState<string | null>(null);
  const [pendingCommitRequestId, setPendingCommitRequestId] = useState<string | null>(null);
  const [pendingCloseRequestId, setPendingCloseRequestId] = useState<string | null>(null);
  const [pendingReworkRequestId, setPendingReworkRequestId] = useState<string | null>(null);
  const remoteAttempts = summarizeRemoteWorkAttempts(detail.remoteWork);
  const [newLinkKind, setNewLinkKind] = useState<TaskboardLinkKind>("depends_on");
  const [newLinkTargetId, setNewLinkTargetId] = useState<string>(NO_LINK_TARGET_VALUE);
  const [inFlightMutations, setInFlightMutations] = useState(0);
  const busyAction = inFlightMutations > 0;
  const unresolvedMutualLinks = links.filter(
    (link) => link.kind === "mutual" && link.status !== "done",
  );
  const existingLinkKeys = new Set(
    links.map((link) =>
      link.kind === "depends_on"
        ? `${link.kind}:${link.direction}:${link.taskId}`
        : `${link.kind}:${link.taskId}`,
    ),
  );
  const linkCandidates = allTasks
    .filter((candidate) => {
      if (candidate.id === task.id) return false;
      return newLinkKind === "depends_on"
        ? !existingLinkKeys.has(`depends_on:outgoing:${candidate.id}`)
        : !existingLinkKeys.has(`${newLinkKind}:${candidate.id}`);
    })
    .toSorted((a, b) => Number(a.status === "done") - Number(b.status === "done") || a.id - b.id);
  const selectedLinkCandidate =
    linkCandidates.find((candidate) => String(candidate.id) === newLinkTargetId) ?? null;

  const envProjects = projects.filter((project) => project.environmentId === taskEnvId);
  const selectedProjectTitle =
    envProjects.find((project) => project.id === task.projectId)?.title ??
    gt`Auto match by repo or Scratch`;

  const setDraftField = <K extends keyof TaskboardDraftOverrides>(
    field: K,
    nextValue: string,
    serverValue: string,
  ) => {
    setOverrides((current) =>
      updateTaskDraftOverride(current, field, nextValue, serverValue, busyAction),
    );
  };

  const clearDraftFields = (fields: ReadonlyArray<keyof TaskboardDraftOverrides>) => {
    setOverrides((current) => clearTaskDraftOverrides(current, fields));
  };

  const clearSubmittedDraftFields = (
    submitted: Partial<Record<keyof TaskboardDraftOverrides, string>>,
  ) => {
    setOverrides((current) => clearSubmittedTaskDraftOverrides(current, submitted));
  };

  const runMutation = async (
    command: (typeof taskboardEnvironment)[keyof typeof taskboardEnvironment] & {
      readonly label: string;
    },
    input: unknown,
  ): Promise<boolean> => {
    const payload =
      targetEnvironmentId !== undefined && typeof input === "object" && input !== null
        ? { ...(input as Record<string, unknown>), targetEnvironmentId }
        : input;
    setInFlightMutations((count) => count + 1);
    const result = await runAtomCommand(
      registry,
      command as never,
      { environmentId, input: payload } as never,
      { label: command.label, reportFailure: false, reportDefect: true },
    );
    setInFlightMutations((count) => Math.max(0, count - 1));
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const err = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: isTaskboardRevisionConflictError(err)
            ? gt`This task changed elsewhere. Refresh and review before retrying.`
            : (thrownErrorMessage(err, m) ?? m(msg`Task update failed`)),
        });
      }
      return false;
    }
    return true;
  };

  const handleTitleBlur = async () => {
    if (!canEditFields) return;
    const rawTitle = drafts.title;
    const trimmed = rawTitle.trim();
    if (!trimmed) {
      clearSubmittedDraftFields({ title: rawTitle });
      return;
    }
    if (trimmed === task.title) {
      clearSubmittedDraftFields({ title: rawTitle });
      return;
    }
    const ok = await runMutation(taskboardEnvironment.update, {
      id: task.id,
      title: trimmed,
      ...(detail.revision !== undefined ? { expectedRevision: detail.revision } : {}),
      actor: "user",
      envId: environmentId,
    });
    if (ok) clearSubmittedDraftFields({ title: rawTitle });
  };

  const handleFieldUpdate = async (
    patch: Record<string, string>,
    submitted: Partial<Record<keyof TaskboardDraftOverrides, string>>,
  ) => {
    if (!canEditFields) return;
    const ok = await runMutation(taskboardEnvironment.update, {
      id: task.id,
      ...patch,
      ...(detail.revision !== undefined ? { expectedRevision: detail.revision } : {}),
      actor: "user",
      envId: environmentId,
    });
    if (ok) clearSubmittedDraftFields(submitted);
  };

  const handleSaveDescription = async () => {
    if (!canEditFields) return;
    const submittedDescription = drafts.description;
    if (submittedDescription === task.description) {
      clearSubmittedDraftFields({ description: submittedDescription });
      setEditingDescription(false);
      return;
    }
    const ok = await runMutation(taskboardEnvironment.update, {
      id: task.id,
      description: submittedDescription,
      ...(detail.revision !== undefined ? { expectedRevision: detail.revision } : {}),
      actor: "user",
      envId: environmentId,
    });
    if (ok) {
      clearSubmittedDraftFields({ description: submittedDescription });
      setEditingDescription(false);
    }
  };

  const handleStatusClick = async (nextStatus: TaskboardStatus) => {
    if (readOnly) return;
    if (nextStatus === task.status && nextStatus !== "done") {
      setCloseFormOpen(false);
      setParkFormOpen(false);
      return;
    }
    if (nextStatus === "done") {
      setParkFormOpen(false);
      setCloseFormOpen(true);
      return;
    }
    if (nextStatus === "parked") {
      setCloseFormOpen(false);
      setParkFormOpen(true);
      return;
    }
    if (task.status !== "done" && isPeerTarget) {
      toastManager.add({
        type: "info",
        title: m(
          msg`Switching between To do and In progress is only available on direct connections.`,
        ),
      });
      return;
    }
    setCloseFormOpen(false);
    setParkFormOpen(false);
    if (task.status === "done") {
      await runMutation(taskboardEnvironment.reopen, {
        id: task.id,
        status: nextStatus,
        actor: "user",
        envId: taskEnvId,
      });
    } else {
      await runMutation(taskboardEnvironment.update, {
        id: task.id,
        status: nextStatus,
        actor: "user",
        envId: taskEnvId,
      });
    }
  };

  const handleSubmitClose = async (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || busyAction) return;
    const submittedSummary = drafts.closeSummary;
    const submittedPrUrl = drafts.closePrUrl;
    const submittedCommit = drafts.closeCommit;
    if (!submittedSummary.trim()) return;
    const clientRequestId = pendingCloseRequestId ?? randomUUID();
    if (!pendingCloseRequestId) setPendingCloseRequestId(clientRequestId);
    const threadId = task.currentThreadId.trim();
    const ok = await runMutation(taskboardEnvironment.close, {
      id: task.id,
      summary: submittedSummary.trim(),
      clientRequestId,
      expectedCurrentThreadId: task.status === "done" ? "" : threadId,
      ...(detail.revision !== undefined ? { expectedRevision: detail.revision } : {}),
      ...(submittedPrUrl.trim() ? { prUrl: submittedPrUrl.trim() } : {}),
      ...(submittedCommit.trim() ? { commitSha: submittedCommit.trim() } : {}),
      actor: "user",
      envId: taskEnvId,
    });
    if (ok) {
      clearSubmittedDraftFields({
        closeSummary: submittedSummary,
        closePrUrl: submittedPrUrl,
        closeCommit: submittedCommit,
      });
      setPendingCloseRequestId(null);
      setCloseFormOpen(false);
    }
  };

  const handleSubmitRework = async (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || busyAction) return;
    const text = reworkMessage.trim();
    if (!text) return;
    const clientRequestId = pendingReworkRequestId ?? randomUUID();
    if (!pendingReworkRequestId) setPendingReworkRequestId(clientRequestId);
    const ok = await runMutation(taskboardEnvironment.note, {
      id: task.id,
      message: gt`[Rework requested] ${{ text }}`,
      clientRequestId,
      ...(detail.revision !== undefined ? { expectedRevision: detail.revision } : {}),
      actor: "user",
      envId: taskEnvId,
    });
    if (ok) {
      setReworkMessage("");
      setPendingReworkRequestId(null);
      setReworkFormOpen(false);
      toastManager.add({
        type: "info",
        title: gt`Rework request recorded. Open the linked thread or copy prompt to dispatch.`,
      });
    }
  };

  const handleSubmitPark = async (event: FormEvent) => {
    event.preventDefault();
    if (readOnly) return;
    const submittedParkInput = drafts.parkReasonInput;
    const submittedParkReason = drafts.parkReason;
    const ok = await runMutation(taskboardEnvironment.park, {
      id: task.id,
      reason: submittedParkInput.trim(),
      actor: "user",
      envId: taskEnvId,
    });
    if (ok) {
      clearSubmittedDraftFields({
        parkReasonInput: submittedParkInput,
        parkReason: submittedParkReason,
      });
      setParkFormOpen(false);
    }
  };

  const handleAppendSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || busyAction) return;
    const text = appendMessage.trim();
    if (!text) return;
    const isCommit = appendMode === "commit";
    const existingId = isCommit ? pendingCommitRequestId : pendingNoteRequestId;
    const clientRequestId = existingId ?? randomUUID();
    if (!existingId) {
      if (isCommit) setPendingCommitRequestId(clientRequestId);
      else setPendingNoteRequestId(clientRequestId);
    }
    const ok = isCommit
      ? await runMutation(taskboardEnvironment.commit, {
          id: task.id,
          message: text,
          clientRequestId,
          ...(detail.revision !== undefined ? { expectedRevision: detail.revision } : {}),
          ...(appendSha.trim() ? { commitSha: appendSha.trim() } : {}),
          actor: "user",
          envId: taskEnvId,
        })
      : await runMutation(taskboardEnvironment.note, {
          id: task.id,
          message: text,
          clientRequestId,
          ...(detail.revision !== undefined ? { expectedRevision: detail.revision } : {}),
          actor: "user",
          envId: taskEnvId,
        });
    if (ok) {
      setAppendMessage("");
      setAppendSha("");
      if (isCommit) setPendingCommitRequestId(null);
      else setPendingNoteRequestId(null);
    }
  };

  const handleDelete = async () => {
    if (!canDelete) {
      toastManager.add({
        type: "info",
        title: m(msg`Deleting tasks is only available on directly connected environments.`),
      });
      return;
    }
    const ok = await runMutation(taskboardEnvironment.delete, { id: task.id });
    if (ok) onClose();
  };

  const handleCopyPrompt = async () => {
    try {
      const ok = await writeTextToClipboard(
        buildTaskRelayPrompt(task, events, { links }),
        namedClipboardTarget("task prompt"),
      );
      if (ok) {
        setCopiedPrompt(true);
        toastManager.add({ type: "success", title: m(msg`Copied task prompt for AI`) });
        setTimeout(() => setCopiedPrompt(false), 1500);
      }
    } catch {
      // Clipboard helper shows error
    }
  };

  const handleCopySha = async (sha: string) => {
    try {
      const ok = await writeTextToClipboard(sha, namedClipboardTarget("commit SHA"));
      if (ok) {
        toastManager.add({ type: "success", title: m(msg`Copied commit SHA`) });
      }
    } catch {
      // Clipboard helper shows error
    }
  };

  return (
    <>
      {/* Fixed Header */}
      <header className="flex shrink-0 flex-col gap-2.5 border-b border-border bg-background px-5 pt-4 pb-3.5 max-sm:px-4">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
              #{task.id}
            </span>
            {task.repo.trim() ? (
              <Badge variant="secondary" size="sm">
                <span className="max-w-40 truncate">{task.repo}</span>
              </Badge>
            ) : null}
            {task.relayCount > 0 ? (
              <Badge variant="outline" size="sm">
                <span className="tabular-nums">
                  <T>
                    <Var>{task.relayCount}</Var> relays
                  </T>
                </span>
              </Badge>
            ) : null}
            {task.commitCount > 0 ? (
              <Badge variant="outline" size="sm">
                <span className="tabular-nums">
                  <T>
                    <Var>{task.commitCount}</Var> commits
                  </T>
                </span>
              </Badge>
            ) : null}
            {isPeerTarget ? (
              <Badge variant="outline" size="sm">
                <T>Paired</T>
              </Badge>
            ) : null}
            {readOnly ? (
              <Badge variant="warning" size="sm">
                <T>Read-only</T>
              </Badge>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {task.status !== "done" && !readOnly ? (
              canLaunch ? (
                <Button
                  size="compact"
                  variant="default"
                  disabled={isLaunching}
                  onClick={() => onLaunch(task, events, links)}
                >
                  {isLaunching ? (
                    <Spinner className="size-3.5" />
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
                      <span className="inline-flex">
                        <Button size="compact" variant="default" disabled>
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
                  <TooltipPopup side="bottom">
                    {gt`Direct connection required to start a thread`}
                  </TooltipPopup>
                </Tooltip>
              )
            ) : null}

            <Button size="compact" variant="outline" onClick={() => void handleCopyPrompt()}>
              {copiedPrompt ? <CheckIcon className="text-success-foreground" /> : <CopyIcon />}
              <span>
                <T>Copy for AI</T>
              </span>
            </Button>

            {canDelete ? (
              confirmDelete ? (
                <div className="flex items-center gap-1">
                  <Button
                    size="compact"
                    variant="destructive"
                    disabled={busyAction}
                    onClick={() => void handleDelete()}
                  >
                    <T>Confirm delete</T>
                  </Button>
                  <Button size="compact" variant="outline" onClick={() => setConfirmDelete(false)}>
                    <T>Cancel</T>
                  </Button>
                </div>
              ) : (
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label={gt`Delete task`}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2Icon />
                </Button>
              )
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="inline-flex">
                      <Button
                        size="icon-xs"
                        variant="ghost-destructive"
                        aria-label={gt`Delete task`}
                        disabled
                      >
                        <Trash2Icon />
                      </Button>
                    </span>
                  }
                />
                <TooltipPopup side="bottom">
                  {readOnly
                    ? gt`This paired environment is read-only`
                    : gt`Deleting tasks is only available on directly connected environments`}
                </TooltipPopup>
              </Tooltip>
            )}

            <Button size="icon-xs" variant="ghost" aria-label={gt`Close drawer`} onClick={onClose}>
              <XIcon />
            </Button>
          </div>
        </div>

        {/* Editable Title */}
        <input
          type="text"
          value={drafts.title}
          readOnly={!canEditFields}
          aria-label={gt`Task title`}
          onChange={(event) => setDraftField("title", event.target.value, task.title)}
          onBlur={() => void handleTitleBlur()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
          className={cn(
            "-mx-2 w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-base leading-snug font-semibold text-foreground outline-none",
            canEditFields && "hover:bg-muted/60 focus:border-ring focus:bg-background",
          )}
        />

        {/* 4-state Segmented Control with status icons */}
        <div
          role="radiogroup"
          aria-label={gt`Task status`}
          className="inline-flex w-fit flex-wrap items-center gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5"
        >
          {STATUS_OPTIONS.map((option) => {
            const active =
              (closeFormOpen && option.value === "done") ||
              (parkFormOpen && option.value === "parked") ||
              (!closeFormOpen && !parkFormOpen && task.status === option.value);
            const optionDisabled =
              busyAction ||
              readOnly ||
              (isPeerTarget &&
                task.status !== "done" &&
                (option.value === "todo" || option.value === "doing") &&
                option.value !== task.status);
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={optionDisabled}
                onClick={() => void handleStatusClick(option.value)}
                className={cn(
                  "inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  optionDisabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                  active
                    ? option.value === "parked"
                      ? "bg-warning-surface text-warning-foreground ring-1 ring-warning/30 ring-inset"
                      : option.value === "done"
                        ? "bg-success/10 text-success-foreground ring-1 ring-success/30 ring-inset"
                        : "bg-background text-foreground shadow-xs/5"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <StatusSegmentIcon status={option.value} />
                <span>{m(option.label)}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-4 max-sm:px-4">
        {/* Close Receipt (when done) */}
        {task.status === "done" ? (
          <section className="flex flex-col gap-2 rounded-lg border border-success/30 bg-success/8 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-success-foreground">
                <T>Completion receipt</T>
              </span>
              {task.closedThreadId.trim() ? (
                <Button
                  size="compact"
                  variant="outline"
                  onClick={() => onNavigateThread(task.closedThreadId, taskEnvId)}
                >
                  <span>
                    <T>Open thread</T>
                  </span>
                  <ArrowUpRightIcon />
                </Button>
              ) : null}
            </div>
            {task.closeSummary.trim() ? (
              <p className={cn(styles.drawerBodyText, "whitespace-pre-wrap text-foreground")}>
                {task.closeSummary}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {task.closeCommit.trim() ? (
                <Button
                  size="micro"
                  variant="outline"
                  onClick={() => void handleCopySha(task.closeCommit)}
                >
                  <span className="font-mono tabular-nums">{task.closeCommit.slice(0, 7)}</span>
                  <CopyIcon />
                </Button>
              ) : null}
              {task.prUrl.trim() ? (
                isSafeHttpUrl(task.prUrl) ? (
                  <Badge
                    variant="info"
                    size="sm"
                    render={
                      <a href={task.prUrl.trim()} target="_blank" rel="noopener noreferrer" />
                    }
                  >
                    <PullRequestGlyph.pullRequest aria-hidden />
                    <span>
                      <T>Pull request</T>
                    </span>
                    <ArrowUpRightIcon />
                  </Badge>
                ) : (
                  <span className="text-muted-foreground">{task.prUrl}</span>
                )
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Explicit acceptance & rework review bar */}
        {!readOnly &&
        task.status !== "done" &&
        (remoteAttempts.latest || task.status === "doing") ? (
          <section
            data-testid="taskboard-review-actions"
            className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
          >
            <div className="min-w-0 text-xs leading-relaxed text-muted-foreground sm:min-w-44 sm:flex-1">
              {remoteAttempts.unstoppedCount > 0 || remoteAttempts.pendingRequestCount > 0 ? (
                <span className="font-medium text-warning-foreground">
                  <T>
                    Check remote state before accepting (<Var>{remoteAttempts.unstoppedCount}</Var>{" "}
                    unstopped, <Var>{remoteAttempts.pendingRequestCount}</Var> pending requests).
                  </T>
                </span>
              ) : (
                <T>Explicit acceptance required before moving to Done.</T>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
              <Button
                type="button"
                size="compact"
                variant="outline"
                disabled={busyAction}
                onClick={() => {
                  setCloseFormOpen(false);
                  setParkFormOpen(false);
                  setReworkFormOpen((open) => !open);
                }}
              >
                <T>Request rework</T>
              </Button>
              <Button
                type="button"
                size="compact"
                variant="default"
                disabled={busyAction}
                onClick={() => {
                  setParkFormOpen(false);
                  setReworkFormOpen(false);
                  setCloseFormOpen(true);
                }}
              >
                <CheckCircle2Icon />
                <span>
                  <T>Accept & close</T>
                </span>
              </Button>
            </div>
          </section>
        ) : null}

        {/* Inline Rework Form */}
        {reworkFormOpen && !readOnly ? (
          <form
            data-testid="taskboard-rework-form"
            onSubmit={(event) => void handleSubmitRework(event)}
            className="flex flex-col gap-2.5 rounded-lg border border-warning/30 bg-card p-3.5"
          >
            <h3 className="text-xs font-semibold text-warning-foreground">
              <T>Request rework</T>
            </h3>
            <Textarea
              rows={2}
              required
              autoFocus
              value={reworkMessage}
              onChange={(event) => {
                setReworkMessage(event.target.value);
                setPendingReworkRequestId(null);
              }}
              placeholder={gt`Describe required changes before acceptance…`}
              aria-label={gt`Rework details`}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setReworkFormOpen(false);
                  setReworkMessage("");
                  setPendingReworkRequestId(null);
                }}
              >
                <T>Cancel</T>
              </Button>
              <Button type="submit" size="sm" disabled={busyAction || !reworkMessage.trim()}>
                <T>Submit rework note</T>
              </Button>
            </div>
          </form>
        ) : null}

        {/* Inline Close Form */}
        {closeFormOpen ? (
          <form
            onSubmit={(event) => void handleSubmitClose(event)}
            className="flex flex-col gap-2.5 rounded-lg border border-success/30 bg-card p-3.5"
          >
            <h3 className="text-xs font-semibold text-foreground">
              <T>Close & archive task</T>
            </h3>
            <Input
              type="text"
              size="sm"
              required
              autoFocus
              value={drafts.closeSummary}
              onChange={(event) => {
                setDraftField("closeSummary", event.target.value, task.closeSummary);
                setPendingCloseRequestId(null);
              }}
              placeholder={gt`Completion summary (required)…`}
              aria-label={gt`Completion summary`}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                type="text"
                size="sm"
                value={drafts.closePrUrl}
                onChange={(event) => {
                  setDraftField("closePrUrl", event.target.value, task.prUrl);
                  setPendingCloseRequestId(null);
                }}
                placeholder={gt`PR URL (optional)`}
                aria-label={gt`PR URL`}
              />
              <Input
                type="text"
                size="sm"
                font="mono"
                value={drafts.closeCommit}
                onChange={(event) => {
                  setDraftField("closeCommit", event.target.value, task.closeCommit);
                  setPendingCloseRequestId(null);
                }}
                placeholder={gt`Commit SHA (optional)`}
                aria-label={gt`Commit SHA`}
              />
            </div>
            {unresolvedMutualLinks.length > 0 ? (
              <p className="text-xs text-warning-foreground">
                <T>
                  Note: mutually linked tasks are still open (
                  <Var>{unresolvedMutualLinks.map((link) => `#${link.taskId}`).join(", ")}</Var>).
                </T>
              </p>
            ) : null}
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  clearDraftFields(["closeSummary", "closePrUrl", "closeCommit"]);
                  setCloseFormOpen(false);
                }}
              >
                <T>Cancel</T>
              </Button>
              <Button type="submit" size="sm" disabled={busyAction || !drafts.closeSummary.trim()}>
                <T>Confirm close</T>
              </Button>
            </div>
          </form>
        ) : null}

        {/* Inline Park Form */}
        {parkFormOpen ? (
          <form
            onSubmit={(event) => void handleSubmitPark(event)}
            className="flex flex-col gap-2.5 rounded-lg border border-warning/30 bg-card p-3.5"
          >
            <h3 className="text-xs font-semibold text-warning-foreground">
              <T>Park task</T>
            </h3>
            <Input
              type="text"
              size="sm"
              autoFocus
              value={drafts.parkReasonInput}
              onChange={(event) =>
                setDraftField("parkReasonInput", event.target.value, task.parkReason)
              }
              placeholder={gt`Reason for parking (optional)…`}
              aria-label={gt`Reason for parking`}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  clearDraftFields(["parkReasonInput"]);
                  setParkFormOpen(false);
                }}
              >
                <T>Cancel</T>
              </Button>
              <Button type="submit" size="sm" disabled={busyAction}>
                <T>Confirm park</T>
              </Button>
            </div>
          </form>
        ) : null}

        {/* Properties Section */}
        <section className="rounded-lg border border-border bg-card p-3.5">
          {isPeerTarget ? (
            <p className="mb-2.5 text-xs text-muted-foreground">
              {readOnly ? (
                <T>This paired environment is read-only.</T>
              ) : (
                <T>
                  Paired remote: field edits require a direct connection. You can still park, close,
                  reopen, or add notes.
                </T>
              )}
            </p>
          ) : null}
          <div className="grid grid-cols-1 items-center gap-x-3 gap-y-2 sm:grid-cols-[84px_minmax(0,1fr)]">
            {!isPeerTarget && (
              <>
                <span className="text-xs text-muted-foreground">
                  <T>Linked canvas</T>
                </span>
                <CanvasPicker
                  canvases={canvases}
                  onOpenCanvas={onOpenCanvas}
                  value={task.canvasId}
                  disabled={!canEditFields || busyAction}
                  onChange={(canvasId) =>
                    void runMutation(taskboardEnvironment.update, {
                      id: task.id,
                      canvasId,
                      actor: "user",
                      envId: taskEnvId,
                    })
                  }
                />
              </>
            )}
            <label
              htmlFor={`tb-repo-${task.id}`}
              className="text-xs font-medium text-muted-foreground"
            >
              <T>Repository</T>
            </label>
            <datalist id={"repos-" + task.id}>
              {availableRepos.map((repo) => (
                <option key={repo} value={repo} />
              ))}
            </datalist>
            <Input
              list={"repos-" + task.id}
              id={`tb-repo-${task.id}`}
              type="text"
              size="sm"
              disabled={!canEditFields}
              value={drafts.repo}
              onChange={(event) => setDraftField("repo", event.target.value, task.repo)}
              onBlur={() => {
                const rawRepo = drafts.repo;
                const trimmed = rawRepo.trim();
                if (trimmed !== task.repo) {
                  void handleFieldUpdate({ repo: trimmed }, { repo: rawRepo });
                } else {
                  clearSubmittedDraftFields({ repo: rawRepo });
                }
              }}
              placeholder={gt`e.g. t3code`}
            />

            <label
              htmlFor={`tb-project-${task.id}`}
              className="text-xs font-medium text-muted-foreground"
            >
              <T>Project</T>
            </label>
            <Select
              disabled={!canEditFields}
              value={task.projectId || AUTO_PROJECT_VALUE}
              onValueChange={(value) => {
                const nextProjectId = !value || value === AUTO_PROJECT_VALUE ? "" : value;
                if (nextProjectId !== task.projectId) {
                  void handleFieldUpdate({ projectId: nextProjectId }, {});
                }
              }}
            >
              <SelectTrigger id={`tb-project-${task.id}`} size="sm">
                <SelectValue>{selectedProjectTitle}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={AUTO_PROJECT_VALUE}>
                  {gt`Auto match by repo or Scratch`}
                </SelectItem>
                {envProjects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>

            <label
              htmlFor={`tb-next-${task.id}`}
              className="text-xs font-medium text-muted-foreground"
            >
              <T>Next step</T>
            </label>
            <Input
              id={`tb-next-${task.id}`}
              type="text"
              size="sm"
              disabled={!canEditFields}
              value={drafts.nextStep}
              onChange={(event) => setDraftField("nextStep", event.target.value, task.nextStep)}
              onBlur={() => {
                const rawNextStep = drafts.nextStep;
                const trimmed = rawNextStep.trim();
                if (trimmed !== task.nextStep) {
                  void handleFieldUpdate({ nextStep: trimmed }, { nextStep: rawNextStep });
                } else {
                  clearSubmittedDraftFields({ nextStep: rawNextStep });
                }
              }}
              placeholder={gt`Concrete next action…`}
            />

            {task.status === "parked" || task.parkReason.trim() ? (
              <>
                <label
                  htmlFor={`tb-park-${task.id}`}
                  className="text-xs font-medium text-warning-foreground"
                >
                  <T>Park reason</T>
                </label>
                <Input
                  id={`tb-park-${task.id}`}
                  type="text"
                  size="sm"
                  disabled={!canEditFields}
                  value={drafts.parkReason}
                  onChange={(event) =>
                    setDraftField("parkReason", event.target.value, task.parkReason)
                  }
                  onBlur={() => {
                    const rawParkReason = drafts.parkReason;
                    const trimmed = rawParkReason.trim();
                    if (trimmed !== task.parkReason) {
                      void handleFieldUpdate(
                        { parkReason: trimmed },
                        { parkReason: rawParkReason },
                      );
                    } else {
                      clearSubmittedDraftFields({ parkReason: rawParkReason });
                    }
                  }}
                  placeholder={gt`Why is this paused?`}
                />
              </>
            ) : null}
          </div>
        </section>

        {/* Description Section (15px / 1.75) */}
        <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">
              <T>Background & notes</T>
            </span>
            {canEditFields && !(editingDescription || overrides.description !== undefined) ? (
              <Button size="xs" variant="ghost" onClick={() => setEditingDescription(true)}>
                <T>Edit</T>
              </Button>
            ) : null}
          </div>

          {canEditFields && (editingDescription || overrides.description !== undefined) ? (
            <div className="flex flex-col gap-2">
              <Textarea
                rows={3}
                value={drafts.description}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    e.preventDefault();
                    clearDraftFields(["description"]);
                    setEditingDescription(false);
                  }
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    if (!busyAction) void handleSaveDescription();
                  }
                }}
                autoFocus
                onChange={(event) =>
                  setDraftField("description", event.target.value, task.description)
                }
                placeholder={gt`Describe context, constraints, or acceptance criteria…`}
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    clearDraftFields(["description"]);
                    setEditingDescription(false);
                  }}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busyAction}
                  onClick={() => void handleSaveDescription()}
                >
                  <T>Save</T>
                </Button>
              </div>
            </div>
          ) : (
            <div
              role={canEditFields ? "button" : undefined}
              tabIndex={canEditFields ? 0 : undefined}
              onClick={canEditFields ? () => setEditingDescription(true) : undefined}
              onKeyDown={
                canEditFields
                  ? (event) => {
                      if (
                        event.target === event.currentTarget &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault();
                        setEditingDescription(true);
                      }
                    }
                  : undefined
              }
              className={cn(
                styles.drawerBodyText,
                "rounded-md px-1 py-0.5 whitespace-pre-wrap outline-none",
                canEditFields &&
                  "cursor-pointer focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                task.description.trim() ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {task.description.trim() ? (
                <TaskboardNotes
                  text={task.description}
                  disabled={!canEditFields || busyAction}
                  onToggle={(line) =>
                    void runMutation(taskboardEnvironment.update, {
                      id: task.id,
                      description: toggleMarkdownChecklistLine(task.description, line),
                      actor: "user",
                      envId: taskEnvId,
                    })
                  }
                />
              ) : (
                <T>Click to add context and acceptance criteria…</T>
              )}
            </div>
          )}
        </section>

        {/* Linked Tasks Section */}
        <section className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
              <T>
                Linked tasks (<Var>{links.length}</Var>)
              </T>
            </h3>
          </div>

          {links.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No linked tasks yet.</T>
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {links.map((link) => (
                <div
                  key={`${link.kind}:${link.direction}:${link.taskId}`}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    disabled={!onSelectTask}
                    onClick={() => onSelectTask?.(link.taskId)}
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-2 text-left text-xs",
                      onSelectTask && "cursor-pointer hover:underline",
                    )}
                  >
                    <Badge variant="outline" size="sm" className="shrink-0">
                      {linkRelationshipLabel(link, gt)}
                    </Badge>
                    <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                      #{link.taskId}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {link.title}
                    </span>
                    <Badge
                      variant={link.status === "done" ? "secondary" : "outline"}
                      size="sm"
                      className="shrink-0"
                    >
                      {linkStatusLabel(link.status, gt)}
                    </Badge>
                  </button>
                  {canEditFields ? (
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={busyAction}
                      aria-label={gt`Remove linked task`}
                      onClick={() => {
                        const isIncomingDependsOn =
                          link.kind === "depends_on" && link.direction === "incoming";
                        void runMutation(taskboardEnvironment.linkRemove, {
                          id: isIncomingDependsOn ? link.taskId : task.id,
                          targetId: isIncomingDependsOn ? task.id : link.taskId,
                          kind: link.kind,
                        });
                      }}
                    >
                      <XIcon />
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {canEditFields ? (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Select
                disabled={busyAction}
                value={newLinkKind}
                onValueChange={(value) => {
                  if (value === "depends_on" || value === "mutual" || value === "related") {
                    setNewLinkKind(value);
                    setNewLinkTargetId(NO_LINK_TARGET_VALUE);
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={gt`Link relationship`}
                  className="w-32 shrink-0"
                >
                  <SelectValue>
                    {newLinkKind === "depends_on"
                      ? gt`Blocked by`
                      : newLinkKind === "mutual"
                        ? gt`Mutual`
                        : gt`Related`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="depends_on">{gt`Blocked by`}</SelectItem>
                  <SelectItem value="mutual">{gt`Mutual`}</SelectItem>
                  <SelectItem value="related">{gt`Related`}</SelectItem>
                </SelectPopup>
              </Select>

              <Select
                disabled={busyAction || linkCandidates.length === 0}
                value={
                  selectedLinkCandidate ? String(selectedLinkCandidate.id) : NO_LINK_TARGET_VALUE
                }
                onValueChange={(value) => setNewLinkTargetId(value ?? NO_LINK_TARGET_VALUE)}
              >
                <SelectTrigger size="sm" aria-label={gt`Target task`} className="min-w-0 flex-1">
                  <SelectValue>
                    {selectedLinkCandidate
                      ? `#${selectedLinkCandidate.id} ${selectedLinkCandidate.title}`
                      : linkCandidates.length === 0
                        ? gt`No other tasks available`
                        : gt`Select task…`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup className="max-h-64">
                  <SelectItem value={NO_LINK_TARGET_VALUE}>{gt`Select task…`}</SelectItem>
                  {linkCandidates.map((candidate) => (
                    <SelectItem key={candidate.id} value={String(candidate.id)}>
                      #{candidate.id} · {candidate.title} ({linkStatusLabel(candidate.status, gt)})
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busyAction || !selectedLinkCandidate}
                onClick={() => {
                  if (!selectedLinkCandidate) return;
                  void runMutation(taskboardEnvironment.linkAdd, {
                    id: task.id,
                    targetId: selectedLinkCandidate.id,
                    kind: newLinkKind,
                  }).then((ok) => {
                    if (ok) setNewLinkTargetId(NO_LINK_TARGET_VALUE);
                  });
                }}
              >
                <T>Link</T>
              </Button>
            </div>
          ) : null}
        </section>

        {/* Timeline Section */}
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3.5">
          <h3 className="text-xs font-semibold text-muted-foreground">
            <T>
              Timeline (<Var>{events.length}</Var>)
            </T>
          </h3>
          <TaskboardTimeline
            remoteWork={detail.remoteWork}
            task={task}
            events={events}
            environmentId={taskEnvId}
            onNavigateThread={onNavigateThread}
          />
        </section>
      </div>

      {/* Fixed Footer Append Bar */}
      {!readOnly ? (
        <form
          onSubmit={(event) => void handleAppendSubmit(event)}
          className="flex shrink-0 flex-col gap-2 border-t border-border bg-background px-5 pt-3 pb-4 max-sm:px-4"
        >
          <div className="inline-flex w-fit items-center gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5">
            <button
              type="button"
              onClick={() => setAppendMode("note")}
              className={cn(
                "inline-flex h-6 cursor-pointer items-center rounded-md px-2.5 text-xs font-medium transition-colors",
                appendMode === "note"
                  ? "bg-background text-foreground shadow-xs/5"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <T>Note</T>
            </button>
            <button
              type="button"
              onClick={() => setAppendMode("commit")}
              className={cn(
                "inline-flex h-6 cursor-pointer items-center rounded-md px-2.5 text-xs font-medium transition-colors",
                appendMode === "commit"
                  ? "bg-background text-foreground shadow-xs/5"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <T>Log commit</T>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {appendMode === "commit" ? (
              <Input
                type="text"
                size="sm"
                font="mono"
                value={appendSha}
                onChange={(event) => setAppendSha(event.target.value)}
                placeholder={gt`SHA`}
                aria-label={gt`Commit SHA`}
                className="w-28 shrink-0"
              />
            ) : null}
            <Textarea
              rows={1}
              size="sm"
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  e.keyCode !== 229
                ) {
                  e.preventDefault();
                  if (!busyAction && appendMessage.trim()) e.currentTarget.form?.requestSubmit();
                }
              }}
              value={appendMessage}
              onChange={(event) => {
                setAppendMessage(event.target.value);
                if (appendMode === "commit") setPendingCommitRequestId(null);
                else setPendingNoteRequestId(null);
              }}
              placeholder={
                appendMode === "commit" ? gt`Commit message or summary…` : gt`Add progress note…`
              }
              aria-label={gt`Activity message`}
              className="min-w-0 flex-1 [&_textarea]:max-h-28"
            />
            <Button type="submit" size="sm" disabled={busyAction || !appendMessage.trim()}>
              <T>Add</T>
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}
