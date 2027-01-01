import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { normalizeRoomHandle, type RoomId, type RoomWorkspaceMode } from "@t3tools/contracts/room";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  BotIcon,
  CheckIcon,
  ArrowLeftIcon,
  ListTreeIcon,
  MessagesSquareIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SettingsIcon,
  SquareIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { openSideThread } from "~/lib/sideChatPane";
import { showUndoToast } from "~/lib/undoToast";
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
import { threadLinkMatcher } from "@t3tools/client-runtime/thread-link-picker";
import { useThreadSearch } from "../../state/queries";
import { Command, CommandInput, CommandList, CommandItem } from "../ui/command";
import { PickerRowContent } from "../ui/picker-row-content";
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
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { RoomLeadBadge } from "./RoomLeadBadge";
import { isLeadRoomSeat } from "./roomInbox.logic";
import { RoomSelect } from "./RoomSelect";
import { RoomSettingsDialog } from "./RoomSettingsDialog";
import { StartRoomButton } from "./StartRoomButton";
import { isRoomSeatActive, selectRoomLiveActivity } from "./roomInbox.logic";
import { useRoomStop } from "./useRoomStop";

function seatDotClass(seat: {
  readonly state: string;
  readonly waitingOnChildren?: boolean | undefined;
  readonly activeSubagentCount?: number | undefined;
}): string {
  switch (seat.state) {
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
      return seat.waitingOnChildren || (seat.activeSubagentCount ?? 0) > 0
        ? "bg-primary"
        : "bg-muted-foreground/40";
  }
}

export type RoomLeadViewMode = "chat" | "details";

