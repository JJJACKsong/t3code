import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { formatTaskRelativeTime } from "@t3tools/client-runtime/taskboard";
import {
  resolveMobileTaskRowInteraction,
  resolveMobileTaskRowSummary,
  type MobileTaskLiveState,
  type MobileTaskVisualState,
  type MobileTaskboardPermissions,
} from "./taskboard-mobile";

function TaskStatusOrb({ visualState }: { readonly visualState: MobileTaskVisualState }) {
  switch (visualState) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "limited":
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center rounded-full bg-adaptive-amber-500-a25-400-a25">
          <View className="h-2.5 w-2.5 rounded-full bg-warning-foreground" />
        </View>
      );
    case "failed":
    case "stale":
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center rounded-full bg-danger">
          <View className="h-2.5 w-2.5 rounded-full bg-danger-foreground" />
        </View>
      );
    case "blocked":
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center rounded-full bg-adaptive-amber-500-a12-a16">
          <View className="h-2.5 w-2.5 rounded-full border-2 border-warning-foreground" />
        </View>
      );
    case "working":
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center">
          <View className="h-3 w-3 rounded-full border-2 border-adaptive-blue-500-400" />
        </View>
      );
    case "review":
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center">
          <View className="h-2.5 w-2.5 rounded-full bg-adaptive-emerald-600-400" />
        </View>
      );
    case "todo":
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center">
          <View className="h-2.5 w-2.5 rounded-full border-[1.5px] border-dashed border-foreground-tertiary" />
        </View>
      );
    case "parked":
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center">
          <View className="h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-warning-foreground" />
        </View>
      );
    default:
      return (
        <View className="mt-0.5 h-4 w-4 shrink-0 items-center justify-center">
          <View className="h-2.5 w-2.5 rounded-full border-[1.5px] border-foreground-muted" />
        </View>
      );
  }
}

