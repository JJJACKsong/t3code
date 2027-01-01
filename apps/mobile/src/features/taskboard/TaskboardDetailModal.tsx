import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardDetail,
  TaskboardEvent,
  TaskboardLinkedTask,
  TaskboardStatus,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import { msg, type Msg, useGT, useMessages } from "gt-react-native";
import { useContext, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { PhoneChip } from "../../components/phone/PhoneChip";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import { taskboardEnvironment } from "../../state/taskboard";
import {
  canTransitionTaskStatus,
  closeTaskInput,
  taskboardRevisionConflict,
  withoutSent,
  type MobileTaskboardPermissions,
} from "./taskboard-mobile";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { useTaskEdits } from "./boardVisit";
import { TaskboardCard } from "./TaskboardCard";
import { TaskboardDetailScroll } from "./TaskboardDetailScroll";
import { TaskboardTimeline } from "./TaskboardTimeline";

const STATUS_OPTIONS: ReadonlyArray<{
  readonly value: TaskboardStatus;
  readonly label: string | Msg;
}> = [
  { value: "todo", label: msg`To do` },
  { value: "doing", label: msg`In progress` },
  { value: "parked", label: msg`Parked` },
  { value: "done", label: msg`Done` },
];

function mobileLinkRelationshipLabel(
  link: Pick<TaskboardLinkedTask, "kind" | "direction">,
  gt: ReturnType<typeof useGT>,
): string {
  if (link.kind === "depends_on") {
    return link.direction === "outgoing" ? gt`Blocked by` : gt`Blocks`;
  }
  return link.kind === "mutual" ? gt`Mutual` : gt`Related`;
}

function mobileLinkStatusLabel(status: TaskboardStatus, gt: ReturnType<typeof useGT>): string {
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

export function TaskboardDetailModal(props: {
  readonly taskId: number | null;
  /** Opens with the step that closes the task. */
  readonly closing?: boolean;
  readonly environmentId: EnvironmentId;
  readonly targetEnvironmentId?: EnvironmentId | undefined;
  readonly permissions: MobileTaskboardPermissions;
  readonly nowMs: number;
  readonly launchingTaskId: number | null;
  readonly onClose: () => void;
  readonly onOpenTask?: ((taskId: number) => void) | undefined;
  readonly onLaunch: (
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent>,
    links?: ReadonlyArray<TaskboardLinkedTask>,
  ) => void;
  readonly onNavigateThread: (threadId: string, envId?: string, linkedLabel?: string) => void;
  readonly onRequestRework?:
    | ((input: {
        readonly environmentId: EnvironmentId;
        readonly taskId: number;
        readonly message: string;
        readonly clientRequestId: string;
      }) => void)
    | undefined;
}) {
  const gt = useGT();
  const detailQuery = useEnvironmentQuery(
    props.taskId !== null
      ? taskboardEnvironment.get({
          environmentId: props.environmentId,
          input: {
            id: props.taskId,
            ...(props.targetEnvironmentId
              ? { targetEnvironmentId: props.targetEnvironmentId }
              : {}),
          },
        })
      : null,
  );

  if (props.taskId === null) return null;

  const detail = detailQuery.data;
  const isLoading = detailQuery.isPending && detail === null;
  const key = `${props.environmentId}:${props.targetEnvironmentId ?? "local"}:${props.taskId}`;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <SafeAreaProvider style={{ flex: 1 }}>
        <View testID="taskboard-detail-modal" className="flex-1 bg-screen">
          <SafeAreaView style={{ flex: 1 }}>
            {!detail ? (
              <SheetHeader
                presentation="inline"
                title={`#${props.taskId}`}
                onClose={props.onClose}
                accessibilityLabel={gt`Close task details`}
              />
            ) : null}
            {detail ? (
              <TaskboardDetailContent
                key={key}
                editsKey={key}
                closing={props.closing === true}
                environmentId={props.environmentId}
                targetEnvironmentId={props.targetEnvironmentId}
                permissions={props.permissions}
                detail={detail}
                nowMs={props.nowMs}
                isLaunching={props.launchingTaskId === detail.task.id}
                onClose={props.onClose}
                onOpenTask={props.onOpenTask}
                onLaunch={props.onLaunch}
                onNavigateThread={props.onNavigateThread}
                onRequestRework={props.onRequestRework}
              />
            ) : isLoading ? (
              <View className="flex-1 items-center justify-center gap-3 px-6">
                <AppActivityIndicator />
                <Text className="text-sm text-foreground-muted">{gt`Loading task…`}</Text>
              </View>
            ) : (
              <View className="flex-1 justify-center px-4">
                <EmptyState
                  variant="card"
                  title={detailQuery.error ? gt`Could not load task` : gt`Task not found`}
                  detail={detailQuery.error ?? gt`This task may have been deleted.`}
                  actionLabel={gt`Retry`}
                  onAction={detailQuery.refresh}
                />
              </View>
            )}
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

function TaskboardDetailContent(props: {
  readonly closing: boolean;
  readonly editsKey: string;
  readonly environmentId: EnvironmentId;
  readonly targetEnvironmentId: EnvironmentId | undefined;
  readonly permissions: MobileTaskboardPermissions;
  readonly detail: TaskboardDetail;
  readonly nowMs: number;
  readonly isLaunching: boolean;
  readonly onClose: () => void;
  readonly onOpenTask?: ((taskId: number) => void) | undefined;
  readonly onLaunch: (
    task: TaskboardTask,
    events: ReadonlyArray<TaskboardEvent>,
    links?: ReadonlyArray<TaskboardLinkedTask>,
  ) => void;
  readonly onNavigateThread: (threadId: string, envId?: string, linkedLabel?: string) => void;
  readonly onRequestRework?:
    | ((input: {
        readonly environmentId: EnvironmentId;
        readonly taskId: number;
        readonly message: string;
        readonly clientRequestId: string;
      }) => void)
    | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const resolve = useMessages();
  const phone = useAndroidPhone();
  const registry = useContext(RegistryContext);
  const { task, events, links } = props.detail;
  const { permissions } = props;
  const taskEnvId = props.targetEnvironmentId ?? props.environmentId;

  const { edits, change } = useTaskEdits(props.editsKey);
  const [backgroundExpanded, setBackgroundExpanded] = useState(false);
  const form = edits.form === undefined ? (props.closing ? "close" : null) : edits.form;
  const parkReasonInput = edits.parkReason ?? task.parkReason;
  const closeSummary = edits.closeSummary ?? task.closeSummary;
  const closePrUrl = edits.closePrUrl ?? task.prUrl;
  const closeCommit = edits.closeCommit ?? task.closeCommit;
  const appendMode = edits.messageKind ?? "note";
  const appendMessage = edits.message ?? "";
  const appendSha = edits.messageSha ?? "";
  const reworkNote = edits.reworkNote ?? "";
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  const effectiveTitle = edits.title ?? task.title;
  const effectiveNextStep = edits.nextStep ?? task.nextStep;
  const effectiveDescription = edits.description ?? task.description;
  const effectiveRepo = edits.repo ?? task.repo;
  const longBackground =
    task.description.length > 160 || task.description.split("\n", 6).length > 5;
  const showBackground = !longBackground || backgroundExpanded;

  const runMutation = async (
    command: (typeof taskboardEnvironment)[keyof typeof taskboardEnvironment] & {
      readonly label: string;
    },
    input: Record<string, unknown>,
  ): Promise<boolean> => {
    setFeedbackError(null);
    setFeedbackNotice(null);
    setBusy(true);
    const payload =
      props.targetEnvironmentId !== undefined
        ? { ...input, targetEnvironmentId: props.targetEnvironmentId }
        : input;
    const result = await runAtomCommand(
      registry,
      command as never,
      { environmentId: props.environmentId, input: payload } as never,
      { label: command.label, reportFailure: false, reportDefect: true },
    );
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        setFeedbackError(
          taskboardRevisionConflict(failure)
            ? gt`This task changed elsewhere. Refresh and review before retrying.`
            : (errorDisplayMessage(failure, m) ?? m(msg`Task update failed`)),
        );
      }
      return false;
    }
    return true;
  };

  const handleSaveFields = async () => {
    if (!permissions.canEditFields) return;
    const trimmedTitle = effectiveTitle.trim();
    if (!trimmedTitle) {
      setFeedbackError(gt`Task title cannot be empty`);
      return;
    }
    const ok = await runMutation(taskboardEnvironment.update, {
      id: task.id,
      title: trimmedTitle,
      repo: effectiveRepo.trim(),
      nextStep: effectiveNextStep.trim(),
      description: effectiveDescription,
      ...(props.detail.revision !== undefined ? { expectedRevision: props.detail.revision } : {}),
      actor: "user",
      envId: taskEnvId,
    });
    if (ok) {
      change((now) => ({
        title: now.title === edits.title ? undefined : now.title,
        repo: now.repo === edits.repo ? undefined : now.repo,
        nextStep: now.nextStep === edits.nextStep ? undefined : now.nextStep,
        description: now.description === edits.description ? undefined : now.description,
      }));
      setFeedbackNotice(gt`Saved changes`);
    }
  };

  const hasUnsavedFieldChanges =
    (edits.title !== undefined && edits.title.trim() !== task.title) ||
    (edits.repo !== undefined && edits.repo.trim() !== task.repo) ||
    (edits.nextStep !== undefined && edits.nextStep.trim() !== task.nextStep) ||
    (edits.description !== undefined && edits.description !== task.description);

  const handleSelectStatus = async (nextStatus: TaskboardStatus) => {
    if (busy) return;
    setFeedbackError(null);
    setFeedbackNotice(null);
    if (nextStatus === task.status && nextStatus !== "done") {
      change({ form: null });
      return;
    }
    const check = canTransitionTaskStatus(task.status, nextStatus, permissions);
    if (!check.allowed) {
      if (check.reason) setFeedbackNotice(resolve(check.reason));
      return;
    }
    if (nextStatus === "done") {
      change({ form: "close" });
      return;
    }
    if (nextStatus === "parked") {
      change({ form: "park" });
      return;
    }
    change({ form: null });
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

  const handleSubmitPark = async () => {
    if (!permissions.canParkAndClose) return;
    const ok = await runMutation(taskboardEnvironment.park, {
      id: task.id,
      reason: parkReasonInput.trim(),
      actor: "user",
      envId: taskEnvId,
    });
    if (ok) change({ form: null });
  };

  const handleSubmitClose = async () => {
    if (!permissions.canParkAndClose || busy) return;
    if (!closeSummary.trim()) {
      setFeedbackError(gt`Close summary cannot be empty`);
      return;
    }
    const clientRequestId = edits.pendingCloseRequestId ?? uuidv4();
    if (!edits.pendingCloseRequestId) change({ pendingCloseRequestId: clientRequestId });
    const ok = await runMutation(taskboardEnvironment.close, {
      ...closeTaskInput(
        task,
        {
          summary: closeSummary,
          prUrl: closePrUrl,
          commitSha: closeCommit,
        },
        {
          clientRequestId,
          expectedRevision: props.detail.revision,
        },
      ),
      actor: "user",
      envId: taskEnvId,
    });
    if (ok) change({ form: null, pendingCloseRequestId: undefined });
  };

  const handleSubmitRework = async () => {
    if (!permissions.canNoteAndCommit || busy) return;
    const text = reworkNote.trim();
    if (!text) {
      setFeedbackError(gt`Describe what needs to change before sending`);
      return;
    }
    const clientRequestId = edits.pendingReworkRequestId ?? uuidv4();
    if (!edits.pendingReworkRequestId) change({ pendingReworkRequestId: clientRequestId });
    const message = gt`[Rework requested] ${{ text }}`;
    const ok = await runMutation(taskboardEnvironment.note, {
      id: task.id,
      message,
      clientRequestId,
      ...(props.detail.revision !== undefined ? { expectedRevision: props.detail.revision } : {}),
      actor: "user",
      envId: taskEnvId,
    });
    if (ok) {
      change({ form: null, reworkNote: undefined, pendingReworkRequestId: undefined });
      setFeedbackNotice(gt`Change request recorded on this task.`);
      props.onRequestRework?.({
        environmentId: taskEnvId,
        taskId: task.id,
        message,
        clientRequestId,
      });
    }
  };

  const handleAppendSubmit = async () => {
    if (!permissions.canNoteAndCommit || busy) return;
    const text = appendMessage.trim();
    if (!text) {
      setFeedbackError(gt`Message cannot be empty`);
      return;
    }
    const isCommit = appendMode === "commit";
    const existingId = isCommit ? edits.pendingCommitRequestId : edits.pendingNoteRequestId;
    const clientRequestId = existingId ?? uuidv4();
    if (!existingId) {
      change(
        isCommit
          ? { pendingCommitRequestId: clientRequestId }
          : { pendingNoteRequestId: clientRequestId },
      );
    }
    const ok = isCommit
      ? await runMutation(taskboardEnvironment.commit, {
          id: task.id,
          message: text,
          clientRequestId,
          ...(props.detail.revision !== undefined
            ? { expectedRevision: props.detail.revision }
            : {}),
          ...(appendSha.trim() ? { commitSha: appendSha.trim() } : {}),
          actor: "user",
          envId: taskEnvId,
        })
      : await runMutation(taskboardEnvironment.note, {
          id: task.id,
          message: text,
          clientRequestId,
          ...(props.detail.revision !== undefined
            ? { expectedRevision: props.detail.revision }
            : {}),
          actor: "user",
          envId: taskEnvId,
        });
    if (ok) {
      change((now) => ({
        message: withoutSent(now.message ?? "", appendMessage),
        messageSha: withoutSent(now.messageSha ?? "", appendSha),
        ...(isCommit ? { pendingCommitRequestId: undefined } : { pendingNoteRequestId: undefined }),
      }));
    }
  };

  const handleDelete = async () => {
    if (!permissions.canDelete) return;
    const ok = await runMutation(taskboardEnvironment.delete, { id: task.id });
    if (ok) props.onClose();
  };

  const overview = (
    <>
      {permissions.isReadOnly ? (
        <Notice
          message={gt`This linked environment is read-only. You can inspect details and timelines.`}
          icon="info.circle"
        />
      ) : permissions.isPeerTarget ? (
        <Notice
          message={gt`Linked environment: you can add notes, commits, park, close, or reopen. Editing fields, deleting, and launching require a direct connection.`}
          icon="info.circle"
        />
      ) : null}

      {/* Title + Status + Primary Launch */}
      <TaskboardCard className="gap-3">
        {permissions.canEditFields ? (
          <TextInput
            testID="taskboard-detail-title-input"
            multiline
            scrollEnabled={false}
            textAlignVertical="top"
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            value={effectiveTitle}
            onChangeText={(title) => change({ title })}
            placeholder={gt`Task title`}
            accessibilityLabel={gt`Task title`}
            className="min-h-11 rounded-xl px-3 py-2 text-base font-t3-semibold"
          />
        ) : (
          <Text className="text-base font-t3-semibold text-foreground">{task.title}</Text>
        )}

        <View className="flex-row flex-wrap gap-1.5">
          {STATUS_OPTIONS.map((option) => {
            const active = task.status === option.value;
            const check = canTransitionTaskStatus(task.status, option.value, permissions);
            if (phone) {
              return (
                <PhoneChip
                  key={option.value}
                  label={resolve(option.label)}
                  selected={active}
                  disabled={busy}
                  dimmed={!check.allowed}
                  onPress={() => void handleSelectStatus(option.value)}
                />
              );
            }
            return (
              <Pressable
                key={option.value}
                testID={`detail-status-${option.value}`}
                accessibilityRole="button"
                disabled={busy}
                accessibilityState={{
                  selected: active,
                  disabled: busy || (!check.allowed && !active),
                }}
                onPress={() => void handleSelectStatus(option.value)}
                className={cn(
                  "min-h-10 justify-center rounded-full border px-3 py-1.5 active:opacity-75",
                  active
                    ? "border-primary bg-primary"
                    : check.allowed
                      ? "border-border-subtle bg-screen"
                      : "border-border-subtle bg-subtle opacity-50",
                )}
              >
                <Text
                  className={cn(
                    "text-xs font-t3-medium",
                    active ? "text-primary-foreground" : "text-foreground-secondary",
                  )}
                >
                  {resolve(option.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {task.status !== "done" ? (
          <View className="gap-1.5 pt-0.5">
            <View testID="taskboard-detail-launch">
              <Button
                tone={task.status === "todo" ? "primary" : "secondary"}
                icon={task.status === "todo" ? "play" : "arrow.up.right"}
                label={
                  task.status === "todo"
                    ? gt({ context: "taskboard action" })`Start`
                    : gt({ context: "taskboard action" })`Continue`
                }
                fullWidth
                loading={props.isLaunching}
                disabled={!permissions.canLaunch || props.isLaunching || busy}
                onPress={() => props.onLaunch(task, events, links)}
              />
            </View>
            {!permissions.canLaunch ? (
              <Text className="text-center text-xs text-foreground-muted">
                {gt`Direct connection required to start or continue a thread.`}
              </Text>
            ) : null}
            {permissions.canNoteAndCommit && task.status !== "todo" ? (
              <View testID="taskboard-detail-request-changes">
                <Button
                  tone="secondary"
                  size="compact"
                  icon="arrow.uturn.backward"
                  label={gt`Request changes`}
                  disabled={busy}
                  onPress={() => change({ form: form === "rework" ? null : "rework" })}
                />
              </View>
            ) : null}
          </View>
        ) : (
          <View className="gap-2 rounded-lg bg-subtle p-3">
            {task.closeSummary.trim() ? (
              <Text className="text-sm text-foreground">{task.closeSummary}</Text>
            ) : null}
            {permissions.canReopen ? (
              <View testID="taskboard-detail-reopen">
                <Button
                  tone="secondary"
                  size="compact"
                  icon="arrow.uturn.backward"
                  label={gt`Reopen task`}
                  disabled={busy}
                  onPress={() => void handleSelectStatus("todo")}
                />
              </View>
            ) : null}
          </View>
        )}
      </TaskboardCard>

      {/* Park inline form */}
      {form === "park" && permissions.canParkAndClose ? (
        <TaskboardCard testID="taskboard-park-form" tone="warning" className="gap-2.5">
          <Text className="text-sm font-t3-semibold text-foreground">{gt`Park task`}</Text>
          <TextInput
            testID="taskboard-park-reason-input"
            value={parkReasonInput}
            onChangeText={(parkReason) => change({ parkReason })}
            placeholder={gt`Why is this paused? (optional)`}
            accessibilityLabel={gt`Park reason`}
            className="min-h-11 rounded-xl px-3 py-2 text-sm"
          />
          <View className="flex-row gap-2">
            <View testID="taskboard-park-confirm">
              <Button
                tone="primary"
                size="compact"
                label={gt`Confirm park`}
                disabled={busy}
                onPress={() => void handleSubmitPark()}
              />
            </View>
            <Button
              tone="text"
              size="compact"
              label={gt`Cancel`}
              onPress={() => change({ form: null })}
            />
          </View>
        </TaskboardCard>
      ) : null}

      {/* Quick rework / change request form */}
      {form === "rework" && permissions.canNoteAndCommit ? (
        <TaskboardCard testID="taskboard-rework-form" tone="warning" className="gap-2.5">
          <Text className="text-sm font-t3-semibold text-foreground">{gt`Request changes`}</Text>
          <TextInput
            testID="taskboard-rework-input"
            multiline
            value={reworkNote}
            onChangeText={(next) => change({ reworkNote: next, pendingReworkRequestId: undefined })}
            placeholder={gt`Describe what should change or be reworked…`}
            accessibilityLabel={gt`Change request details`}
            textAlignVertical="top"
            className="min-h-20 rounded-xl px-3 py-2.5 text-sm"
          />
          <View className="flex-row gap-2">
            <View testID="taskboard-rework-submit">
              <Button
                tone="primary"
                size="compact"
                icon="arrow.uturn.backward"
                label={gt`Send revision note`}
                disabled={busy || !reworkNote.trim()}
                onPress={() => void handleSubmitRework()}
              />
            </View>
            <Button
              tone="text"
              size="compact"
              label={gt`Cancel`}
              onPress={() => change({ form: null })}
            />
          </View>
        </TaskboardCard>
      ) : null}

      {/* Close / Archive inline form */}
      {form === "close" && permissions.canParkAndClose ? (
        <TaskboardCard testID="taskboard-close-form" tone="strong" className="gap-2.5">
          <Text className="text-sm font-t3-semibold text-foreground">
            {gt`Close & archive task`}
          </Text>
          {phone && permissions.isPeerTarget ? (
            <Text className="text-sm text-foreground-muted">
              {gt`A task on a linked machine needs a sentence before it can be marked done.`}
            </Text>
          ) : null}
          <TextInput
            testID="taskboard-close-summary-input"
            multiline
            value={closeSummary}
            onChangeText={(closeSummary) =>
              change({ closeSummary, pendingCloseRequestId: undefined })
            }
            placeholder={gt`Summary of what was completed (required)`}
            accessibilityLabel={gt`Completion summary`}
            textAlignVertical="top"
            className="min-h-20 rounded-xl px-3 py-2.5 text-sm"
          />
          <TextInput
            testID="taskboard-close-pr-input"
            value={closePrUrl}
            onChangeText={(closePrUrl) => change({ closePrUrl, pendingCloseRequestId: undefined })}
            placeholder={gt`PR URL (optional)`}
            accessibilityLabel={gt`PR URL`}
            autoCapitalize="none"
            className="min-h-11 rounded-xl px-3 py-2 text-sm"
          />
          <TextInput
            testID="taskboard-close-sha-input"
            value={closeCommit}
            onChangeText={(closeCommit) =>
              change({ closeCommit, pendingCloseRequestId: undefined })
            }
            placeholder={gt`Commit SHA (optional)`}
            accessibilityLabel={gt`Commit SHA`}
            autoCapitalize="none"
            className="min-h-11 rounded-xl px-3 py-2 font-mono text-sm"
          />
          <View className="flex-row gap-2">
            <View testID="taskboard-close-confirm">
              <Button
                tone="primary"
                size="compact"
                icon="checkmark.circle"
                label={gt`Close task`}
                disabled={busy || !closeSummary.trim()}
                onPress={() => void handleSubmitClose()}
              />
            </View>
            <Button
              tone="text"
              size="compact"
              label={gt`Cancel`}
              onPress={() => change({ form: null })}
            />
          </View>
        </TaskboardCard>
      ) : null}
    </>
  );

  const fields = (
    <>
      <View className="gap-1.5">
        <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Next step`}</Text>
        {permissions.canEditFields ? (
          <TextInput
            testID="taskboard-detail-next-step-input"
            multiline
            scrollEnabled={false}
            textAlignVertical="top"
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            value={effectiveNextStep}
            onChangeText={(nextStep) => change({ nextStep })}
            placeholder={gt`What should happen next?`}
            accessibilityLabel={gt`Next step`}
            className="min-h-11 rounded-xl px-3 py-2 text-sm"
          />
        ) : (
          <Text className="text-sm text-foreground">{task.nextStep.trim() || gt`None`}</Text>
        )}
      </View>

      <View className="gap-1.5">
        <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Repository`}</Text>
        {permissions.canEditFields ? (
          <TextInput
            testID="taskboard-detail-repo-input"
            value={effectiveRepo}
            onChangeText={(repo) => change({ repo })}
            placeholder={gt`Repository tag (optional)`}
            accessibilityLabel={gt`Repository`}
            autoCapitalize="none"
            className="min-h-11 rounded-xl px-3 py-2 text-sm"
          />
        ) : (
          <Text className="text-sm text-foreground">{task.repo.trim() || gt`None`}</Text>
        )}
      </View>

      {links.length > 0 ? (
        <View testID="taskboard-detail-links" className="gap-2">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {gt`Linked tasks (${{ count: links.length }})`}
          </Text>
          <View className="gap-1.5">
            {links.map((link) => (
              <Pressable
                hitSlop={3}
                key={`${link.kind}:${link.direction}:${link.taskId}`}
                testID={`taskboard-detail-link-${link.taskId}`}
                accessibilityRole="button"
                disabled={!props.onOpenTask}
                onPress={() => props.onOpenTask?.(link.taskId)}
                className={cn(
                  "rounded-xl bg-screen px-3 py-2 active:opacity-75",
                  phone
                    ? "min-h-12 gap-1"
                    : "flex-row items-center justify-between gap-2 border border-border-subtle",
                )}
              >
                {phone ? (
                  <>
                    <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <View className="flex-row items-center gap-2">
                        <View className="rounded-md bg-subtle px-1.5 py-0.5">
                          <Text className="text-[11px] font-t3-medium text-foreground-secondary">
                            {mobileLinkRelationshipLabel(link, gt)}
                          </Text>
                        </View>
                        <Text className="font-mono text-xs tabular-nums text-foreground-muted">
                          #{link.taskId}
                        </Text>
                      </View>
                      <Text className="shrink-0 text-[11px] text-foreground-muted">
                        {mobileLinkStatusLabel(link.status, gt)}
                      </Text>
                    </View>
                    <Text className="text-xs font-t3-medium text-foreground" numberOfLines={2}>
                      {link.title}
                    </Text>
                  </>
                ) : (
                  <>
                    <View className="min-w-0 flex-1 flex-row items-center gap-2">
                      <View className="rounded-md bg-subtle px-1.5 py-0.5">
                        <Text className="text-[11px] font-t3-medium text-foreground-secondary">
                          {mobileLinkRelationshipLabel(link, gt)}
                        </Text>
                      </View>
                      <Text className="font-mono text-xs tabular-nums text-foreground-muted">
                        #{link.taskId}
                      </Text>
                      <Text
                        className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
                        numberOfLines={1}
                      >
                        {link.title}
                      </Text>
                    </View>
                    <Text className="shrink-0 text-[11px] text-foreground-muted">
                      {mobileLinkStatusLabel(link.status, gt)}
                    </Text>
                  </>
                )}
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <View className="gap-1.5">
        {longBackground ? (
          <Pressable
            hitSlop={5}
            testID="taskboard-detail-toggle-background"
            accessibilityRole="button"
            accessibilityLabel={showBackground ? gt`Collapse description` : gt`Expand description`}
            accessibilityState={{ expanded: showBackground }}
            onPress={() => setBackgroundExpanded(!backgroundExpanded)}
            className="min-h-11 flex-row items-center justify-between gap-2 active:opacity-70"
          >
            <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Background`}</Text>
            <Text className="text-xs font-t3-medium text-primary-text">
              {showBackground ? gt`Show less` : gt`Show more`}
            </Text>
          </Pressable>
        ) : (
          <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Background`}</Text>
        )}
        {showBackground && permissions.canEditFields ? (
          <TextInput
            testID="taskboard-detail-description-input"
            multiline
            scrollEnabled={false}
            value={effectiveDescription}
            onChangeText={(description) => change({ description })}
            placeholder={gt`Context, links, acceptance criteria…`}
            accessibilityLabel={gt`Background`}
            textAlignVertical="top"
            className="min-h-20 rounded-xl px-3 py-2.5 text-sm"
          />
        ) : (
          <Text
            numberOfLines={showBackground ? undefined : 4}
            className="text-sm leading-relaxed text-foreground"
          >
            {effectiveDescription.trim() || gt`No background description.`}
          </Text>
        )}
      </View>
    </>
  );

  const append = permissions.canNoteAndCommit ? (
    <>
      <SegmentedControl
        variant="card"
        size="compact"
        role="tab"
        options={[
          { value: "note", label: gt`Add note` },
          { value: "commit", label: gt`Record commit` },
        ]}
        selected={appendMode}
        onSelect={(messageKind) => change({ messageKind })}
      />
      <TextInput
        testID="taskboard-append-message-input"
        multiline
        value={appendMessage}
        onChangeText={(message) =>
          change({
            message,
            ...(appendMode === "commit"
              ? { pendingCommitRequestId: undefined }
              : { pendingNoteRequestId: undefined }),
          })
        }
        placeholder={
          appendMode === "commit"
            ? gt`What did this commit accomplish?`
            : gt`Write a progress note…`
        }
        accessibilityLabel={appendMode === "commit" ? gt`Commit message` : gt`Progress note`}
        textAlignVertical="top"
        className="min-h-18 rounded-xl px-3 py-2 text-sm"
      />
      {appendMode === "commit" ? (
        <TextInput
          testID="taskboard-append-sha-input"
          value={appendSha}
          onChangeText={(messageSha) => change({ messageSha })}
          placeholder={gt`Commit SHA (optional)`}
          accessibilityLabel={gt`Commit SHA`}
          autoCapitalize="none"
          className="min-h-11 rounded-xl px-3 py-2 font-mono text-sm"
        />
      ) : null}
      <View testID="taskboard-append-submit">
        <Button
          tone="secondary"
          size="compact"
          icon={appendMode === "commit" ? "git.commit" : "plus.bubble"}
          label={appendMode === "commit" ? gt`Add commit` : gt`Add note`}
          disabled={busy || !appendMessage.trim()}
          onPress={() => void handleAppendSubmit()}
        />
      </View>
    </>
  ) : null;

  const timeline = (
    <>
      <Text className="text-sm font-t3-semibold text-foreground">{gt`Timeline`}</Text>
      <TaskboardTimeline
        remoteWork={props.detail.remoteWork}
        task={task}
        events={events}
        environmentId={taskEnvId}
        nowMs={props.nowMs}
        onNavigateThread={props.onNavigateThread}
      />
    </>
  );

  return (
    <>
      <SheetHeader
        presentation="inline"
        title={`#${task.id}`}
        subtitle={task.repo.trim() ? task.repo : undefined}
        onClose={props.onClose}
        accessibilityLabel={gt`Close task details`}
        trailing={
          permissions.canEditFields && hasUnsavedFieldChanges ? (
            <View testID="taskboard-detail-save-fields">
              <Button
                tone="primary"
                size="compact"
                label={gt`Save`}
                accessibilityLabel={gt`Save changes`}
                disabled={busy}
                onPress={() => void handleSaveFields()}
              />
            </View>
          ) : null
        }
      />
      {feedbackError ? (
        <Notice tone="danger" message={feedbackError} onDismiss={() => setFeedbackError(null)} />
      ) : null}
      {feedbackNotice ? (
        <Notice
          message={feedbackNotice}
          icon="info.circle"
          onDismiss={() => setFeedbackNotice(null)}
        />
      ) : null}
      <TaskboardDetailScroll
        overview={overview}
        fields={fields}
        append={append}
        timeline={timeline}
        hasEvents={events.length > 0}
      >
        <TaskboardCard className="gap-2">
          {!permissions.canDelete ? (
            <>
              <View testID="taskboard-delete-button">
                <Button
                  tone="danger"
                  size="compact"
                  icon="trash"
                  label={gt`Delete task`}
                  disabled
                  onPress={() => {}}
                />
              </View>
              <Text className="text-xs text-foreground-muted">
                {permissions.isReadOnly
                  ? gt`This linked environment is read-only.`
                  : gt`Deleting tasks is only available on directly connected environments.`}
              </Text>
            </>
          ) : confirmDelete ? (
            <View className="gap-2">
              <Text className="text-xs text-danger-foreground">
                {gt`Delete task #${{ id: task.id }}? This removes its timeline permanently.`}
              </Text>
              <View className="flex-row gap-2">
                <View testID="taskboard-delete-confirm">
                  <Button
                    tone="danger"
                    size="compact"
                    icon="trash"
                    label={gt`Confirm delete`}
                    disabled={busy}
                    onPress={() => void handleDelete()}
                  />
                </View>
                <Button
                  tone="text"
                  size="compact"
                  label={gt`Cancel`}
                  onPress={() => setConfirmDelete(false)}
                />
              </View>
            </View>
          ) : (
            <View testID="taskboard-delete-button">
              <Button
                tone="danger"
                size="compact"
                icon="trash"
                label={gt`Delete task`}
                disabled={busy}
                onPress={() => setConfirmDelete(true)}
              />
            </View>
          )}
        </TaskboardCard>
      </TaskboardDetailScroll>
    </>
  );
}
