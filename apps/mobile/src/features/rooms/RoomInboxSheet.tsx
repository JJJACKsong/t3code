import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ProjectRoomEntry,
  ProjectRoomPendingRequestRef,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ProjectRoomSummary,
  RoomSeatId,
} from "@t3tools/contracts/room";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, Pressable, ScrollView, TextInput, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { roomsEnvironment } from "../../state/rooms";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";
import {
  countOwnerUnreadSummaries,
  formatWatermarkBadge,
  selectTurnSummaryCards,
  sortRoomSeatsByPriority,
} from "./roomInboxModel";

function formatEntryKindLabel(
  kind: ProjectRoomEntry["kind"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (kind) {
    case "turn_summary":
      return gt`Turn done`;
    case "agent_post":
      return gt`Room sync`;
    case "lead_feed":
      return gt`Lead brief`;
    case "owner_message":
      return gt`You`;
    case "handoff_proposal":
      return gt`Handoff note`;
    case "whiteboard_update":
      return gt`Whiteboard`;
    case "watermark":
      return gt`Context level`;
    case "system":
      return gt`System`;
  }
}

function PendingRoomRequestItem(props: {
  readonly request: ProjectRoomPendingRequestRef;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(props.request.environmentId, props.request.threadId);
  const pendingRequests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const canRespond = useEnvironmentScope(
    props.request.environmentId,
    AuthOrchestrationOperateScope,
  );
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [respondingId, setRespondingId] = useState<RuntimeRequestId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const matchingApproval =
    props.request.kind === "approval"
      ? (pendingRequests?.approvals.find(
          (approval) => approval.requestId === props.request.requestId,
        ) ?? null)
      : null;

  return (
    <View className="gap-2 rounded-xl border border-warning-border bg-warning/60 p-3">
      <View className="flex-row items-center justify-between gap-2">
        <AppText numberOfLines={1} className="flex-1 text-xs font-t3-semibold text-foreground">
          {`@${props.request.name || props.request.handle} · ${
            props.request.kind === "approval" ? gt`Approval` : gt`Question`
          }`}
        </AppText>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            props.onOpenThread({
              environmentId: props.request.environmentId,
              threadId: props.request.threadId,
            })
          }
          hitSlop={6}
          className="rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-75"
        >
          <AppText className="text-3xs font-t3-medium text-foreground">{gt`Open thread`}</AppText>
        </Pressable>
      </View>
      {matchingApproval !== null ? (
        <PendingApprovalCard
          environmentId={props.request.environmentId}
          canOperateThread={canRespond}
          approval={matchingApproval}
          respondingApprovalId={respondingId}
          onRespond={async (requestId, decision) => {
            if (!canRespond || respondingId !== null) return;
            setRespondingId(requestId);
            setError(null);
            const result = await respond({
              environmentId: props.request.environmentId,
              input: {
                threadId: props.request.threadId,
                requestId,
                decision,
              },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const failure = squashAtomCommandFailure(result);
              setError(failure instanceof Error ? failure.message : gt`Approval failed.`);
            }
            setRespondingId(null);
            return result;
          }}
        />
      ) : (
        <AppText numberOfLines={2} className="text-xs text-foreground-muted">
          {props.request.title}
        </AppText>
      )}
      {error !== null ? (
        <AppText accessibilityRole="alert" className="text-xs text-danger-foreground">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

function SeatRow(props: {
  readonly seat: ProjectRoomSeatView;
  readonly isBusy: boolean;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
  readonly onRequestHandoff: (seat: ProjectRoomSeatView) => void;
}) {
  const gt = useGT();
  const watermarkBadge = formatWatermarkBadge(props.seat.contextWatermark);
  const watermarkLevel = props.seat.contextWatermark?.level ?? "ok";
  const isOffline = props.seat.environmentStatus === "offline";
  const isConnecting = props.seat.environmentStatus === "connecting";

  return (
    <View className="gap-2 rounded-xl border border-border-subtle bg-card p-3">
      <View className="flex-row items-start justify-between gap-2">
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            props.onOpenThread({
              environmentId: props.seat.environmentId,
              threadId: props.seat.threadId,
            })
          }
          className="flex-1 gap-1 active:opacity-75"
        >
          <View className="flex-row flex-wrap items-center gap-1.5">
            <AppText numberOfLines={1} className="text-sm font-t3-semibold text-foreground">
              {`@${props.seat.name || props.seat.handle}`}
            </AppText>
            {props.seat.role === "lead" ? (
              <View className="rounded-full bg-primary/15 px-1.5 py-0.5">
                <AppText className="text-3xs font-t3-medium text-primary">{gt`Lead`}</AppText>
              </View>
            ) : null}
            <View className="rounded-full border border-border-subtle bg-grouped-card px-1.5 py-0.5">
              <AppText className="text-3xs text-foreground-muted">
                {props.seat.workspaceMode === "worktree"
                  ? gt`Worktree`
                  : props.seat.workspaceMode === "local"
                    ? gt`Local`
                    : gt`Read-only`}
              </AppText>
            </View>
            {props.seat.isRemote && props.seat.environmentLabel ? (
              <View className="rounded-full border border-border-subtle bg-grouped-card px-1.5 py-0.5">
                <AppText className="text-3xs text-foreground-muted">
                  {props.seat.environmentLabel}
                </AppText>
              </View>
            ) : null}
            {isOffline ? (
              <View className="rounded-full border border-danger-border bg-danger px-1.5 py-0.5">
                <AppText className="text-3xs font-t3-medium text-danger-foreground">
                  {gt`Offline`}
                </AppText>
              </View>
            ) : isConnecting ? (
              <View className="rounded-full border border-warning-border bg-warning px-1.5 py-0.5">
                <AppText className="text-3xs font-t3-medium text-warning-foreground">
                  {gt`Connecting`}
                </AppText>
              </View>
            ) : null}
            {watermarkBadge !== null ? (
              <View
                className={cn(
                  "rounded-full border px-1.5 py-0.5",
                  watermarkLevel === "urgent"
                    ? "border-danger-border bg-danger"
                    : watermarkLevel === "warn"
                      ? "border-warning-border bg-warning"
                      : "border-border-subtle bg-grouped-card",
                )}
              >
                <AppText
                  className={cn(
                    "text-3xs font-t3-medium tabular-nums",
                    watermarkLevel === "urgent"
                      ? "text-danger-foreground"
                      : watermarkLevel === "warn"
                        ? "text-warning-foreground"
                        : "text-foreground-muted",
                  )}
                >
                  {watermarkBadge}
                </AppText>
              </View>
            ) : null}
          </View>
          <AppText numberOfLines={1} className="text-xs text-foreground-muted">
            {props.seat.responsibility || props.seat.projectTitle || props.seat.threadTitle}
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={props.isBusy || isOffline}
          testID={`mobile-room-handoff-${props.seat.seatId}`}
          onPress={() => props.onRequestHandoff(props.seat)}
          hitSlop={6}
          className={cn(
            "shrink-0 rounded-full border px-2.5 py-1 active:opacity-75",
            props.isBusy || isOffline
              ? "border-border-subtle bg-grouped-card opacity-50"
              : watermarkLevel === "warn" || watermarkLevel === "urgent"
                ? "border-warning-border bg-warning"
                : "border-border-subtle bg-card",
          )}
        >
          <AppText className="text-3xs font-t3-medium text-foreground">{gt`Hand off`}</AppText>
        </Pressable>
      </View>
    </View>
  );
}

export function RoomInboxSheet(props: {
  readonly visible: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly detail: ProjectRoomSnapshot | null;
  readonly archivedRoom: ProjectRoomSummary | null;
  readonly onClose: () => void;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
}) {
  const gt = useGT();
  const markOwnerRead = useAtomCommand(roomsEnvironment.markOwnerRead, { reportFailure: false });
  const stopRoom = useAtomCommand(roomsEnvironment.stopRoom, { reportFailure: false });
  const archiveRoom = useAtomCommand(roomsEnvironment.archiveRoom, { reportFailure: false });
  const pauseRoom = useAtomCommand(roomsEnvironment.pauseRoom, { reportFailure: false });
  const resumeRoom = useAtomCommand(roomsEnvironment.resumeRoom, { reportFailure: false });
  const handoffSeat = useAtomCommand(roomsEnvironment.handoffSeat, { reportFailure: false });

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [handoffTarget, setHandoffTarget] = useState<ProjectRoomSeatView | null>(null);
  const [handoffNote, setHandoffNote] = useState("");
  const [handoffMode, setHandoffMode] = useState<"handoff" | "clean">("handoff");

  const detail = props.detail;
  const archivedRoom = props.archivedRoom;
  const activeRoom = detail?.room ?? archivedRoom?.room ?? null;
  const isArchived = detail !== null ? detail.room.archivedAt !== null : archivedRoom !== null;
  const isPaused = detail !== null && detail.room.pausedAt != null;

  const sortedSeats = detail !== null ? sortRoomSeatsByPriority(detail.seats) : [];
  const leadHandles =
    detail !== null
      ? sortedSeats
          .filter((seat) => seat.role === "lead" || seat.seatId === detail.room.leadSeatId)
          .map((seat) => seat.handle)
      : [];
  const summaryFilter =
    detail !== null
      ? {
          excludeLeadSeatId: detail.room.leadSeatId,
          excludeLeadHandles: leadHandles.length > 0 ? leadHandles : ["lead"],
        }
      : undefined;
  const summaryCards =
    detail !== null ? selectTurnSummaryCards(detail.entries, 50, summaryFilter) : [];
  const unreadCount =
    detail !== null
      ? countOwnerUnreadSummaries(summaryCards, detail.room.ownerLastReadSeq, summaryFilter)
      : 0;
  const seatByThreadId = new Map(sortedSeats.map((seat) => [seat.threadId, seat]));

  const runOpenThread = (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => {
    props.onClose();
    props.onOpenThread(target);
  };

  const handleMarkRead = async () => {
    if (detail === null || busyAction !== null) return;
    const latestSeq = summaryCards.reduce((max, entry) => Math.max(max, entry.seq), 0);
    if (latestSeq <= detail.room.ownerLastReadSeq) return;
    setBusyAction("mark-read");
    const result = await markOwnerRead({
      environmentId: props.environmentId,
      input: { roomId: detail.room.id, seq: latestSeq },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Action failed`,
        failure instanceof Error ? failure.message : gt`Failed to mark read.`,
      );
    }
    setBusyAction(null);
  };

  const handleTogglePause = async (paused: boolean) => {
    if (detail === null || busyAction !== null) return;
    setBusyAction(paused ? "pause" : "resume");
    const result = paused
      ? await pauseRoom({ environmentId: props.environmentId, input: { roomId: detail.room.id } })
      : await resumeRoom({ environmentId: props.environmentId, input: { roomId: detail.room.id } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        paused ? gt`Pause failed` : gt`Resume failed`,
        failure instanceof Error ? failure.message : gt`Please try again.`,
      );
    }
    setBusyAction(null);
  };

  const handleToggleArchive = async (archived: boolean) => {
    if (activeRoom === null || busyAction !== null) return;
    setBusyAction(archived ? "archive" : "restore");
    const result = await archiveRoom({
      environmentId: props.environmentId,
      input: { roomId: activeRoom.id, archived },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        archived ? gt`Archive failed` : gt`Restore failed`,
        failure instanceof Error ? failure.message : gt`Please try again.`,
      );
    }
    setBusyAction(null);
  };

  const handleStopRoom = async () => {
    if (detail === null || busyAction !== null) return;
    setBusyAction("stop");
    const result = await stopRoom({
      environmentId: props.environmentId,
      input: { roomId: detail.room.id },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Stop failed`,
        failure instanceof Error ? failure.message : gt`Please try again.`,
      );
    } else if (result._tag === "Success" && result.value.allStopped === false) {
      const failed = (result.value.results ?? [])
        .filter((r) => r.outcome === "failed" || r.outcome === "unknown")
        .map((r) => `@${r.handle}`)
        .join(", ");
      Dialog.alert(
        gt`Some room seats failed to stop`,
        failed.length > 0 ? failed : gt`Please check the remote seat status.`,
      );
    }
    setBusyAction(null);
  };

  const handleConfirmHandoff = async (seatId: RoomSeatId) => {
    if (detail === null || busyAction !== null) return;
    setBusyAction(`handoff:${seatId}`);
    const note = handoffNote.trim();
    const result = await handoffSeat({
      environmentId: props.environmentId,
      input: {
        roomId: detail.room.id,
        seatId,
        contextMode: handoffMode,
        ...(note.length > 0 ? { note } : {}),
      },
    });
    setBusyAction(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Handoff failed`,
        failure instanceof Error
          ? failure.message
          : gt`Could not start a fresh context. The current generation was kept.`,
      );
      return;
    }
    if (result._tag === "Success") {
      const status = result.value.status;
      if (status === "queued" || status === "started") {
        Dialog.alert(
          status === "queued" ? gt`Handoff queued` : gt`Handoff started`,
          gt`The new context generation will be committed once the run completes.`,
        );
      }
    }
    setHandoffTarget(null);
    setHandoffNote("");
    setHandoffMode("handoff");
  };

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider style={{ flex: 1 }}>
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }}>
              <SheetHeader
                presentation="inline"
                title={activeRoom?.title ?? gt`Room inbox`}
                onClose={props.onClose}
                accessibilityLabel={gt`Close room inbox`}
              />

              <ScrollView
                className="flex-1"
                contentContainerStyle={{ gap: 16, paddingHorizontal: 16, paddingBottom: 28 }}
                keyboardShouldPersistTaps="handled"
              >
                {isArchived && activeRoom !== null ? (
                  <View className="gap-2 rounded-xl border border-border-subtle bg-grouped-card p-3">
                    <AppText className="text-sm font-t3-semibold text-foreground">
                      {gt`This project room is archived`}
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {gt`Archiving keeps all worktrees and threads intact. Restore to continue.`}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyAction !== null}
                      testID="mobile-room-restore-button"
                      onPress={() => void handleToggleArchive(false)}
                      className="self-start rounded-full bg-primary px-3 py-1.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-primary-foreground">
                        {gt`Restore room`}
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}

                {!isArchived && isPaused && detail !== null ? (
                  <View
                    testID="mobile-room-paused-banner"
                    className="gap-2 rounded-xl border border-warning-border bg-warning p-3"
                  >
                    <AppText className="text-sm font-t3-semibold text-foreground">
                      {gt`Room paused`}
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {detail.room.pauseReason ??
                        gt`New agent wakes and workflow starts are blocked until resumed.`}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyAction !== null}
                      testID="mobile-room-resume-button"
                      onPress={() => void handleTogglePause(false)}
                      className="self-start rounded-full bg-primary px-3 py-1.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-primary-foreground">
                        {gt`Resume room`}
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}

                {detail !== null && handoffTarget !== null ? (
                  <View className="gap-2 rounded-xl border border-warning-border bg-warning p-3">
                    <AppText className="text-sm font-t3-semibold text-foreground">
                      {`${gt`Hand off`} @${handoffTarget.name || handoffTarget.handle}`}
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {gt`Start a fresh context on the same seat thread while keeping role, branch, and permissions.`}
                    </AppText>
                    <View className="flex-row items-center gap-2">
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setHandoffMode("handoff")}
                        className={cn(
                          "rounded-full border px-3 py-1 active:opacity-80",
                          handoffMode === "handoff"
                            ? "border-primary bg-primary/10"
                            : "border-border-subtle bg-card",
                        )}
                      >
                        <AppText className="text-3xs font-t3-medium text-foreground">
                          {gt`Handoff card`}
                        </AppText>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setHandoffMode("clean")}
                        className={cn(
                          "rounded-full border px-3 py-1 active:opacity-80",
                          handoffMode === "clean"
                            ? "border-primary bg-primary/10"
                            : "border-border-subtle bg-card",
                        )}
                      >
                        <AppText className="text-3xs font-t3-medium text-foreground">
                          {gt`Clean start`}
                        </AppText>
                      </Pressable>
                    </View>
                    <TextInput
                      value={handoffNote}
                      onChangeText={setHandoffNote}
                      placeholder={gt`Optional handoff note`}
                      className="rounded-lg border border-border-subtle bg-card px-3 py-2 text-sm text-foreground"
                      multiline
                    />
                    <View className="flex-row items-center gap-2">
                      <Pressable
                        accessibilityRole="button"
                        disabled={busyAction !== null}
                        onPress={() => void handleConfirmHandoff(handoffTarget.seatId)}
                        className="rounded-full bg-primary px-3 py-1.5 active:opacity-80"
                      >
                        <AppText className="text-xs font-t3-semibold text-primary-foreground">
                          {gt`Confirm handoff`}
                        </AppText>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          setHandoffTarget(null);
                          setHandoffNote("");
                        }}
                        className="rounded-full border border-border-subtle bg-card px-3 py-1.5 active:opacity-80"
                      >
                        <AppText className="text-xs font-t3-medium text-foreground">
                          {gt`Cancel`}
                        </AppText>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {detail !== null && detail.pendingRequests.length > 0 ? (
                  <View className="gap-2">
                    <AppText className="text-xs font-t3-semibold text-warning-foreground">
                      {`${gt`Waiting for me`} (${detail.pendingRequests.length})`}
                    </AppText>
                    {detail.pendingRequests.map((request) => (
                      <PendingRoomRequestItem
                        key={`${request.environmentId}:${request.threadId}:${request.requestId}`}
                        request={request}
                        onOpenThread={runOpenThread}
                      />
                    ))}
                  </View>
                ) : null}

                {detail !== null ? (
                  <View className="gap-2">
                    <View className="flex-row items-center justify-between gap-2">
                      <AppText className="text-xs font-t3-semibold text-foreground-muted">
                        {`${gt`Seats`} (${sortedSeats.length})`}
                      </AppText>
                      {!isArchived ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busyAction !== null}
                          testID="mobile-room-pause-toggle"
                          onPress={() => void handleTogglePause(!isPaused)}
                          hitSlop={6}
                        >
                          <AppText className="text-xs font-t3-medium text-primary">
                            {isPaused ? gt`Resume room` : gt`Pause room`}
                          </AppText>
                        </Pressable>
                      ) : null}
                    </View>
                    {sortedSeats.map((seat) => (
                      <SeatRow
                        key={seat.seatId}
                        seat={seat}
                        isBusy={busyAction !== null}
                        onOpenThread={runOpenThread}
                        onRequestHandoff={(target) => {
                          setHandoffTarget(target);
                          setHandoffNote("");
                          setHandoffMode("handoff");
                        }}
                      />
                    ))}
                  </View>
                ) : null}

                {detail !== null ? (
                  <View className="gap-2">
                    <View className="flex-row items-center justify-between gap-2">
                      <AppText className="text-xs font-t3-semibold text-foreground-muted">
                        {`${gt`Updates & alerts`} (${summaryCards.length})`}
                      </AppText>
                      {unreadCount > 0 ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busyAction !== null}
                          testID="mobile-room-mark-read-button"
                          onPress={() => void handleMarkRead()}
                          hitSlop={6}
                        >
                          <AppText className="text-xs font-t3-medium text-primary">
                            {`${gt`Mark all read`} (${unreadCount})`}
                          </AppText>
                        </Pressable>
                      ) : null}
                    </View>
                    {summaryCards.length === 0 ? (
                      <View className="rounded-xl border border-border-subtle bg-card p-3">
                        <AppText className="text-xs text-foreground-muted">
                          {gt`No updates yet.`}
                        </AppText>
                      </View>
                    ) : (
                      summaryCards.map((entry) => {
                        const isUnread = entry.seq > detail.room.ownerLastReadSeq;
                        const targetSeat =
                          entry.sourceThreadId !== null
                            ? (seatByThreadId.get(entry.sourceThreadId) ?? null)
                            : null;
                        const isWatermark = entry.kind === "watermark";
                        return (
                          <Pressable
                            key={entry.id}
                            accessibilityRole="button"
                            disabled={entry.sourceThreadId === null}
                            onPress={() => {
                              if (entry.sourceThreadId === null) return;
                              runOpenThread({
                                environmentId: targetSeat?.environmentId ?? props.environmentId,
                                threadId: entry.sourceThreadId,
                              });
                            }}
                            className={cn(
                              "gap-1.5 rounded-xl border p-3 active:opacity-80",
                              isWatermark
                                ? "border-warning-border bg-warning/50"
                                : "border-border-subtle bg-card",
                            )}
                          >
                            <View className="flex-row items-center justify-between gap-2">
                              <View className="flex-row items-center gap-1.5">
                                {isUnread ? (
                                  <View className="size-1.5 rounded-full bg-primary" />
                                ) : null}
                                <AppText className="text-xs font-t3-semibold text-foreground">
                                  {`@${entry.fromHandle}`}
                                </AppText>
                                <AppText className="text-3xs text-foreground-muted">
                                  {formatEntryKindLabel(entry.kind, gt)}
                                </AppText>
                              </View>
                            </View>
                            <AppText className="text-xs leading-5 text-foreground">
                              {entry.text}
                            </AppText>
                          </Pressable>
                        );
                      })
                    )}
                  </View>
                ) : null}

                {detail !== null && !isArchived ? (
                  <View className="flex-row items-center gap-2 pt-2">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyAction !== null}
                      onPress={() => void handleStopRoom()}
                      className="flex-1 items-center rounded-xl border border-danger-border bg-danger px-3 py-2.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-danger-foreground">
                        {gt`Stop room`}
                      </AppText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyAction !== null}
                      onPress={() => void handleToggleArchive(true)}
                      className="flex-1 items-center rounded-xl border border-border-subtle bg-card px-3 py-2.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-foreground">
                        {gt`Archive room`}
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}
              </ScrollView>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}
