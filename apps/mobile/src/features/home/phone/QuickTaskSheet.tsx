import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, type TextInputInstance } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { ComposerAttachmentStrip } from "../../../components/ComposerAttachmentStrip";
import { useHardwareBack } from "../../../lib/backHandler";
import { scopedProjectKey } from "../../../lib/scopedEntities";
import { useProjectClone } from "../../../state/projectClones";
import type { QueuedThreadMessage } from "../../../state/thread-outbox";
import { useRemoteEnvironmentRuntime } from "../../../state/use-remote-environment-registry";
import { NewTaskFlowProvider, useNewTaskFlow } from "../../threads/new-task-flow-provider";
import { useNewTaskStart } from "../../threads/useNewTaskStart";
import { useRememberThreadProject } from "../../threads/useRememberThreadProject";
import { PhoneSheet } from "../../../components/phone/PhoneSheet";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PhoneTextArea } from "../../../components/phone/PhoneTextArea";
import { FAST_SPRING, tapHaptic, usePhoneColors } from "../../../components/phone/phoneTheme";
import { pointQuickTask, type QuickTask } from "./quickTask";
import { taskPlaces } from "./taskPlaces";
import { SheetAction, SheetError, SheetTitle } from "../../../components/phone/SheetAction";
import { SheetList, SheetScroll } from "../../../components/phone/SheetList";

export function QuickTaskSheet(props: {
  readonly open: boolean;
  readonly task: QuickTask | null;
  readonly machineName: (environmentId: EnvironmentId) => string;
  readonly machineCount: number;
  readonly onClose: () => void;
  /** The draft got its first project, or a new one for a project that is gone. */
  readonly onTaskChange: (task: QuickTask) => void;
  readonly onSent: (task: QuickTask, message: QueuedThreadMessage) => void;
  readonly onMoreOptions: (draftId: string, project: EnvironmentProject) => void;
}) {
  const gt = useGT();
  const { task } = props;
  return (
    <PhoneSheet
      open={props.open}
      label={gt({ context: "button, hands a new piece of work to an agent" })`New task`}
      closesKeyboard
      onClose={props.onClose}
    >
      {task ? (
        <NewTaskFlowProvider
          key={task.flowKey}
          active={props.open}
          flowKey={task.flowKey}
          routeDraftId={task.draftId ?? undefined}
        >
          <QuickTaskForm {...props} task={task} />
        </NewTaskFlowProvider>
      ) : null}
    </PhoneSheet>
  );
}

