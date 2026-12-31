import { RoomChildren } from "./RoomLive";
import { AddRoomSeat, SeatIdentity } from "./RoomSeats";
import { roomEntryTarget, roomRequestKey } from "@t3tools/client-runtime/room-inbox";
import { PendingRoomRequestItem, type useRoomApprovals } from "./PendingRoomRequestItem";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ProjectRoomEntry,
  ProjectRoomSeatView,
  ProjectRoomSnapshot,
  ProjectRoomSummary,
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

import { formatWatermarkBadge, sortSeatsForOwner } from "./roomInboxModel";
import { useRoomTaskboards } from "./roomTaskboards";
import { useRoomActions } from "./useRoomActions";

export function formatEntryKindLabel(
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

function SeatRow(props: {
  readonly requests: ProjectRoomSnapshot["pendingRequests"];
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
          <SeatIdentity seat={props.seat} requests={props.requests} />
          <View className="flex-row flex-wrap items-center gap-1.5">
            <View className="rounded-full border border-border-subtle bg-grouped-card px-1.5 py-0.5">
              <AppText className="text-3xs text-foreground-muted">
                {props.seat.workspaceMode === "worktree"
                  ? gt`Worktree`
                  : props.seat.workspaceMode === "local"
                    ? gt`Local`
                    : gt`Read-only`}
              </AppText>
            </View>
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
            {props.seat.responsibility || props.seat.threadTitle}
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
      <RoomChildren seat={props.seat} openThread={props.onOpenThread} />
    </View>
  );
}

/** A handoff being filled in. The room keeps it, so unfolding the phone does not lose the note. */
export interface HandoffDraft {
  readonly seat: ProjectRoomSeatView;
  readonly mode: "handoff" | "clean";
  readonly note: string;
}

export function RoomInboxSheet(props: {
  readonly handoff: HandoffDraft | null;
  readonly onHandoff: (draft: HandoffDraft | null) => void;
  readonly visible: boolean;
  approvals: ReturnType<typeof useRoomApprovals>;
  readonly environmentId: EnvironmentId;
  readonly blocked: boolean;
  readonly detail: ProjectRoomSnapshot | null;
  readonly archivedRoom: ProjectRoomSummary | null;
  readonly onClose: () => void;
  readonly onOpenThread: (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
  readonly onOpenTask?:
    | ((target: { readonly environmentId: EnvironmentId; readonly taskId: number }) => void)
    | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const actions = useRoomActions(props);
  const { busy, isArchived, isPaused, room: activeRoom, summaryCards, unreadCount } = actions;
  const roomBoards = useRoomTaskboards(props.environmentId, props.detail?.seats ?? []);
  const shownInFlight = roomBoards.inFlight.slice(0, 6);
  const { handoff, onHandoff } = props;

  const detail = props.detail;
  const { approvals } = props;
  const sortedSeats = detail !== null ? sortSeatsForOwner(detail.seats) : [];

  const runOpenThread = (target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => {
    props.onClose();
    props.onOpenThread(target);
  };

  const confirmHandoff = async ({ seat, mode, note }: HandoffDraft) => {
    if (await actions.handOff(seat.seatId, mode, note)) onHandoff(null);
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
                {detail ? (
                  <View className="gap-3">
                    <AppText className="font-t3-semibold text-foreground">{gt`Whiteboard`}</AppText>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded }}
                      onPress={() => setExpanded(!expanded)}
                    >
                      <AppText
                        numberOfLines={expanded ? undefined : 1}
                        className="text-foreground-secondary"
                      >
                        {detail.room.whiteboard || gt`Empty`}
                      </AppText>
                    </Pressable>
                    {!isArchived ? (
                      adding && !props.blocked ? (
                        <AddRoomSeat
                          host={props.environmentId}
                          detail={detail}
                          close={() => setAdding(false)}
                        />
                      ) : (
                        <Pressable
                          disabled={busy}
                          accessibilityRole="button"
                          onPress={() => setAdding(true)}
                        >
                          <AppText className="py-2 text-link">{gt`Add seat`}</AppText>
                        </Pressable>
                      )
                    ) : null}
                  </View>
                ) : null}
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
                      disabled={busy}
                      testID="mobile-room-restore-button"
                      onPress={() => void actions.setArchived(false)}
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
                      disabled={busy}
                      testID="mobile-room-resume-button"
                      onPress={() => void actions.setPaused(false)}
                      className="self-start rounded-full bg-primary px-3 py-1.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-primary-foreground">
                        {gt`Resume room`}
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}

                {detail !== null && handoff !== null ? (
                  <View className="gap-2 rounded-xl border border-warning-border bg-warning p-3">
                    <AppText className="text-sm font-t3-semibold text-foreground">
                      {`${gt`Hand off`} @${handoff.seat.name || handoff.seat.handle}`}
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {gt`Start a fresh context on the same seat thread while keeping role, branch, and permissions.`}
                    </AppText>
                    <View className="flex-row items-center gap-2">
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => onHandoff({ ...handoff, mode: "handoff" })}
                        className={cn(
                          "rounded-full border px-3 py-1 active:opacity-80",
                          handoff.mode === "handoff"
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
                        onPress={() => onHandoff({ ...handoff, mode: "clean" })}
                        className={cn(
                          "rounded-full border px-3 py-1 active:opacity-80",
                          handoff.mode === "clean"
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
                      value={handoff.note}
                      onChangeText={(note) => onHandoff({ ...handoff, note })}
                      placeholder={gt`Optional handoff note`}
                      className="rounded-lg border border-border-subtle bg-card px-3 py-2 text-sm text-foreground"
                      multiline
                    />
                    <View className="flex-row items-center gap-2">
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => void confirmHandoff(handoff)}
                        className="rounded-full bg-primary px-3 py-1.5 active:opacity-80"
                      >
                        <AppText className="text-xs font-t3-semibold text-primary-foreground">
                          {gt`Confirm handoff`}
                        </AppText>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => onHandoff(null)}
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
                        key={roomRequestKey(request)}
                        blocked={props.blocked || isArchived}
                        approvals={approvals}
                        seats={detail.seats}
                        host={props.environmentId}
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
                          disabled={busy}
                          testID="mobile-room-pause-toggle"
                          onPress={() => void actions.setPaused(!isPaused)}
                          hitSlop={6}
                        >
                          <AppText className="text-xs font-t3-medium text-link">
                            {isPaused ? gt`Resume room` : gt`Pause room`}
                          </AppText>
                        </Pressable>
                      ) : null}
                    </View>
                    {sortedSeats.map((seat) => (
                      <SeatRow
                        requests={detail.pendingRequests}
                        key={seat.seatId}
                        seat={seat}
                        isBusy={busy}
                        onOpenThread={runOpenThread}
                        onRequestHandoff={(seat) => onHandoff({ seat, mode: "handoff", note: "" })}
                      />
                    ))}
                  </View>
                ) : null}

                {detail !== null &&
                (shownInFlight.length > 0 || roomBoards.unsupportedEnvs.length > 0) ? (
                  <View testID="mobile-room-inflight-tasks" className="gap-2">
                    <AppText className="text-xs font-t3-semibold text-foreground-muted">
                      {`${gt`In-flight tasks`} (${roomBoards.inFlight.length})`}
                    </AppText>
                    {roomBoards.unsupportedEnvs.length > 0 ? (
                      <View className="rounded-xl border border-warning-border bg-warning/50 p-3">
                        <AppText className="text-xs text-warning-foreground">
                          {gt`Taskboard is unavailable on one or more linked environments. Group chat continues normally.`}
                        </AppText>
                      </View>
                    ) : null}
                    {shownInFlight.map((entry) => {
                      const showEnv =
                        entry.environmentId !== props.environmentId ||
                        roomBoards.hasCrossEnvSameId(entry.task.id);
                      const envText = showEnv
                        ? (entry.environmentLabel ?? entry.environmentId)
                        : null;
                      return (
                        <Pressable
                          key={entry.key}
                          accessibilityRole="button"
                          disabled={!props.onOpenTask}
                          onPress={() =>
                            props.onOpenTask?.({
                              environmentId: entry.environmentId,
                              taskId: entry.task.id,
                            })
                          }
                          className="gap-1 rounded-xl border border-border-subtle bg-card p-3 active:opacity-80"
                        >
                          <View className="flex-row items-center gap-1.5">
                            <AppText className="font-mono text-xs font-t3-semibold text-link tabular-nums">
                              #{entry.task.id}
                            </AppText>
                            {envText ? (
                              <AppText className="text-3xs text-foreground-muted">
                                {envText}
                              </AppText>
                            ) : null}
                            {entry.task.repo.trim() ? (
                              <AppText className="text-3xs text-foreground-muted">
                                {entry.task.repo}
                              </AppText>
                            ) : null}
                          </View>
                          <AppText
                            numberOfLines={1}
                            className="text-xs font-t3-medium text-foreground"
                          >
                            {entry.task.title}
                          </AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                {detail !== null && !isArchived ? (
                  <View className="flex-row items-center gap-2 pt-2">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() =>
                        void Dialog.confirm({
                          title: gt`Stop all work in this room?`,
                          confirmText: gt`Stop all work`,
                          destructive: true,
                          onConfirm: () => void actions.stopAll(),
                        })
                      }
                      className="flex-1 items-center rounded-xl border border-danger-border bg-danger px-3 py-2.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-danger-foreground">
                        {gt`Stop all work`}
                      </AppText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void actions.setArchived(true)}
                      className="flex-1 items-center rounded-xl border border-border-subtle bg-card px-3 py-2.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-foreground">
                        {gt`Archive room`}
                      </AppText>
                    </Pressable>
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
                          disabled={busy}
                          testID="mobile-room-mark-read-button"
                          onPress={() => void actions.markRead()}
                          hitSlop={6}
                        >
                          <AppText className="text-xs font-t3-medium text-link">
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
                        const targetSeat = roomEntryTarget(entry, sortedSeats);
                        const isWatermark = entry.kind === "watermark";
                        return (
                          <Pressable
                            key={entry.id}
                            accessibilityRole="button"
                            disabled={!targetSeat}
                            onPress={() => {
                              if (!targetSeat) return;
                              runOpenThread({
                                environmentId: targetSeat.environmentId,
                                threadId: targetSeat.threadId,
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
              </ScrollView>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}
