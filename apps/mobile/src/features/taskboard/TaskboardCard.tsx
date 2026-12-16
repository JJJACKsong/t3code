import type { EnvironmentId, TaskboardTask } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { formatTaskRelativeTime, isSafeHttpUrl, isStaleDoingTask } from "./taskboard-mobile";

export function TaskboardCard(props: {
  readonly task: TaskboardTask;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly isLaunching: boolean;
  readonly canLaunch: boolean;
  readonly readOnly: boolean;
  readonly onOpen: (taskId: number) => void;
  readonly onLaunch: (task: TaskboardTask) => void;
  readonly onNavigateThread: (threadId: string, envId?: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { task } = props;
  const stale = isStaleDoingTask(task, props.nowMs);
  const relativeTime = formatTaskRelativeTime(task.updatedAt, props.nowMs, resolve);
  const hasPr = isSafeHttpUrl(task.prUrl);
  const { unresolvedBlockerIds, mutualIds, relatedCount } = task.linkSummary;
  const hasLinkBadges = unresolvedBlockerIds.length > 0 || mutualIds.length > 0 || relatedCount > 0;
  const launchLabel =
    task.status === "todo"
      ? gt("Start", { $context: "taskboard action" })
      : gt("Continue", { $context: "taskboard action" });

  return (
    <View
      testID={`taskboard-card-${task.id}`}
      className="gap-2.5 rounded-xl border border-border-subtle bg-card p-3.5"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`#${task.id} ${task.title}`}
        onPress={() => props.onOpen(task.id)}
        className="gap-2.5 active:opacity-80"
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
            <Text className="font-mono text-xs font-t3-medium tabular-nums text-foreground-muted">
              #{task.id}
            </Text>
            {task.repo.trim() ? (
              <View className="max-w-[180px] flex-row items-center gap-1 rounded-md bg-subtle px-2 py-0.5">
                <SymbolView name="folder" size={11} tintColorClassName="accent-icon-muted" />
                <Text className="shrink text-xs text-foreground-secondary" numberOfLines={1}>
                  {task.repo}
                </Text>
              </View>
            ) : null}
            {hasPr ? (
              <View className="flex-row items-center gap-1 rounded-md bg-subtle px-2 py-0.5">
                <SymbolView
                  name={PullRequestGlyph.pullRequest}
                  size={11}
                  tintColorClassName="accent-primary"
                />
                <Text className="text-xs font-t3-medium text-primary">PR</Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text
          className="text-[15px] leading-[22px] font-t3-semibold text-foreground"
          numberOfLines={2}
        >
          {task.title}
        </Text>

        {task.status === "parked" && task.parkReason.trim() ? (
          <Text className="text-[13px] leading-[18px] text-warning-foreground" numberOfLines={1}>
            {gt("Parked: {reason}", { reason: task.parkReason })}
          </Text>
        ) : task.nextStep.trim() ? (
          <Text className="text-[13px] leading-[18px] text-foreground-secondary" numberOfLines={1}>
            {gt("Next: {step}", { step: task.nextStep })}
          </Text>
        ) : null}
      </Pressable>

      <View className="flex-row items-center justify-between gap-2 pt-0.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Open task #{id}", { id: task.id })}
          onPress={() => props.onOpen(task.id)}
          className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2.5 gap-y-1 active:opacity-80"
        >
          <View className="flex-row items-center gap-1">
            <SymbolView
              name="arrow.left.arrow.right"
              size={12}
              tintColorClassName="accent-icon-muted"
            />
            <Text className="text-xs tabular-nums text-foreground-muted">
              {gt("{count} relays", { count: task.relayCount })}
            </Text>
          </View>
          <View className="flex-row items-center gap-1">
            <SymbolView name="git.commit" size={12} tintColorClassName="accent-icon-muted" />
            <Text className="text-xs tabular-nums text-foreground-muted">
              {gt("{count} commits", { count: task.commitCount })}
            </Text>
          </View>
          {relativeTime ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="clock"
                size={12}
                tintColorClassName={stale ? "accent-warning-foreground" : "accent-icon-muted"}
              />
              <Text
                className={cn(
                  "text-xs tabular-nums",
                  stale ? "font-t3-medium text-warning-foreground" : "text-foreground-muted",
                )}
              >
                {stale ? gt("{time} · Needs push", { time: relativeTime }) : relativeTime}
              </Text>
            </View>
          ) : null}
        </Pressable>

        {!props.readOnly ? (
          <Button
            size="compact"
            tone={task.status === "todo" ? "primary" : "secondary"}
            icon={task.status === "todo" ? "play" : "arrow.up.right"}
            label={launchLabel}
            loading={props.isLaunching}
            disabled={!props.canLaunch || props.isLaunching}
            accessibilityHint={
              !props.canLaunch ? gt("Direct connection required to start a thread") : undefined
            }
            onPress={() => props.onLaunch(task)}
          />
        ) : null}
      </View>

      {task.currentThreadId.trim() && task.status !== "done" ? (
        <View className="border-t border-border-subtle pt-2">
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              props.onNavigateThread(task.currentThreadId, String(props.environmentId))
            }
            className="flex-row items-center gap-1.5 self-start py-0.5 active:opacity-70"
          >
            <SymbolView name="arrow.uturn.forward" size={13} tintColorClassName="accent-primary" />
            <Text className="shrink text-xs font-t3-medium text-primary" numberOfLines={1}>
              {task.currentThreadTitle.trim() || task.currentThreadId.slice(0, 8)}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {hasLinkBadges ? (
        <View testID={`taskboard-card-links-${task.id}`} className="flex-row flex-wrap gap-1.5">
          {unresolvedBlockerIds.length > 0 ? (
            <View className="rounded-md bg-warning-surface px-2 py-0.5">
              <Text className="text-[11px] font-t3-medium tabular-nums text-warning-foreground">
                {unresolvedBlockerIds.length === 1
                  ? gt("Waiting on #{id}", { id: unresolvedBlockerIds[0]! })
                  : gt("Waiting on #{id} +{extra}", {
                      id: unresolvedBlockerIds[0]!,
                      extra: unresolvedBlockerIds.length - 1,
                    })}
              </Text>
            </View>
          ) : null}
          {mutualIds.length > 0 ? (
            <View className="rounded-md bg-primary/10 px-2 py-0.5">
              <Text className="text-[11px] font-t3-medium tabular-nums text-primary-text">
                {mutualIds.length === 1
                  ? gt("Mutual #{id}", { id: mutualIds[0]! })
                  : gt("Mutual #{id} +{extra}", {
                      id: mutualIds[0]!,
                      extra: mutualIds.length - 1,
                    })}
              </Text>
            </View>
          ) : null}
          {relatedCount > 0 ? (
            <View className="rounded-md bg-subtle px-2 py-0.5">
              <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-secondary">
                {gt("Related {count}", { count: relatedCount })}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
