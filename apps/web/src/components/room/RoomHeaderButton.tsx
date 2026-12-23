import {
  AuthOrchestrationOperateScope,
  normalizeRoomHandle,
  type EnvironmentId,
  type ProjectId,
  type ProviderInstanceId,
  type RoomWorkspaceMode,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArchiveIcon, PlusIcon, SquareIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

function seatDotClass(state: string): string {
  switch (state) {
    case "waiting_owner":
      return "bg-warning";
    case "error":
      return "bg-destructive";
    case "cooking":
    case "working":
      return "bg-primary";
    case "paused":
      return "bg-muted-foreground/70";
    default:
      return "bg-muted-foreground/40";
  }
}

export function RoomHeaderButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
}) {
  const { threadRef, threadTitle } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const operateDenied = useEnvironmentScopeDenied(
    threadRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const sub = useEnvironmentQuery(
    roomsEnvironment.subscribe({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const allProjects = useProjects();
  const projects = allProjects.filter(
    (project) => project.environmentId === threadRef.environmentId && !project.isScratch,
  );
  const providersByEnvironment = useEnvironmentProviders();
  const linkedEnvironments = [...useLinkedEnvironments(threadRef.environmentId).entries()].map(
    ([environmentId, label]) => ({ environmentId, label }),
  );

  const createRoom = useAtomCommand(roomsEnvironment.createRoom, { reportFailure: true });
  const addSeat = useAtomCommand(roomsEnvironment.addSeat, { reportFailure: true });
  const stopRoom = useAtomCommand(roomsEnvironment.stopRoom, { reportFailure: true });
  const archiveRoom = useAtomCommand(roomsEnvironment.archiveRoom, { reportFailure: true });

  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [seatSourceMode, setSeatSourceMode] = useState<"new" | "existing">("new");
  const [existingThreadId, setExistingThreadId] = useState<string>("");
  const [handleInput, setHandleInput] = useState("");
  const [responsibilityInput, setResponsibilityInput] = useState("");
  const [targetEnvironmentId, setTargetEnvironmentId] = useState<string>("");
  const [targetProjectId, setTargetProjectId] = useState<string>("");
  const [remoteProjectIdInput, setRemoteProjectIdInput] = useState<string>("");
  const [workspaceMode, setWorkspaceMode] = useState<RoomWorkspaceMode>("read_only");
  const [providerKey, setProviderKey] = useState<string>("");
  const [initialPrompt, setInitialPrompt] = useState("");

  const visibleThreads = useVisibleThreadShells(addOpen && seatSourceMode === "existing");

  const isRemoteSelected =
    targetEnvironmentId.length > 0 && targetEnvironmentId !== threadRef.environmentId;
  const effectiveEnvId = (
    isRemoteSelected ? targetEnvironmentId : threadRef.environmentId
  ) as EnvironmentId;
  const providers = (providersByEnvironment.get(effectiveEnvId) ?? []).filter(
    (provider) => provider.enabled && provider.models.length > 0,
  );
  const remoteProjects = isRemoteSelected
    ? allProjects.filter(
        (project) => project.environmentId === effectiveEnvId && !project.isScratch,
      )
    : [];

  const detail = sub.data?.detail ?? null;
  const archivedRoom = sub.data?.archivedRoom ?? null;
  const seats = detail?.seats ?? [];
  const existingSeatThreadKeys = new Set(
    seats.map((seat) => `${seat.environmentId}:${seat.threadId}`),
  );
  const attachableThreads = visibleThreads.filter(
    (thread) =>
      thread.environmentId === effectiveEnvId &&
      thread.lineage.parentThreadId === null &&
      !existingSeatThreadKeys.has(`${thread.environmentId}:${thread.id}`),
  );

  const workingCount = seats.filter(
    (seat) => seat.state === "cooking" || seat.state === "working",
  ).length;
  const attentionCount = seats.filter(
    (seat) => seat.state === "waiting_owner" || seat.state === "error",
  ).length;

  const modelChoices = providers.flatMap((provider) =>
    provider.models.map((model) => ({
      key: `${provider.instanceId}::${model.slug}`,
      instanceId: provider.instanceId,
      model: model.slug,
      label: `${provider.displayName ?? provider.instanceId} · ${model.name || model.slug}`,
    })),
  );

  const effectiveProjectId = (targetProjectId ||
    detail?.room.projectId ||
    projects[0]?.id ||
    "") as ProjectId;
  const effectiveRemoteProjectId = (
    remoteProjects.length > 0
      ? remoteProjects.some((p) => p.id === targetProjectId)
        ? targetProjectId
        : (remoteProjects[0]?.id ?? "")
      : remoteProjectIdInput.trim()
  ) as ProjectId;
  const selectedModelChoice =
    modelChoices.find((choice) => choice.key === providerKey) ?? modelChoices[0] ?? null;

  const handleCreateRoom = () => {
    setBusy(true);
    void createRoom({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        title: threadTitle,
        wakePolicy: "bench_only",
      },
    }).then(() => setBusy(false));
  };

  const resetAddForm = () => {
    setSeatSourceMode("new");
    setExistingThreadId("");
    setHandleInput("");
    setResponsibilityInput("");
    setTargetEnvironmentId("");
    setTargetProjectId("");
    setRemoteProjectIdInput("");
    setProviderKey("");
    setInitialPrompt("");
    setWorkspaceMode("read_only");
  };

  const handleSubmitSeat = () => {
    if (detail === null) return;
    const rawHandle = handleInput.trim();
    if (!rawHandle) {
      toastManager.add({ type: "warning", title: gt`Enter a role handle` });
      return;
    }

    if (seatSourceMode === "existing") {
      if (!existingThreadId) {
        toastManager.add({ type: "warning", title: gt`Select an existing thread` });
        return;
      }
      setBusy(true);
      const existingThreadIds = new Set(seats.map((seat) => seat.threadId));
      void addSeat({
        environmentId: threadRef.environmentId,
        input: {
          roomId: detail.room.id,
          handle: normalizeRoomHandle(rawHandle),
          name: rawHandle,
          ...(responsibilityInput.trim() ? { responsibility: responsibilityInput.trim() } : {}),
          ...(isRemoteSelected ? { environmentId: effectiveEnvId } : {}),
          threadId: existingThreadId as ThreadId,
          workspaceMode,
          ...(initialPrompt.trim() ? { initialPrompt: initialPrompt.trim() } : {}),
        },
      }).then((result) => {
        setBusy(false);
        if (result._tag === "Success") {
          const added = result.value.seats.find((seat) => !existingThreadIds.has(seat.threadId));
          setAddOpen(false);
          resetAddForm();
          if (added) {
            openSideThread({
              threadRef: { environmentId: added.environmentId, threadId: added.threadId },
              panelRef: threadRef,
              intent: "panel",
              navigate: (targetRef) =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(targetRef),
                }),
            });
          }
        }
      });
      return;
    }

    if (selectedModelChoice === null) return;
    const resolvedProjectId = isRemoteSelected ? effectiveRemoteProjectId : effectiveProjectId;
    if (isRemoteSelected && !resolvedProjectId) {
      toastManager.add({ type: "warning", title: gt`Enter target project ID on remote machine` });
      return;
    }
    setBusy(true);
    const existingThreadIds = new Set(seats.map((seat) => seat.threadId));
    void addSeat({
      environmentId: threadRef.environmentId,
      input: {
        roomId: detail.room.id,
        handle: normalizeRoomHandle(rawHandle),
        name: rawHandle,
        ...(responsibilityInput.trim() ? { responsibility: responsibilityInput.trim() } : {}),
        ...(isRemoteSelected ? { environmentId: effectiveEnvId } : {}),
        ...(resolvedProjectId ? { targetProjectId: resolvedProjectId } : {}),
        workspaceMode,
        modelSelection: {
          instanceId: selectedModelChoice.instanceId as ProviderInstanceId,
          model: selectedModelChoice.model,
        },
        ...(initialPrompt.trim() ? { initialPrompt: initialPrompt.trim() } : {}),
      },
    }).then((result) => {
      setBusy(false);
      if (result._tag === "Success") {
        const added = result.value.seats.find((seat) => !existingThreadIds.has(seat.threadId));
        setAddOpen(false);
        resetAddForm();
        if (added) {
          openSideThread({
            threadRef: { environmentId: added.environmentId, threadId: added.threadId },
            panelRef: threadRef,
            intent: "panel",
            navigate: (targetRef) =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(targetRef),
              }),
          });
        }
      }
    });
  };

  const handleStopRoom = () => {
    if (detail === null) return;
    setBusy(true);
    void stopRoom({
      environmentId: threadRef.environmentId,
      input: { roomId: detail.room.id },
    }).then((result) => {
      setBusy(false);
      if (result._tag !== "Success") return;
      const value = result.value;
      const interruptedCount = value.interruptedHandles.length;
      const cancelledQueuedCount = (value.results ?? []).reduce(
        (sum, row) => sum + (row.cancelledQueuedCount ?? 0),
        0,
      );
      const cancelledWorkflowCount = value.cancelledWorkflowRunIds?.length ?? 0;
      const summary = gt`Interrupted: ${{ interruptedCount }} · Queued cancelled: ${{ cancelledQueuedCount }} · Workflows cancelled: ${{ cancelledWorkflowCount }}`;
      if (value.allStopped === false) {
        const failed = (value.results ?? [])
          .filter((r) => r.outcome === "failed" || r.outcome === "unknown")
          .map((r) => `@${r.handle}`)
          .join(", ");
        toastManager.add({
          type: "error",
          title: gt`Some room seats failed to stop`,
          description: failed ? `${summary} · ${failed}` : summary,
        });
      } else {
        toastManager.add({
          type: "info",
          title: gt`Room stopped`,
          description: summary,
        });
      }
    });
  };

  const handleArchiveRoom = () => {
    if (detail === null) return;
    setBusy(true);
    void archiveRoom({
      environmentId: threadRef.environmentId,
      input: { roomId: detail.room.id, archived: detail.room.archivedAt === null },
    }).then(() => setBusy(false));
  };

  const handleRestoreArchivedRoom = () => {
    if (archivedRoom === null) return;
    setBusy(true);
    void archiveRoom({
      environmentId: threadRef.environmentId,
      input: { roomId: archivedRoom.room.id, archived: false },
    }).then(() => setBusy(false));
  };

  if (detail === null) {
    if (archivedRoom !== null) {
      return (
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={busy || operateDenied}
            onClick={handleRestoreArchivedRoom}
            className="shrink-0"
          >
            <ArchiveIcon aria-hidden className="size-3.5" />
            <span className="text-xs">
              <T>Restore room</T>
            </span>
          </Button>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busy || operateDenied}
                  onClick={handleCreateRoom}
                  className="shrink-0"
                />
              }
            >
              <UsersIcon aria-hidden className="size-3.5" />
              <span className="text-xs">
                <T>Start room</T>
              </span>
            </TooltipTrigger>
            <TooltipPopup side="bottom">
              <T>Create a project room with this thread as the lead</T>
            </TooltipPopup>
          </Tooltip>
        </div>
      );
    }
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy || operateDenied}
              onClick={handleCreateRoom}
              className="shrink-0"
            />
          }
        >
          <UsersIcon aria-hidden className="size-3.5" />
          <span className="text-xs">
            <T>Start room</T>
          </span>
        </TooltipTrigger>
        <TooltipPopup side="bottom">
          <T>Create a project room with this thread as the lead</T>
        </TooltipPopup>
      </Tooltip>
    );
  }

  const canSubmit =
    !busy &&
    handleInput.trim().length > 0 &&
    (seatSourceMode === "existing" ? existingThreadId.length > 0 : selectedModelChoice !== null);

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={busy}
              className="shrink-0"
            />
          }
        >
          <UsersIcon aria-hidden className="size-3.5" />
          <span className="text-xs tabular-nums">
            <T>
              Room · <Var>{seats.length}</Var>
            </T>
          </span>
          {attentionCount > 0 ? (
            <span aria-hidden className="inline-block size-1.5 rounded-full bg-warning" />
          ) : workingCount > 0 ? (
            <span aria-hidden className="inline-block size-1.5 rounded-full bg-primary" />
          ) : null}
        </MenuTrigger>

        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Room seats</T>
            </MenuGroupLabel>
            {seats.map((seat) => {
              const isCurrent = seat.threadId === threadRef.threadId;
              const openProps = trigger((intent) => {
                openSideThread({
                  threadRef: { environmentId: seat.environmentId, threadId: seat.threadId },
                  panelRef: threadRef,
                  intent,
                  navigate: (targetRef) =>
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams(targetRef),
                    }),
                });
              });
              return (
                <MenuItem
                  key={seat.seatId}
                  disabled={isCurrent}
                  onClick={isCurrent ? undefined : openProps.onClick}
                >
                  <span
                    aria-hidden
                    className={cn("size-1.5 shrink-0 rounded-full", seatDotClass(seat.state))}
                  />
                  <span className="min-w-0 flex-1 truncate">@{seat.name || seat.handle}</span>
                  <span className="text-2xs text-muted-foreground">
                    {isCurrent
                      ? gt({ context: "room seat currently open" })`here`
                      : seat.role === "lead"
                        ? gt({ context: "room lead role" })`lead`
                        : seat.workspaceMode === "worktree"
                          ? gt({ context: "room seat workspace mode" })`worktree`
                          : seat.workspaceMode === "local"
                            ? gt({ context: "local root room seat badge" })`local`
                            : gt({ context: "read-only room seat badge" })`RO`}
                  </span>
                </MenuItem>
              );
            })}
          </MenuGroup>

          <MenuSeparator />

          <MenuItem
            disabled={operateDenied}
            onClick={() => {
              setTargetProjectId(detail.room.projectId);
              setAddOpen(true);
            }}
          >
            <PlusIcon aria-hidden className="size-3.5" />
            <span>
              <T>Add seat</T>
            </span>
          </MenuItem>

          {workingCount > 0 ? (
            <MenuItem variant="destructive" disabled={operateDenied} onClick={handleStopRoom}>
              <SquareIcon aria-hidden className="size-3.5" />
              <span>
                <T>
                  Stop room (<Var>{workingCount}</Var>)
                </T>
              </span>
            </MenuItem>
          ) : null}

          <MenuSeparator />

          <MenuItem disabled={operateDenied} onClick={handleArchiveRoom}>
            <ArchiveIcon aria-hidden className="size-3.5" />
            <span>
              {detail.room.archivedAt === null ? <T>Archive room</T> : <T>Restore room</T>}
            </span>
          </MenuItem>
        </MenuPopup>
      </Menu>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Add room seat</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Launch a new seat thread or attach an existing top-level thread in any registered
                repository.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-1 rounded-md border border-border bg-muted/20 p-0.5">
                <Button
                  type="button"
                  size="xs"
                  variant={seatSourceMode === "new" ? "secondary" : "ghost"}
                  onClick={() => setSeatSourceMode("new")}
                  className="flex-1"
                >
                  <T>New thread</T>
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={seatSourceMode === "existing" ? "secondary" : "ghost"}
                  onClick={() => setSeatSourceMode("existing")}
                  className="flex-1"
                >
                  <T>Existing thread</T>
                </Button>
              </div>
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-foreground">
                  <T>Role handle</T>
                </span>
                <Input
                  value={handleInput}
                  onChange={(event) => setHandleInput(event.target.value)}
                  placeholder={gt`e.g. director, reviewer-1`}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-foreground">
                  <T>Responsibility</T>
                </span>
                <Input
                  value={responsibilityInput}
                  onChange={(event) => setResponsibilityInput(event.target.value)}
                  placeholder={gt`One-line focus for this seat`}
                />
              </label>
              {linkedEnvironments.length > 0 ? (
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Environment</T>
                  </span>
                  <select
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    value={targetEnvironmentId || threadRef.environmentId}
                    onChange={(event) => {
                      const next = event.target.value;
                      setTargetEnvironmentId(next === threadRef.environmentId ? "" : next);
                      setTargetProjectId("");
                      setExistingThreadId("");
                      setProviderKey("");
                    }}
                  >
                    <option value={threadRef.environmentId}>{gt`This machine`}</option>
                    {linkedEnvironments.map((env) => (
                      <option key={env.environmentId} value={env.environmentId}>
                        {env.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {seatSourceMode === "existing" ? (
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Thread</T>
                  </span>
                  <select
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    value={existingThreadId}
                    onChange={(event) => setExistingThreadId(event.target.value)}
                  >
                    <option value="">{gt`Select an ordinary top-level thread`}</option>
                    {attachableThreads.map((thread) => (
                      <option key={thread.id} value={thread.id}>
                        {thread.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-foreground">
                      <T>Repository</T>
                    </span>
                    {isRemoteSelected ? (
                      remoteProjects.length > 0 ? (
                        <select
                          className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                          value={effectiveRemoteProjectId}
                          onChange={(event) => setTargetProjectId(event.target.value)}
                        >
                          {remoteProjects.map((project) => (
                            <option key={project.id} value={project.id}>
                              {project.title}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Input
                          value={remoteProjectIdInput}
                          onChange={(event) => setRemoteProjectIdInput(event.target.value)}
                          placeholder={gt`Remote project ID`}
                        />
                      )
                    ) : (
                      <select
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        value={effectiveProjectId}
                        onChange={(event) => setTargetProjectId(event.target.value)}
                      >
                        {projects.map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-foreground">
                      <T>Model</T>
                    </span>
                    {modelChoices.length > 0 ? (
                      <select
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        value={selectedModelChoice?.key ?? ""}
                        onChange={(event) => setProviderKey(event.target.value)}
                      >
                        {modelChoices.map((choice) => (
                          <option key={choice.key} value={choice.key}>
                            {choice.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-2xs text-muted-foreground">
                        <T>No enabled models found on the selected environment.</T>
                      </div>
                    )}
                  </label>
                </>
              )}
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-foreground">
                  <T>Workspace mode</T>
                </span>
                <select
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  value={workspaceMode}
                  onChange={(event) => setWorkspaceMode(event.target.value as RoomWorkspaceMode)}
                >
                  <option value="read_only">{gt`Read-only shared directory`}</option>
                  <option value="local">{gt`Local project root`}</option>
                  <option value="worktree">{gt`Isolated git worktree`}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-foreground">
                  <T>Initial message (optional)</T>
                </span>
                <Textarea
                  value={initialPrompt}
                  onChange={(event) => setInitialPrompt(event.target.value)}
                  rows={2}
                  placeholder={gt`Sent only to this seat without waking the lead`}
                />
              </label>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAddOpen(false)}>
              <T>Cancel</T>
            </Button>
            <Button type="button" size="sm" disabled={!canSubmit} onClick={handleSubmitSeat}>
              <T>Add seat</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
