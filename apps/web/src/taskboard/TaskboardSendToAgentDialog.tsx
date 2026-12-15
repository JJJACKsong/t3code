import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useContext } from "react";
import { taskboardEnvironment } from "./taskboardAtoms";
import { useLaunchTaskThread } from "./useLaunchTaskThread";
import {
  buildTaskRelayPrompt,
  orderTaskboardTargetThreads,
  resolveTargetProjectForTask,
} from "./taskboard.logic";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { TaskboardEvent, TaskboardTask, EnvironmentId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { msg, T, useGT } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  FolderIcon,
  MessageSquareIcon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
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
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useComposerDraftStore } from "~/composerDraftStore";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
const LAST_TASKBOARD_PROJECT_KEY = "t3code:taskboard-send-project:v1";

function readStoredProjectId(environmentId: EnvironmentId): string | null {
  try {
    return window.localStorage.getItem(`${LAST_TASKBOARD_PROJECT_KEY}:${environmentId}`);
  } catch {
    return null;
  }
}

function writeStoredProjectId(environmentId: EnvironmentId, projectId: string) {
  try {
    window.localStorage.setItem(`${LAST_TASKBOARD_PROJECT_KEY}:${environmentId}`, projectId);
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function TaskboardSendToAgentDialog({
  environmentId,
  task,
  initialEvents,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: TaskboardTask;
  readonly initialEvents?: ReadonlyArray<TaskboardEvent>;
  readonly onClose: () => void;
}) {
  const registry = useContext(RegistryContext);
  const { launchTaskThread } = useLaunchTaskThread();
  const result = useAtomValue(taskboardEnvironment.get({ environmentId, input: { id: task.id } }));
  const detail = AsyncResult.getOrElse(result, () => null);
  const liveTask = detail?.task ?? task;
  const liveEvents = detail?.events ?? initialEvents ?? [];
  const claimedId = liveTask.currentThreadId;
  const gt = useGT();
  const router = useRouter();
  const handleNewThread = useNewThreadHandler();
  const allProjects = useProjects();
  const allThreads = useVisibleThreadShells();

  const envProjects = allProjects.filter((project) => project.environmentId === environmentId);
  const projectById = new Map(envProjects.map((project) => [project.id, project]));
  const envThreads = orderTaskboardTargetThreads(
    allThreads.filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.archivedAt === null &&
        thread.delegatedFrom === null,
    ),
    claimedId,
  );
  const [mode, setDestinationMode] = useState<"project" | "thread" | null>(null);
  const destinationMode =
    mode ??
    (liveTask.status === "doing" && envThreads.some((t) => t.id === claimedId)
      ? "thread"
      : "project");
  const [stored] = useState(() => readStoredProjectId(environmentId));
  const [projectChoice, setSelectedProjectId] = useState<string | null>(null);
  const selectedProjectId =
    projectChoice ??
    resolveTargetProjectForTask(liveTask, envProjects, environmentId)?.id ??
    envProjects.find((p) => p.id === stored)?.id ??
    envProjects.find((p) => !p.isScratch)?.id ??
    envProjects[0]?.id;
  const targetProject = envProjects.find((p) => p.id === selectedProjectId);
  const [threadChoice, setSelectedThreadId] = useState<string | null>(null);
  const [autoClaim, setAutoClaim] = useState(true);
  const [threadFilter, setThreadFilter] = useState("");

  const [extraInstruction, setExtraInstruction] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const normalizedFilter = threadFilter.trim().toLowerCase();
  const filteredThreads = normalizedFilter
    ? envThreads.filter((thread) => {
        const projectName = projectById.get(thread.projectId)?.title ?? "";
        return (
          thread.title.toLowerCase().includes(normalizedFilter) ||
          projectName.toLowerCase().includes(normalizedFilter)
        );
      })
    : envThreads;

  const selectedThreadId = threadChoice ?? filteredThreads[0]?.id;
  const targetThread = filteredThreads.find((t) => t.id === selectedThreadId);
  const prompt = buildTaskRelayPrompt(liveTask, liveEvents, { extraInstruction });
  const handleCopyPrompt = async () => {
    const ok = await writeTextToClipboard(prompt, namedClipboardTarget("task agent prompt"));
    if (ok) {
      setCopiedPrompt(true);
      toastManager.add({ type: "success", title: m(msg("Copied agent prompt")) });
      setTimeout(() => setCopiedPrompt(false), 1500);
    }
  };

  const submit = async (direct: boolean) => {
    if (destinationMode === "project") {
      if (!targetProject) return;
      writeStoredProjectId(environmentId, targetProject.id);
      if (direct) {
        if (
          await launchTaskThread(environmentId, liveTask, liveEvents, {
            preferredProject: targetProject,
            extraInstruction,
          })
        )
          onClose();
      } else {
        await handleNewThread(scopeProjectRef(environmentId, targetProject.id), { prompt });
        onClose();
      }
      return;
    }
    if (!targetThread) return;
    if (autoClaim && targetThread.id !== claimedId) {
      const claim = await runAtomCommand(
        registry,
        taskboardEnvironment.claim,
        {
          environmentId,
          input: {
            id: liveTask.id,
            threadId: targetThread.id,
            threadTitle: targetThread.title,
            actor: "user",
            envId: environmentId,
          },
        },
        { label: "taskboard:claim-existing", reportFailure: false, reportDefect: true },
      );
      if (claim._tag === "Failure") throw squashAtomCommandFailure(claim);
    }
    const store = useComposerDraftStore.getState();
    const threadRef = scopeThreadRef(environmentId, targetThread.id);
    const existing = store.getComposerDraft(threadRef)?.prompt.trim() ?? "";
    store.setPrompt(threadRef, existing ? `${existing}\n\n${prompt}` : prompt);
    onClose();
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId: targetThread.id }),
    });
  };
  const loadingDetail = AsyncResult.isInitial(result) && detail === null;
  const busy = submitting || loadingDetail;
  const canSubmit = !busy && Boolean(destinationMode === "project" ? targetProject : targetThread);
  const handleSubmit = (direct: boolean) => {
    if (!canSubmit) return;
    setSubmitting(true);
    void submit(direct)
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: m(msg("Could not send task to Agent")),
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setSubmitting(false));
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Send task to Agent</T>
          </DialogTitle>
          <DialogDescription>
            <span className="flex items-center gap-2">
              <span className="min-w-0 truncate">
                #{liveTask.id} · {liveTask.title}
              </span>
              {loadingDetail ? (
                <Spinner className="size-3 shrink-0" />
              ) : AsyncResult.isFailure(result) && !detail ? (
                <span className="shrink-0 text-warning-foreground">
                  <T>Could not load task details.</T>
                </span>
              ) : null}
            </span>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="flex flex-col gap-4">
            {/* Destination mode */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                <T>Destination</T>
              </span>
              <ToggleGroup
                variant="segmented"
                value={[destinationMode]}
                onValueChange={(next) => {
                  const val = next[0];
                  if (val === "project" || val === "thread") {
                    setDestinationMode(val);
                  }
                }}
              >
                <Toggle value="project">
                  <FolderIcon className="size-3.5" />
                  <span>
                    <T>New thread in project</T>
                  </span>
                </Toggle>
                <Toggle value="thread" disabled={envThreads.length === 0}>
                  <MessageSquareIcon className="size-3.5" />
                  <span>
                    <T>Existing thread</T>
                  </span>
                </Toggle>
              </ToggleGroup>
            </div>

            {destinationMode === "project" ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>Target project</T>
                </span>
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-card/50 p-1.5">
                  {envProjects.length === 0 ? (
                    <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                      <T>No projects found in this environment.</T>
                    </div>
                  ) : (
                    envProjects.map((project) => {
                      const active = project.id === selectedProjectId;
                      return (
                        <button
                          key={project.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedProjectId(project.id)}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                            active
                              ? "border-primary/50 bg-primary/10 text-foreground"
                              : "border-transparent text-foreground hover:bg-accent/60",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <FolderIcon
                              aria-hidden
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                            <span className="truncate font-medium">{project.title}</span>
                          </span>
                          <span className="max-w-48 truncate font-mono text-2xs text-muted-foreground">
                            {project.workspaceRoot}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    <T>Target thread</T>
                  </span>
                  <div className="flex w-52 items-center gap-1.5">
                    <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <Input
                      type="text"
                      size="compact"
                      value={threadFilter}
                      onChange={(event) => {
                        setThreadFilter(event.target.value);
                        setSelectedThreadId(null);
                      }}
                      placeholder={gt("Filter threads...")}
                      aria-label={gt("Filter threads")}
                    />
                  </div>
                </div>
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-card/50 p-1.5">
                  {filteredThreads.length === 0 ? (
                    <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                      <T>No matching threads.</T>
                    </div>
                  ) : (
                    filteredThreads.slice(0, 30).map((thread) => {
                      const active = thread.id === selectedThreadId;
                      const projectName = projectById.get(thread.projectId)?.title ?? "";
                      return (
                        <button
                          key={thread.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedThreadId(thread.id)}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                            active
                              ? "border-primary/50 bg-primary/10 text-foreground"
                              : "border-transparent text-foreground hover:bg-accent/60",
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate font-medium">
                            {thread.title}
                          </span>
                          {thread.id === claimedId ? (
                            <Badge size="sm">
                              <T>Claimed</T>
                            </Badge>
                          ) : null}
                          {projectName ? (
                            <Badge variant="secondary" size="sm">
                              {projectName}
                            </Badge>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {destinationMode === "thread" && targetThread && targetThread.id !== claimedId ? (
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-card/50 px-3 py-2 text-xs">
                <T>Claim task for this thread</T>
                <input
                  type="checkbox"
                  checked={autoClaim}
                  onChange={(event) => setAutoClaim(event.target.checked)}
                  className="size-4 accent-primary"
                />
              </label>
            ) : null}
            {/* Optional extra instruction */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="taskboard-send-extra-instruction"
                className="text-xs font-medium text-muted-foreground"
              >
                <T>Extra instruction (optional)</T>
              </label>
              <Textarea
                id="taskboard-send-extra-instruction"
                rows={2}
                size="sm"
                value={extraInstruction}
                onChange={(event) => setExtraInstruction(event.target.value)}
                placeholder={gt("e.g. Implement these UI changes directly and run tests...")}
              />
            </div>
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void handleCopyPrompt()}
          >
            {copiedPrompt ? <CheckIcon className="text-success-foreground" /> : <CopyIcon />}
            <span>
              <T>Copy prompt</T>
            </span>
          </Button>
          {destinationMode === "project" ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={!canSubmit}
              onClick={() => handleSubmit(true)}
            >
              <T>Send &amp; claim now</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="default"
            disabled={!canSubmit}
            onClick={() => handleSubmit(false)}
          >
            {submitting ? <Spinner className="size-3.5" /> : <BotIcon />}
            <span>
              <T>Open in composer</T>
            </span>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