export function TaskboardListRow(props: {
  readonly task: TaskboardTask;
  /** Named over the title in place of the task's own repository tag. */
  readonly workspace: string | null;
  readonly live: MobileTaskLiveState;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly isLaunching: boolean;
  readonly permissions: Pick<MobileTaskboardPermissions, "canLaunch" | "isReadOnly">;
  readonly showTopDivider: boolean;
  readonly onOpen: (taskId: number) => void;
  readonly onLaunch: (task: TaskboardTask) => void;
  readonly onNavigateThread: (threadId: string, envId?: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { task, live } = props;
  const repo = props.workspace === null ? task.repo.trim() : "";
  const interaction = resolveMobileTaskRowInteraction(task, props.permissions);
  const relativeTime = formatTaskRelativeTime(task.updatedAt, props.nowMs, resolve);
  const summary = resolveMobileTaskRowSummary(task, live, resolve);

  const subagentSuffix = live.subagentCount > 0 ? ` +${live.subagentCount}` : "";
  const statusTag = (() => {
    switch (live.visualState) {
      case "approval":
        return { label: gt`Approval`, colorClass: "text-warning-foreground" };
      case "input":
        return { label: gt`Input`, colorClass: "text-warning-foreground" };
      case "action":
        return { label: gt`Action`, colorClass: "text-warning-foreground" };
      case "request":
        return { label: gt`Request`, colorClass: "text-warning-foreground" };
      case "failed":
        return { label: gt`Failed`, colorClass: "text-danger-foreground" };
      case "limited":
        return { label: gt`Limited`, colorClass: "text-warning-foreground" };
      case "stale":
        return { label: gt`Stale`, colorClass: "text-danger-foreground" };
      case "blocked":
        return { label: gt`Blocked`, colorClass: "text-warning-foreground" };
      case "working":
        return {
          label: live.elapsedLabel
            ? gt`Working ${{ time: live.elapsedLabel }}${{ suffix: subagentSuffix }}`
            : gt`Working${{ suffix: subagentSuffix }}`,
          colorClass: "text-adaptive-blue-500-400",
        };
      case "review":
        return {
          label: relativeTime ? gt`Review · ${{ time: relativeTime }}` : gt`Review`,
          colorClass: "text-adaptive-emerald-700-300",
        };
      case "unknown":
        return { label: gt`Status unknown`, colorClass: "text-foreground-muted" };
      case "idle":
        return {
          label: relativeTime || "",
          colorClass: "text-foreground-muted",
        };
      default:
        return {
          label: relativeTime || "",
          colorClass: "text-foreground-muted",
        };
    }
  })();

  const handlePrimaryPress = () => {
    if (interaction.rowAction === "thread") {
      props.onNavigateThread(task.currentThreadId, String(props.environmentId));
      return;
    }
    props.onOpen(task.id);
  };

  const accessibilityHint =
    interaction.rowAction === "thread" ? gt`Open linked thread` : gt`Open task details`;

  return (
    <View
      testID={`taskboard-row-${task.id}`}
      className={cn(
        "min-h-14 flex-row items-center gap-2 pl-3 pr-1.5",
        props.showTopDivider && "border-t border-border-subtle",
      )}
    >
      <Pressable
        testID={`taskboard-row-main-${task.id}`}
        accessibilityRole="button"
        accessibilityLabel={[props.workspace, `#${task.id} ${task.title}`]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={accessibilityHint}
        onPress={handlePrimaryPress}
        className="min-w-0 flex-1 flex-row items-start gap-2.5 py-2.5 active:opacity-70"
      >
        <TaskStatusOrb visualState={live.visualState} />
        <View className="min-w-0 flex-1 gap-1">
          {props.workspace ? (
            <Text numberOfLines={1} className="text-xs font-t3-semibold text-foreground-secondary">
              {props.workspace}
            </Text>
          ) : null}
          <View className="flex-row items-baseline justify-between gap-2">
            <Text
              numberOfLines={1}
              className="min-w-0 shrink text-[14px] leading-[19px] font-t3-semibold text-foreground"
            >
              {task.title}
            </Text>
            {statusTag.label ? (
              <Text
                numberOfLines={1}
                className={cn(
                  "shrink-0 text-[11px] leading-[15px] font-t3-semibold tabular-nums",
                  statusTag.colorClass,
                )}
              >
                {statusTag.label}
              </Text>
            ) : null}
          </View>

          {repo || summary ? (
            <View className="flex-row items-center gap-1.5">
              {repo ? (
                <View className="max-w-[110px] shrink-0 rounded bg-subtle px-1.5 py-0.5">
                  <Text
                    numberOfLines={1}
                    className="text-[11px] leading-[14px] font-t3-medium text-foreground-secondary"
                  >
                    {repo}
                  </Text>
                </View>
              ) : null}
              {summary ? (
                <Text
                  numberOfLines={1}
                  className={cn(
                    "min-w-0 shrink text-[12px] leading-[16px]",
                    summary.tone === "danger"
                      ? "text-danger-foreground"
                      : summary.tone === "warning"
                        ? "text-warning-foreground"
                        : "text-foreground-muted",
                  )}
                >
                  {summary.text}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>

      {interaction.trailingAction === "details" ? (
        <Pressable
          testID={`taskboard-row-details-${task.id}`}
          accessibilityRole="button"
          accessibilityLabel={gt`Details for task #${{ id: task.id }}`}
          hitSlop={6}
          onPress={() => props.onOpen(task.id)}
          className="h-9 w-9 shrink-0 items-center justify-center rounded-lg active:bg-subtle"
        >
          <SymbolView name="ellipsis" size={16} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : interaction.trailingAction === "launch" ? (
        <Pressable
          testID={`taskboard-row-launch-${task.id}`}
          accessibilityRole="button"
          accessibilityLabel={gt`Start task #${{ id: task.id }}`}
          disabled={props.isLaunching}
          hitSlop={6}
          onPress={() => props.onLaunch(task)}
          className="h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-subtle active:opacity-75"
        >
          {props.isLaunching ? (
            <AppActivityIndicator size="small" />
          ) : (
            <SymbolView name="play.fill" size={12} tintColorClassName="accent-foreground" />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}
