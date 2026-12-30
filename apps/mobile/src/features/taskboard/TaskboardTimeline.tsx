import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardEvent,
  TaskboardTask,
  TaskboardRemoteWork,
} from "@t3tools/contracts/taskboard";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  formatTaskRelativeTime,
  remoteWorkLabel,
  isSafeHttpUrl,
  projectTaskTimeline,
} from "@t3tools/client-runtime/taskboard";

const ACTIVITY_PAGE_SIZE = 20;

function eventNodeIcon(kind: TaskboardEvent["kind"]): AppSymbolName {
  switch (kind) {
    case "claim":
    case "handoff":
      return "play";
    case "commit":
      return "git.commit";
    case "park":
      return "pause";
    case "close":
      return "checkmark.circle";
    case "reopen":
      return "arrow.uturn.backward";
    case "created":
      return "plus";
    case "note":
      return "text.bubble";
  }
}

function eventNodeToneClass(kind: TaskboardEvent["kind"]): string {
  switch (kind) {
    case "claim":
    case "handoff":
      return "border-primary bg-subtle";
    case "park":
      return "border-warning-border bg-warning";
    case "close":
      return "border-border bg-adaptive-emerald-500-a12-a16";
    default:
      return "border-border-subtle bg-subtle";
  }
}

export function TaskboardTimeline(props: {
  readonly task: TaskboardTask;
  readonly remoteWork?: readonly TaskboardRemoteWork[] | undefined;
  readonly events: ReadonlyArray<TaskboardEvent>;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly onNavigateThread: (threadId: string, envId?: string, linkedLabel?: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const phone = useAndroidPhone();
  const tag = phone ? "min-h-12 rounded-full px-4" : "rounded-md border px-2 py-0.5";
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(ACTIVITY_PAGE_SIZE);
  const { ordered, roundByEventId } = projectTaskTimeline(props.task, props.events);
  const visible = ordered.slice(-visibleCount);

  const handleCopy = async (key: string, text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      setCopiedId(key);
      setTimeout(() => {
        setCopiedId((current) => (current === key ? null : current));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  if (ordered.length === 0 && !props.remoteWork?.length) {
    return (
      <Text className="py-2 text-xs text-foreground-muted">{gt`No activity recorded yet.`}</Text>
    );
  }

  return (
    <View testID="taskboard-timeline" className="gap-0">
      {props.remoteWork?.map((work) => (
        <View key={work.id} className="mb-3 rounded-xl border border-border bg-subtle px-3 pb-2">
          <Pressable
            accessibilityRole="button"
            testID={`remote-work-${work.id}`}
            className="min-h-11 flex-row flex-wrap items-center gap-2 active:opacity-70"
            onPress={() => props.onNavigateThread(work.threadId, work.environmentId, work.label)}
          >
            <Text className="text-sm font-t3-medium text-primary-text">
              {work.label} · {remoteWorkLabel(work, resolve)}
            </Text>
            <Text className="text-xs text-foreground-muted">
              {formatTaskRelativeTime(work.updatedAt, props.nowMs, resolve)}
            </Text>
          </Pressable>
          {work.stoppedThere === false ? (
            <Text className="text-xs font-t3-medium text-warning-foreground">
              {gt`Not confirmed stopped on remote host`}
            </Text>
          ) : null}
          {work.pendingRequests && work.pendingRequests.length > 0 ? (
            <Text className="text-xs font-t3-medium text-warning-foreground">
              {gt`Pending requests: ${{ count: work.pendingRequests.length }}`}
            </Text>
          ) : null}
          {work.summary ? (
            <Text selectable className="text-sm text-foreground">
              {work.summary}
            </Text>
          ) : null}
        </View>
      ))}
      {ordered.length > visible.length ? (
        <Pressable
          hitSlop={3}
          testID="taskboard-load-earlier"
          accessibilityRole="button"
          onPress={() => setVisibleCount((count) => count + ACTIVITY_PAGE_SIZE)}
          className={cn(
            "mb-3 flex-row items-center justify-center gap-1.5 bg-subtle active:opacity-70",
            phone ? "min-h-12 rounded-full" : "min-h-11 rounded-xl",
          )}
        >
          <SymbolView name="chevron.up" size={12} tintColorClassName="accent-link" />
          <Text className="text-xs font-t3-medium text-primary-text">
            {gt`Load earlier activity`}
          </Text>
        </Pressable>
      ) : null}
      {visible.map((event, index) => {
        const isLast = index === visible.length - 1;
        const round = roundByEventId.get(event.id);
        const targetEnvId = event.envId.trim() || String(props.environmentId);
        const prSafe = isSafeHttpUrl(event.prUrl);
        const headline =
          event.kind === "claim" || event.kind === "handoff"
            ? round === 1
              ? gt`Relay #1 · Main thread claimed`
              : gt`Relay #${{ round: round ?? 2 }} · Session handoff`
            : event.kind === "commit"
              ? gt`Commit recorded`
              : event.kind === "note"
                ? gt`Progress note`
                : event.kind === "park"
                  ? gt`Task parked`
                  : event.kind === "close"
                    ? gt`Closed`
                    : event.kind === "reopen"
                      ? gt`Reopened`
                      : gt`Created`;

        return (
          <View key={event.id} className={cn("relative pl-8", !isLast && "pb-4")}>
            {!isLast ? (
              <View
                className={cn(
                  "absolute top-6 bottom-0 left-[11px] w-px",
                  phone ? "bg-border" : "bg-border-subtle",
                )}
              />
            ) : null}

            <View
              className={cn(
                "absolute top-0 left-0 h-6 w-6 items-center justify-center rounded-full border",
                eventNodeToneClass(event.kind),
              )}
            >
              <SymbolView
                name={eventNodeIcon(event.kind)}
                size={12}
                tintColorClassName={
                  event.kind === "claim" || event.kind === "handoff"
                    ? "accent-link"
                    : event.kind === "park"
                      ? "accent-warning-foreground"
                      : event.kind === "close"
                        ? "accent-adaptive-emerald-700-300"
                        : "accent-icon-muted"
                }
              />
            </View>

            <View className="gap-1.5">
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
                  <Text className="text-xs font-t3-semibold text-foreground">{headline}</Text>
                  <View className="rounded-md bg-subtle px-1.5 py-0.5">
                    <Text className="text-[11px] text-foreground-secondary">
                      {event.actor === "agent" ? gt`Agent` : gt`User`}
                    </Text>
                  </View>
                </View>
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {formatTaskRelativeTime(event.createdAt, props.nowMs, resolve)}
                </Text>
              </View>

              {event.message.trim() ? (
                <Text selectable className="text-sm leading-relaxed text-foreground">
                  {event.message}
                </Text>
              ) : null}

              {event.repo.trim() ||
              event.commitSha.trim() ||
              event.threadId.trim() ||
              event.prUrl.trim() ? (
                <View className="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                  {event.repo.trim() ? (
                    <View className="rounded-md bg-subtle px-2 py-0.5">
                      <Text className="text-xs text-foreground-secondary">{event.repo}</Text>
                    </View>
                  ) : null}
                  {event.commitSha.trim() ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void handleCopy(`sha:${event.id}`, event.commitSha)}
                      className={cn(
                        "flex-row items-center gap-1 border-border-subtle bg-screen active:opacity-70",
                        tag,
                      )}
                    >
                      <Text className="font-mono text-xs tabular-nums text-foreground">
                        {event.commitSha.slice(0, 7)}
                      </Text>
                      <SymbolView
                        name={copiedId === `sha:${event.id}` ? "checkmark" : "doc.on.doc"}
                        size={11}
                        tintColorClassName="accent-icon-muted"
                      />
                    </Pressable>
                  ) : null}
                  {event.prUrl.trim() ? (
                    prSafe ? (
                      <Pressable
                        hitSlop={3}
                        accessibilityRole="link"
                        onPress={() => void Linking.openURL(event.prUrl.trim())}
                        className={cn(
                          "flex-row items-center gap-1 active:opacity-70",
                          phone
                            ? "min-h-12 rounded-full bg-screen px-4"
                            : "rounded-md bg-subtle px-2 py-0.5",
                        )}
                      >
                        <SymbolView
                          name={PullRequestGlyph.pullRequest}
                          size={11}
                          tintColorClassName="accent-link"
                        />
                        <Text className="text-xs font-t3-medium text-link">PR</Text>
                        <SymbolView
                          name="arrow.up.right"
                          size={11}
                          tintColorClassName="accent-link"
                        />
                      </Pressable>
                    ) : (
                      <View className="max-w-[200px] rounded-md bg-subtle px-2 py-0.5">
                        <Text className="text-xs text-foreground-secondary" numberOfLines={1}>
                          {event.prUrl}
                        </Text>
                      </View>
                    )
                  ) : null}
                  {event.threadId.trim() ? (
                    <Pressable
                      testID={`timeline-open-thread-${event.id}`}
                      accessibilityRole="button"
                      onPress={() => props.onNavigateThread(event.threadId, targetEnvId)}
                      className={cn(
                        "flex-row items-center gap-1 border-border-subtle bg-screen active:opacity-70",
                        tag,
                      )}
                    >
                      <Text
                        className="max-w-[160px] text-xs font-t3-medium text-link"
                        numberOfLines={1}
                      >
                        {event.threadTitle.trim() ? event.threadTitle : gt`Open thread`}
                      </Text>
                      <SymbolView
                        name="arrow.up.right"
                        size={11}
                        tintColorClassName="accent-link"
                      />
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