export function RoomHeaderButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
  /** The lead thread's two views. Omitted where the thread has only one, like a pop-out. */
  readonly view?:
    | {
        readonly mode: RoomLeadViewMode;
        readonly onModeChange: (mode: RoomLeadViewMode) => void;
      }
    | undefined;
  readonly onOpenRoomChat?: ((leadThread: ScopedThreadRef) => void) | undefined;
}) {
  const { threadRef, threadTitle, view, onOpenRoomChat } = props;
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

  const addSeat = useAtomCommand(roomsEnvironment.addSeat, { reportFailure: true });
  const archiveRoom = useAtomCommand(roomsEnvironment.archiveRoom, { reportFailure: true });
  const pauseRoom = useAtomCommand(roomsEnvironment.pauseRoom, { reportFailure: true });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: true });

  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [seatSourceMode, setSeatSourceMode] = useState<"new" | "existing">("new");
  const [threadQuery, setThreadQuery] = useState("");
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
  const { stopping, requestStop } = useRoomStop(
    threadRef.environmentId,
    detail,
    busy || operateDenied,
  );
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

  const search = useThreadSearch(
    addOpen && seatSourceMode === "existing" ? [effectiveEnvId] : [],
    threadQuery,
    { titlesOnly: true },
  );
  const projectNames = new Map(
    allProjects
      .filter((project) => project.environmentId === effectiveEnvId)
      .map((project) => [project.id, project.title]),
  );
  const machine =
    linkedEnvironments.length === 0
      ? null
      : isRemoteSelected
        ? (linkedEnvironments.find((env) => env.environmentId === effectiveEnvId)?.label ??
          effectiveEnvId)
        : gt`This machine`;
  const matchesThread = threadLinkMatcher(threadQuery);
  const candidates = attachableThreads
    .map((thread) => ({
      id: thread.id,
      title: thread.title || gt`Untitled thread`,
      project: projectNames.get(thread.projectId) || thread.projectId,
    }))
    .filter((thread) => matchesThread(thread.title + " " + thread.project));
  const selectedThread = candidates.find((thread) => thread.id === existingThreadId);

  const liveActivity = selectRoomLiveActivity(seats);
  const activeSeatCount = liveActivity.active.length;
  const waitingOwnerCount = liveActivity.waitingForOwner.length;
  const waitingOnChildrenCount = liveActivity.waitingOnChildren.length;
  const activeSubagentCount = liveActivity.activeSubagentCount;
  const hasActiveWork = activeSeatCount > 0 || activeSubagentCount > 0;
  const attentionCount = waitingOwnerCount + seats.filter((seat) => seat.state === "error").length;
  const liveSummaryParts: string[] = [];
  if (waitingOwnerCount > 0) {
    liveSummaryParts.push(gt`${{ count: waitingOwnerCount }} awaiting action`);
  }
  if (waitingOnChildrenCount > 0) {
    liveSummaryParts.push(gt`${{ count: waitingOnChildrenCount }} waiting on subagents`);
  } else if (activeSeatCount > 0) {
    liveSummaryParts.push(gt`${{ count: activeSeatCount }} active`);
  }
  if (activeSubagentCount > 0) {
    liveSummaryParts.push(gt`${{ count: activeSubagentCount }} subagents`);
  }
  const liveSummaryTooltip = liveSummaryParts.join(" · ");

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

  const resetAddForm = () => {
    setSeatSourceMode("new");
    setExistingThreadId("");
    setThreadQuery("");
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
      if (!selectedThread) {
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
          threadId: selectedThread.id,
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

  const setRoomArchived = async (roomId: RoomId, archived: boolean) => {
    setBusy(true);
    const result = await archiveRoom({
      environmentId: threadRef.environmentId,
      input: { roomId, archived },
    });
    setBusy(false);
    return result._tag === "Success";
  };

  const handleArchiveRoom = async () => {
    if (detail === null) return;
    const { id, title, archivedAt } = detail.room;
    const archived = await setRoomArchived(id, archivedAt === null);
    if (!archived || archivedAt !== null) return;
    showUndoToast({
      title: gt`Archived “${{ title }}”`,
      undoLabel: gt`Undo`,
      onUndo: () => void setRoomArchived(id, false),
    });
  };

  const setRoomPaused = async (roomId: RoomId, paused: boolean) => {
    const result = await (paused ? pauseRoom : resumeRoom)({
      environmentId: threadRef.environmentId,
      input: { roomId },
    });
    return result._tag === "Success";
  };

  const handleTogglePause = async () => {
    if (detail === null) return;
    const { id, pausedAt } = detail.room;
    const wasPaused = pausedAt != null;
    if (!(await setRoomPaused(id, !wasPaused))) return;
    if (wasPaused) {
      toastManager.add({ type: "info", title: gt`Room resumed` });
      return;
    }
    showUndoToast({
      title: gt`Room paused`,
      description: gt`No new agent is woken. Work already running continues.`,
      undoLabel: gt`Undo`,
      onUndo: () => void setRoomPaused(id, false),
    });
  };

  if (detail === null) {
    const startRoom = (
      <StartRoomButton
        // The title belongs to one thread; the header stays mounted across threads.
        key={`${threadRef.environmentId}:${threadRef.threadId}`}
        threadRef={threadRef}
        threadTitle={threadTitle}
        disabled={busy || operateDenied}
      />
    );
    if (archivedRoom === null) return startRoom;
    return (
      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={busy || operateDenied}
          onClick={() => void setRoomArchived(archivedRoom.room.id, false)}
          className="shrink-0"
        >
          <ArchiveIcon aria-hidden className="size-3.5" />
          <span className="text-xs">
            <T>Restore room</T>
          </span>
        </Button>
        {startRoom}
      </div>
    );
  }

  const canSubmit =
    !busy &&
    handleInput.trim().length > 0 &&
    (seatSourceMode === "existing" ? selectedThread !== undefined : selectedModelChoice !== null);

  const isLeadThread = detail.room.leadThreadId === threadRef.threadId;
  const isPaused = detail.room.pausedAt != null;
  const leadSeat = seats.find((seat) => seat.seatId === detail.room.leadSeatId) ?? null;

  return (
    <div data-testid="room-header-controls" className="flex shrink-0 items-center gap-1">
      {isLeadThread && view ? (
        <ToggleGroup
          aria-label={gt`Room view`}
          variant="segmented"
          value={[view.mode]}
          onValueChange={(next) => {
            const selected = next[0];
            if (selected === "chat" || selected === "details") view.onModeChange(selected);
          }}
        >
          <Toggle value="chat">
            <MessagesSquareIcon aria-hidden className="size-3.5" />
            <span className="max-sm:sr-only">
              <T>Group chat</T>
            </span>
          </Toggle>
          <Toggle value="details">
            <ListTreeIcon aria-hidden className="size-3.5" />
            <span className="max-sm:sr-only">
              <T>Execution details</T>
            </span>
          </Toggle>
        </ToggleGroup>
      ) : null}
      {!isLeadThread && onOpenRoomChat ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          data-testid="room-back-to-chat"
          onClick={() =>
            onOpenRoomChat({
              environmentId: leadSeat?.environmentId ?? threadRef.environmentId,
              threadId: detail.room.leadThreadId,
            })
          }
        >
          <ArrowLeftIcon aria-hidden className="size-3.5" />
          <span className="text-xs">
            <T>Back to room chat</T>
          </span>
        </Button>
      ) : null}
      {hasActiveWork ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-destructive"
                data-testid="room-stop-all-button"
                aria-label={gt`Stop all work in this room`}
                disabled={operateDenied || stopping}
                onClick={() => void requestStop()}
              />
            }
          >
            <SquareIcon aria-hidden className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{gt`Stop all work in this room`}</TooltipPopup>
        </Tooltip>
      ) : null}
      <Menu>
        <MenuTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={busy || stopping}
              title={liveSummaryTooltip || undefined}
              className="shrink-0"
            />
          }
        >
          {isPaused ? (
            <PauseIcon aria-hidden className="size-3.5 text-warning" />
          ) : (
            <UsersIcon aria-hidden className="size-3.5" />
          )}
          <span className="text-xs tabular-nums">
            {isPaused ? (
              <>
                <span className="max-sm:sr-only">
                  <T>Room paused · </T>
                </span>
                {seats.length}
              </>
            ) : (
              <>
                <span className="max-sm:sr-only">
                  <T>Room · </T>
                </span>
                {seats.length}
              </>
            )}
          </span>
          {activeSubagentCount > 0 ? (
            <span
              data-testid="room-header-subagent-count"
              className="inline-flex items-center gap-0.5 text-3xs text-muted-foreground tabular-nums"
            >
              <BotIcon aria-hidden className="size-3" />
              {activeSubagentCount}
            </span>
          ) : null}
          {attentionCount > 0 ? (
            <span aria-hidden className="inline-block size-1.5 rounded-full bg-warning" />
          ) : hasActiveWork ? (
            <span aria-hidden className="inline-block size-1.5 rounded-full bg-primary" />
          ) : null}
        </MenuTrigger>

        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              <span className="flex items-center justify-between gap-2">
                <span>
                  <T>Room seats</T>
                </span>
                {liveSummaryTooltip ? (
                  <span className="text-3xs font-normal text-muted-foreground tabular-nums">
                    {liveSummaryTooltip}
                  </span>
                ) : null}
              </span>
            </MenuGroupLabel>
            {seats.map((seat) => {
              const isCurrent = seat.threadId === threadRef.threadId;
              const subCount = seat.activeSubagentCount ?? 0;
              const isLead = isLeadRoomSeat(seat, detail.room.leadSeatId);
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
              const extraStateLabel =
                seat.state === "waiting_owner"
                  ? gt({ context: "room seat state: awaiting owner decision" })`waiting`
                  : seat.waitingOnChildren && subCount > 0
                    ? gt`${{ count: subCount }} subagents`
                    : seat.waitingOnChildren
                      ? gt`waiting on subagents`
                      : subCount > 0
                        ? gt`${{ count: subCount }} subagents`
                        : null;
              return (
                <MenuItem
                  key={seat.seatId}
                  disabled={isCurrent}
                  onClick={isCurrent ? undefined : openProps.onClick}
                >
                  <span
                    aria-hidden
                    className={cn("size-1.5 shrink-0 rounded-full", seatDotClass(seat))}
                  />
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate",
                      isLead && "font-medium text-primary dark:text-info-foreground",
                    )}
                  >
                    @{seat.name || seat.handle}
                  </span>
                  {extraStateLabel ? (
                    <span
                      className={cn(
                        "shrink-0 text-3xs tabular-nums",
                        seat.state === "waiting_owner"
                          ? "font-medium text-warning-foreground"
                          : isRoomSeatActive(seat)
                            ? "text-primary"
                            : "text-muted-foreground",
                      )}
                    >
                      {extraStateLabel}
                    </span>
                  ) : null}
                  <span className="flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
                    {isLead ? <RoomLeadBadge className="px-1 py-0" /> : null}
                    {isCurrent
                      ? gt({ context: "room seat currently open" })`here`
                      : isLead
                        ? null
                        : seat.workspaceMode === "worktree"
                          ? gt({ context: "room seat workspace mode" })`worktree`
                          : seat.workspaceMode === "local"
                            ? gt({
                                context: "room seat that edits the project folder",
                              })`project folder`
                            : gt({ context: "room seat that cannot edit files" })`read-only`}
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

          <MenuSeparator />

          <MenuItem disabled={operateDenied} onClick={() => void handleTogglePause()}>
            {isPaused ? (
              <PlayIcon aria-hidden className="size-3.5" />
            ) : (
              <PauseIcon aria-hidden className="size-3.5" />
            )}
            <span>{isPaused ? <T>Resume room</T> : <T>Pause room</T>}</span>
          </MenuItem>
          <MenuItem
            variant={hasActiveWork ? "destructive" : "default"}
            disabled={operateDenied || stopping}
            onClick={() => void requestStop()}
          >
            <SquareIcon aria-hidden className="size-3.5" />
            <span>
              <T>Stop all work…</T>
            </span>
          </MenuItem>

          <MenuSeparator />

          <MenuItem disabled={operateDenied} onClick={() => setSettingsOpen(true)}>
            <SettingsIcon aria-hidden className="size-3.5" />
            <span>
              <T>Room settings</T>
            </span>
          </MenuItem>
          <MenuItem disabled={operateDenied} onClick={() => void handleArchiveRoom()}>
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
              <ToggleGroup
                aria-label={gt`Seat thread`}
                variant="segmented"
                value={[seatSourceMode]}
                onValueChange={(next) => {
                  const selected = next[0];
                  if (selected === "new" || selected === "existing") setSeatSourceMode(selected);
                }}
                className="w-full *:flex-1"
              >
                <Toggle value="new">
                  <T>New thread</T>
                </Toggle>
                <Toggle value="existing">
                  <T>Existing thread</T>
                </Toggle>
              </ToggleGroup>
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
                <div className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Environment</T>
                  </span>
                  <RoomSelect<string>
                    label={gt`Environment`}
                    value={targetEnvironmentId || threadRef.environmentId}
                    options={[
                      { value: threadRef.environmentId, label: gt`This machine` },
                      ...linkedEnvironments.map((env) => ({
                        value: env.environmentId,
                        label: env.label,
                      })),
                    ]}
                    onValueChange={(next) => {
                      setTargetEnvironmentId(next === threadRef.environmentId ? "" : next);
                      setTargetProjectId("");
                      setExistingThreadId("");
                      setThreadQuery("");
                      setProviderKey("");
                    }}
                  />
                </div>
              ) : null}
              {seatSourceMode === "existing" ? (
                <div className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-foreground">
                    <T>Thread</T>
                  </span>
                  <div className="rounded-lg border border-border">
                    <Command
                      mode="none"
                      value={threadQuery}
                      onValueChange={(query) => {
                        setThreadQuery(query);
                        setExistingThreadId("");
                      }}
                      aria-label={gt`Choose a thread`}
                    >
                      <CommandInput
                        aria-label={gt`Select an ordinary top-level thread`}
                        placeholder={gt`Search threads or projects...`}
                      />
                      <CommandList className="max-h-44 overflow-y-auto">
                        {candidates.length === 0 ? (
                          <div
                            role="status"
                            className="px-3 py-4 text-center text-muted-foreground"
                          >
                            {search.isPending
                              ? gt`Searching…`
                              : search.failed
                                ? gt`Search failed`
                                : gt`No threads found`}
                          </div>
                        ) : (
                          candidates.map((thread) => (
                            <CommandItem
                              key={thread.id}
                              value={thread.id}
                              onClick={() => setExistingThreadId(thread.id)}
                            >
                              <PickerRowContent
                                title={
                                  <span className="truncate" dir="auto">
                                    {thread.title}
                                  </span>
                                }
                                description={
                                  <span className="truncate text-xs text-muted-foreground">
                                    {machine
                                      ? [thread.project, machine].join(" · ")
                                      : thread.project}
                                  </span>
                                }
                              />
                              {selectedThread?.id === thread.id ? (
                                <CheckIcon className="size-4 shrink-0" />
                              ) : null}
                            </CommandItem>
                          ))
                        )}
                      </CommandList>
                    </Command>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-foreground">
                      <T>Repository</T>
                    </span>
                    {isRemoteSelected && remoteProjects.length === 0 ? (
                      <Input
                        value={remoteProjectIdInput}
                        aria-label={gt`Repository`}
                        onChange={(event) => setRemoteProjectIdInput(event.target.value)}
                        placeholder={gt`Remote project ID`}
                      />
                    ) : (
                      <RoomSelect<string>
                        label={gt`Repository`}
                        value={isRemoteSelected ? effectiveRemoteProjectId : effectiveProjectId}
                        options={(isRemoteSelected ? remoteProjects : projects).map((project) => ({
                          value: project.id,
                          label: project.title,
                        }))}
                        onValueChange={setTargetProjectId}
                      />
                    )}
                  </div>
                  <div className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-foreground">
                      <T>Model</T>
                    </span>
                    {modelChoices.length > 0 ? (
                      <RoomSelect<string>
                        label={gt`Model`}
                        value={selectedModelChoice?.key ?? ""}
                        options={modelChoices.map((choice) => ({
                          value: choice.key,
                          label: choice.label,
                        }))}
                        onValueChange={setProviderKey}
                      />
                    ) : (
                      <div className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-2xs text-muted-foreground">
                        <T>No enabled models found on the selected environment.</T>
                      </div>
                    )}
                  </div>
                </>
              )}
              <div className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-foreground">
                  <T>Where it works</T>
                </span>
                <RoomSelect<RoomWorkspaceMode>
                  label={gt`Where it works`}
                  value={workspaceMode}
                  options={[
                    { value: "read_only", label: gt`Project folder, read-only` },
                    { value: "local", label: gt`Project folder, can edit` },
                    { value: "worktree", label: gt`Its own git worktree` },
                  ]}
                  onValueChange={setWorkspaceMode}
                />
              </div>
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

      <RoomSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        environmentId={threadRef.environmentId}
        detail={detail}
        disabled={operateDenied}
      />
    </div>
  );
}
