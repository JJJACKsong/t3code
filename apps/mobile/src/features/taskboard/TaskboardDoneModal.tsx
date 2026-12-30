import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { msg, useGT, useMessages } from "gt-react-native";
import { useContext, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { taskboardEnvironment } from "../../state/taskboard";
import {
  formatTaskRelativeTime,
  isSafeHttpUrl,
  taskCompositeKey,
} from "@t3tools/client-runtime/taskboard";
import { filterAndSortDoneTasks } from "./taskboard-mobile";

export function TaskboardDoneModal(props: {
  readonly visible: boolean;
  readonly environmentId: EnvironmentId;
  readonly targetEnvironmentId?: EnvironmentId | undefined;
  readonly readOnly: boolean;
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly nowMs: number;
  readonly onClose: () => void;
  readonly onOpenTask: (taskId: number) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const [query, setQuery] = useState("");
  const taskEnvId = props.targetEnvironmentId ?? props.environmentId;
  const [reopeningKey, setReopeningKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!props.visible) return null;

  const doneTasks = filterAndSortDoneTasks(props.tasks, "");
  const filtered = filterAndSortDoneTasks(props.tasks, query);

  const handleReopen = async (taskId: number) => {
    const key = taskCompositeKey(taskEnvId, taskId);
    if (props.readOnly || reopeningKey !== null) return;
    setErrorMessage(null);
    setReopeningKey(key);
    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.reopen,
      {
        environmentId: props.environmentId,
        input: {
          id: taskId,
          status: "todo",
          actor: "user",
          envId: props.targetEnvironmentId ?? props.environmentId,
          ...(props.targetEnvironmentId ? { targetEnvironmentId: props.targetEnvironmentId } : {}),
        },
      },
      { label: "taskboard:reopen", reportFailure: false, reportDefect: true },
    );
    setReopeningKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setErrorMessage(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg`Failed to reopen task`),
      );
    }
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <SafeAreaProvider style={{ flex: 1 }}>
        <View testID="taskboard-done-modal" className="flex-1 bg-screen">
          <SafeAreaView style={{ flex: 1 }}>
            <SheetHeader
              presentation="inline"
              title={gt`Done (${{ count: doneTasks.length }})`}
              onClose={props.onClose}
              accessibilityLabel={gt`Close done tasks`}
            />
            <View className="px-4 pb-3">
              <TextInput
                testID="taskboard-done-search"
                value={query}
                onChangeText={setQuery}
                placeholder={gt`Filter completed tasks…`}
                accessibilityLabel={gt`Filter completed tasks`}
                className="min-h-11 rounded-xl px-3.5 py-2 text-sm"
              />
            </View>
            {errorMessage ? (
              <View className="px-4 pb-3">
                <ErrorBanner message={errorMessage} />
              </View>
            ) : null}
            <ScrollView
              className="flex-1"
              contentContainerClassName="gap-3 px-4 pb-8"
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {filtered.length === 0 ? (
                <EmptyState
                  variant="card"
                  title={
                    doneTasks.length === 0
                      ? gt`No completed tasks yet`
                      : gt`No matching completed tasks`
                  }
                  detail={
                    doneTasks.length === 0
                      ? gt`Completed tasks will appear here once closed.`
                      : gt`Try clearing or adjusting your filter.`
                  }
                />
              ) : (
                filtered.map((task) => {
                  const closedTime = formatTaskRelativeTime(
                    task.closedAt ?? task.updatedAt,
                    props.nowMs,
                    resolve,
                  );
                  const prSafe = isSafeHttpUrl(task.prUrl);
                  const cardKey = taskCompositeKey(taskEnvId, task.id);
                  return (
                    <View
                      key={cardKey}
                      testID={`taskboard-done-card-${task.id}`}
                      className="gap-2 rounded-xl border border-border-subtle bg-card p-3.5"
                    >
                      <View className="flex-row items-center justify-between gap-2">
                        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                          <Text className="font-mono text-xs font-t3-medium tabular-nums text-foreground-muted">
                            #{task.id}
                          </Text>
                          {task.repo.trim() ? (
                            <View className="max-w-[160px] rounded-md bg-subtle px-2 py-0.5">
                              <Text className="text-xs text-foreground-secondary" numberOfLines={1}>
                                {task.repo}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <View testID={`taskboard-reopen-${task.id}`}>
                          <Button
                            size="compact"
                            tone="secondary"
                            icon="arrow.uturn.backward"
                            label={gt`Reopen`}
                            loading={reopeningKey === cardKey}
                            disabled={props.readOnly || reopeningKey !== null}
                            onPress={() => void handleReopen(task.id)}
                          />
                        </View>
                      </View>

                      <Pressable
                        accessibilityRole="button"
                        onPress={() => props.onOpenTask(task.id)}
                        className="active:opacity-75"
                      >
                        <Text className="text-[15px] leading-[22px] font-t3-semibold text-foreground">
                          {task.title}
                        </Text>
                      </Pressable>

                      {task.closeSummary.trim() ? (
                        <Text className="text-xs leading-relaxed text-foreground-secondary">
                          {task.closeSummary}
                        </Text>
                      ) : null}

                      <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
                        <Text className="text-xs tabular-nums text-foreground-muted">
                          {gt`${{ count: task.relayCount }} relays`}
                        </Text>
                        {task.closeCommit.trim() ? (
                          <View className="rounded-md bg-subtle px-2 py-0.5">
                            <Text className="font-mono text-xs tabular-nums text-foreground">
                              {task.closeCommit.slice(0, 7)}
                            </Text>
                          </View>
                        ) : null}
                        {prSafe ? (
                          <View className="flex-row items-center gap-1 rounded-md bg-subtle px-2 py-0.5">
                            <SymbolView
                              name={PullRequestGlyph.pullRequest}
                              size={11}
                              tintColorClassName="accent-link"
                            />
                            <Text className="text-xs font-t3-medium text-link">PR</Text>
                          </View>
                        ) : null}
                        {closedTime ? (
                          <Text className="text-xs tabular-nums text-foreground-muted">
                            {closedTime}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}