function QuickTaskForm(props: Parameters<typeof QuickTaskSheet>[0] & { readonly task: QuickTask }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const flow = useNewTaskFlow();
  const { attachmentBlockReason, start, worktreeBlockReason } = useNewTaskStart();
  const input = useRef<TextInputInstance>(null);
  const [picking, setPicking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Without a draft the flow falls back to some project nobody chose, so nothing is named yet.
  const project = flow.draftKey === null ? null : flow.selectedProject;
  useRememberThreadProject(project);
  const connection = useRemoteEnvironmentRuntime(project?.environmentId ?? null)?.connectionState;
  const clone = useProjectClone(
    project ? { environmentId: project.environmentId, projectId: project.id } : null,
  );
  const cloning = clone !== null && clone !== "pending" && clone.phase !== "done";
  const chip = useSharedValue(1);
  const chipStyle = useAnimatedStyle(() => ({ transform: [{ scale: chip.get() }] }));

  useHardwareBack(props.open && picking && project !== null, () => {
    setPicking(false);
    return true;
  });

  if (picking || project === null) {
    const choices = pickableProjectGroups(flow.projectScopes).flatMap((scope) =>
      taskPlaces(scope.projects).map((place) => ({ title: scope.title, ...place })),
    );
    return (
      <>
        <SheetTitle>{gt`Which project?`}</SheetTitle>
        {choices.length === 0 ? (
          <PhoneText size={14} color={colors.textMuted} style={{ margin: 6 }}>
            {gt`No project yet. Add one under More, in Settings.`}
          </PhoneText>
        ) : (
          <SheetScroll>
            <SheetList
              rows={choices.map((choice) => ({
                key: scopedProjectKey(choice.project.environmentId, choice.project.id),
                title: choice.title,
                detail: [
                  props.machineCount > 1 ? props.machineName(choice.project.environmentId) : null,
                  choice.folder,
                ]
                  .filter(Boolean)
                  .join(" · "),
                selected:
                  project?.environmentId === choice.project.environmentId &&
                  project.id === choice.project.id,
                onPress: () => {
                  if (project === null)
                    props.onTaskChange(pointQuickTask(props.task, choice.project));
                  else flow.setProject(choice.project);
                  setFailure(null);
                  setPicking(false);
                  chip.set(
                    withSequence(withTiming(0.93, { duration: 0 }), withSpring(1, FAST_SPRING)),
                  );
                },
              }))}
            />
          </SheetScroll>
        )}
      </>
    );
  }

  const scope = flow.projectScopes.find(({ projectRefs }) =>
    projectRefs.some(
      (ref) => ref.environmentId === project.environmentId && ref.projectId === project.id,
    ),
  );
  const name = scope?.title ?? project.title;
  const folder = taskPlaces(scope?.projects ?? []).find(
    (place) =>
      place.project.environmentId === project.environmentId && place.project.id === project.id,
  )?.folder;
  const machine = props.machineName(project.environmentId);
  const send = async () => {
    if (flow.prompt.trim().length === 0 && flow.attachments.length === 0) {
      input.current?.focus();
      return;
    }
    const blocked = cloning
      ? gt`Wait for the project clone to finish.`
      : (attachmentBlockReason ?? worktreeBlockReason);
    setFailure(blocked);
    if (blocked !== null) return;
    const message = await start();
    if (message) props.onSent(props.task, message);
    else setFailure(gt`It was not sent. Your text is kept; check its settings under More options.`);
  };
  return (
    <>
      <Animated.View
        style={[
          {
            alignSelf: "flex-start",
            maxWidth: "100%",
            borderRadius: 12,
            backgroundColor: colors.accent,
          },
          chipStyle,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          disabled={flow.submitting}
          onPress={() => {
            tapHaptic();
            setPicking(true);
          }}
          style={{
            minHeight: 48,
            paddingHorizontal: 16,
            paddingVertical: 6,
            justifyContent: "center",
          }}
        >
          <PhoneText size={14} weight="semibold" numberOfLines={2} color={colors.onAccent}>
            {gt`Goes to ${{ project: name }}, tap to change`}
          </PhoneText>
          {props.machineCount > 1 ? (
            // On a line of its own, so no project name is long enough to push it out.
            <PhoneText size={13} color={colors.onAccent}>
              {gt({ context: "the computer a task runs on" })`On ${{ machine }}`}
            </PhoneText>
          ) : null}
          {folder ? (
            <PhoneText size={13} color={colors.onAccent}>
              {gt({ context: "the folder on disk a task runs in" })`In the folder ${{ folder }}`}
            </PhoneText>
          ) : null}
        </Pressable>
      </Animated.View>
      <PhoneTextArea
        ref={input}
        autoFocus
        value={flow.prompt}
        placeholder={gt`What do you want done? Just say it`}
        accessibilityLabel={gt`What to do`}
        onChangeText={(text) => {
          setFailure(null);
          flow.setPrompt(text);
        }}
      />
      {flow.attachments.length > 0 ? (
        <View style={{ marginHorizontal: 6, marginBottom: 10 }}>
          <ComposerAttachmentStrip
            environmentId={project.environmentId}
            attachments={flow.attachments}
            imageBorderRadius={16}
            imageSize={60}
            removeButtonPlacement="gutter"
            onRemove={(id) => {
              if (flow.submitting) return;
              setFailure(null);
              flow.removeAttachment(id);
            }}
          />
        </View>
      ) : null}
      {failure ? (
        <SheetError>{failure}</SheetError>
      ) : connection !== "connected" ? (
        <PhoneText
          size={13}
          color={colors.textMuted}
          style={{ marginHorizontal: 6, marginBottom: 10 }}
        >
          {gt`${{ machine }} is not connected. This is sent once it is back.`}
        </PhoneText>
      ) : null}
      <SheetAction
        label={
          flow.submitting
            ? gt({ context: "button while a new task is on its way" })`Sending…`
            : gt({ context: "button, sends a new task off to an agent" })`Send off`
        }
        disabled={flow.submitting}
        onPress={() => void send()}
      />
      <View style={{ alignItems: "center", marginTop: 4 }}>
        <Pressable
          accessibilityRole="button"
          disabled={flow.submitting}
          onPress={() => {
            if (flow.draftKey !== null) props.onMoreOptions(flow.draftKey, project);
          }}
          style={{ minHeight: 48, paddingHorizontal: 18, justifyContent: "center" }}
        >
          <PhoneText size={14} weight="semibold" color={colors.textMuted}>
            {gt`More options`}
          </PhoneText>
        </Pressable>
      </View>
    </>
  );
}
