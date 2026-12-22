import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectRoomEntry,
  type ProjectRoomPendingRequestRef,
  type ProjectRoomSeatView,
  type ProjectRoomSnapshot,
  type ProjectRoomSummary,
  type RoomSeatId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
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
      return gt`本轮完成`;
    case "agent_post":
      return gt`群内同步`;
    case "lead_feed":
      return gt`汇报总控`;
    case "handoff_proposal":
      return gt`接棒建议`;
    case "whiteboard_update":
      return gt`白板更新`;
    case "watermark":
      return gt`上下文水位`;
    case "system":
      return gt`系统`;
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
    <View className="gap-2 rounded-xl border border-warning-border bg-warning-surface/60 p-3">
      <View className="flex-row items-center justify-between gap-2">
        <AppText numberOfLines={1} className="flex-1 text-xs font-t3-semibold text-foreground">
          {`@${props.request.name || props.request.handle} · ${
            props.request.kind === "approval" ? gt`待审批` : gt`待回答`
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
          <AppText className="text-3xs font-t3-medium text-foreground">{gt`打开会话`}</AppText>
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
              setError(failure instanceof Error ? failure.message : gt`审批提交失败。`);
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
                <AppText className="text-3xs font-t3-medium text-primary">{gt`总控`}</AppText>
              </View>
            ) : null}
            <View className="rounded-full border border-border-subtle bg-muted px-1.5 py-0.5">
              <AppText className="text-3xs text-foreground-muted">
                {props.seat.workspaceMode === "worktree" ? gt`独立分支` : gt`只读`}
              </AppText>
            </View>
            {props.seat.isRemote && props.seat.environmentLabel ? (
              <View className="rounded-full border border-border-subtle bg-muted px-1.5 py-0.5">
                <AppText className="text-3xs text-foreground-muted">
                  {props.seat.environmentLabel}
                </AppText>
              </View>
            ) : null}
            {isOffline ? (
              <View className="rounded-full border border-danger-border bg-danger-surface px-1.5 py-0.5">
                <AppText className="text-3xs font-t3-medium text-danger-foreground">
                  {gt`离线`}
                </AppText>
              </View>
            ) : isConnecting ? (
              <View className="rounded-full border border-warning-border bg-warning-surface px-1.5 py-0.5">
                <AppText className="text-3xs font-t3-medium text-warning-foreground">
                  {gt`连接中`}
                </AppText>
              </View>
            ) : null}
            {watermarkBadge !== null ? (
              <View
                className={cn(
                  "rounded-full border px-1.5 py-0.5",
                  watermarkLevel === "urgent"
                    ? "border-danger-border bg-danger-surface"
                    : watermarkLevel === "warn"
                      ? "border-warning-border bg-warning-surface"
                      : "border-border-subtle bg-muted",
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
              ? "border-border-subtle bg-muted opacity-50"
              : watermarkLevel === "warn" || watermarkLevel === "urgent"
                ? "border-warning-border bg-warning-surface"
                : "border-border-subtle bg-card",
          )}
        >
          <AppText className="text-3xs font-t3-medium text-foreground">{gt`轻装接棒`}</AppText>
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
  const handoffSeat = useAtomCommand(roomsEnvironment.handoffSeat, { reportFailure: false });

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [handoffTarget, setHandoffTarget] = useState<ProjectRoomSeatView | null>(null);
  const [handoffNote, setHandoffNote] = useState("");

  const detail = props.detail;
  const archivedRoom = props.archivedRoom;
  const activeRoom = detail?.room ?? archivedRoom?.room ?? null;
  const isArchived = detail !== null ? detail.room.archivedAt !== null : archivedRoom !== null;

  const sortedSeats = detail !== null ? sortRoomSeatsByPriority(detail.seats) : [];
  const summaryCards = detail !== null ? selectTurnSummaryCards(detail.entries, 50) : [];
  const unreadCount =
    detail !== null ? countOwnerUnreadSummaries(summaryCards, detail.room.ownerLastReadSeq) : 0;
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
      Dialog.alert(gt`操作失败`, failure instanceof Error ? failure.message : gt`标记已读失败。`);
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
        archived ? gt`归档失败` : gt`恢复失败`,
        failure instanceof Error ? failure.message : gt`请稍后重试。`,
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
      Dialog.alert(gt`停止失败`, failure instanceof Error ? failure.message : gt`请稍后重试。`);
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
        ...(note.length > 0 ? { note } : {}),
      },
    });
    setBusyAction(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`轻装接棒失败`,
        failure instanceof Error ? failure.message : gt`未能发起新上下文，原代际未受影响。`,
      );
      return;
    }
    setHandoffTarget(null);
    setHandoffNote("");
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
                title={activeRoom?.title ?? gt`项目群收件箱`}
                onClose={props.onClose}
                accessibilityLabel={gt`关闭项目群收件箱`}
              />

              <ScrollView
                className="flex-1"
                contentContainerStyle={{ gap: 16, paddingHorizontal: 16, paddingBottom: 28 }}
                keyboardShouldPersistTaps="handled"
              >
                {isArchived && activeRoom !== null ? (
                  <View className="gap-2 rounded-xl border border-border-subtle bg-muted p-3">
                    <AppText className="text-sm font-t3-semibold text-foreground">
                      {gt`此项目群已归档`}
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {gt`归档不会删除独立分支或线程，恢复后可继续协同。`}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyAction !== null}
                      testID="mobile-room-restore-button"
                      onPress={() => void handleToggleArchive(false)}
                      className="self-start rounded-full bg-primary px-3 py-1.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-primary-foreground">
                        {gt`恢复项目群`}
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}

                {detail !== null && handoffTarget !== null ? (
                  <View className="gap-2 rounded-xl border border-warning-border bg-warning-surface p-3">
                    <AppText className="text-sm font-t3-semibold text-foreground">
                      {`${gt`轻装接棒`} @${handoffTarget.name || handoffTarget.handle}`}
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {gt`在原席位线程开启全新上下文，保留角色职责、分支与权限设置。`}
                    </AppText>
                    <TextInput
                      value={handoffNote}
                      onChangeText={setHandoffNote}
                      placeholder={gt`可选交接备注（留空直接接棒）`}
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
                          {gt`确认接棒`}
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
                          {gt`取消`}
                        </AppText>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {detail !== null && detail.pendingRequests.length > 0 ? (
                  <View className="gap-2">
                    <AppText className="text-xs font-t3-semibold text-warning-foreground">
                      {`${gt`等待我拍板`} (${detail.pendingRequests.length})`}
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
                    <AppText className="text-xs font-t3-semibold text-foreground-muted">
                      {`${gt`席位成员`} (${sortedSeats.length})`}
                    </AppText>
                    {sortedSeats.map((seat) => (
                      <SeatRow
                        key={seat.seatId}
                        seat={seat}
                        isBusy={busyAction !== null}
                        onOpenThread={runOpenThread}
                        onRequestHandoff={(target) => {
                          setHandoffTarget(target);
                          setHandoffNote("");
                        }}
                      />
                    ))}
                  </View>
                ) : null}

                {detail !== null ? (
                  <View className="gap-2">
                    <View className="flex-row items-center justify-between gap-2">
                      <AppText className="text-xs font-t3-semibold text-foreground-muted">
                        {`${gt`汇报与提醒`} (${summaryCards.length})`}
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
                            {`${gt`全部标已读`} (${unreadCount})`}
                          </AppText>
                        </Pressable>
                      ) : null}
                    </View>
                    {summaryCards.length === 0 ? (
                      <View className="rounded-xl border border-border-subtle bg-card p-3">
                        <AppText className="text-xs text-foreground-muted">
                          {gt`暂无汇报记录。`}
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
                                ? "border-warning-border bg-warning-surface/50"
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
                      className="flex-1 items-center rounded-xl border border-danger-border bg-danger-surface px-3 py-2.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-danger-foreground">
                        {gt`停止全群`}
                      </AppText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyAction !== null}
                      onPress={() => void handleToggleArchive(true)}
                      className="flex-1 items-center rounded-xl border border-border-subtle bg-card px-3 py-2.5 active:opacity-80"
                    >
                      <AppText className="text-xs font-t3-semibold text-foreground">
                        {gt`归档项目群`}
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
