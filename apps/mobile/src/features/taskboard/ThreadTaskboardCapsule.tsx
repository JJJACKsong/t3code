import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardStatus, TaskboardTask } from "@t3tools/contracts/taskboard";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { useProjects } from "../../state/entities";
import { taskboardEnvironment } from "../../state/taskboard";
import { vcsEnvironment } from "../../state/vcs";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import {
  matchTaskForThread,
  resolveTargetProjectForTask,
  resolveCloseCommitDefault,
  resolveClosePrUrlDefaults,
} from "@t3tools/client-runtime/taskboard";

const NO_PR_MENU_ID = "__none__";

function statusDotClassName(status: TaskboardStatus): string {
  switch (status) {
    case "doing":
      return "bg-primary";
    case "parked":
      return "bg-warning-foreground";
    case "done":
      return "bg-adaptive-emerald-600-400";
    case "todo":
      return "bg-foreground-tertiary";
  }
}

function taskStatusLabel(status: TaskboardStatus, gt: ReturnType<typeof useGT>): string {
  switch (status) {
    case "doing":
      return gt`In progress`;
    case "parked":
      return gt`Parked`;
    case "done":
      return gt`Completed`;
    case "todo":
      return gt`To do`;
  }
}

export function ThreadTaskboardCapsule(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly visiblePullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
  readonly gitStatusCwd?: string | null | undefined;
}) {
  const snapshotResult = useAtomValue(taskboardEnvironment.snapshot(props.environmentId));
  const snapshot = AsyncResult.getOrElse(snapshotResult, () => null);
  const task = snapshot ? matchTaskForThread(snapshot.tasks, props.threadId) : null;

  if (!task) return null;

  return (
    <ThreadTaskboardCapsuleContent
      key={`${props.environmentId}:${props.threadId}:${task.id}`}
      environmentId={props.environmentId}
      threadId={props.threadId}
      threadTitle={props.threadTitle}
      task={task}
      visiblePullRequests={props.visiblePullRequests ?? []}
      gitStatusCwd={props.gitStatusCwd ?? null}
    />
  );
}

function ThreadTaskboardCapsuleContent(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly task: TaskboardTask;
  readonly visiblePullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly gitStatusCwd: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const navigation = useNavigation();
  const phone = useAndroidPhone();

  const [closeOpen, setCloseOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [prDraft, setPrDraft] = useState<string | null>(null);
  const [commitSha, setCommitSha] = useState("");
  const [headSha, setHeadSha] = useState<string | null>(null);
  const [headLoading, setHeadLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const commitDirtyRef = useRef(false);
  const headRequestSeqRef = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate in-flight vcs.head RPC when capsule unmounts
  useEffect(() => {
    return () => {
      headRequestSeqRef.current += 1;
    };
  }, []);

  const projects = useProjects();
  const prDefaults = resolveClosePrUrlDefaults({
    taskPrUrl: props.task.prUrl,
    visiblePullRequests: props.visiblePullRequests,
    targetRepository: {
      taskRepo: props.task.repo,
      project: resolveTargetProjectForTask(props.task, projects, props.environmentId),
    },
  });
  const prUrl = prDraft ?? prDefaults.initialPrUrl;
  const awaitingPrChoice = prDefaults.needsExplicitChoice && prDraft === null;
  const commitDefaults = resolveCloseCommitDefault({
    taskCloseCommit: props.task.closeCommit,
    headCommitSha: headSha,
  });

  const handleOpenBoard = () => {
    navigation.navigate("Taskboard", {
      environmentId: String(props.environmentId),
      taskId: props.task.id,
    });
  };

  const handleDismissCloseModal = () => {
    if (submitting) return;
    headRequestSeqRef.current += 1;
    setCloseOpen(false);
    setErrorMessage(null);
  };

  const handleOpenCloseModal = async () => {
    setSummary(props.task.closeSummary);
    setPrDraft(null);
    setCommitSha(props.task.closeCommit.trim());
    setHeadSha(null);
    setErrorMessage(null);
    commitDirtyRef.current = false;
    setCloseOpen(true);

    const cwd = props.gitStatusCwd?.trim() ?? "";
    if (!cwd) {
      setHeadLoading(false);
      return;
    }

    const requestSeq = headRequestSeqRef.current + 1;
    headRequestSeqRef.current = requestSeq;
    setHeadLoading(true);
    const result = await runAtomCommand(
      registry,
      vcsEnvironment.head,
      {
        environmentId: props.environmentId,
        input: { cwd },
      },
      { label: "mobile-taskboard:capsule-head", reportFailure: false, reportDefect: false },
    );
    if (requestSeq !== headRequestSeqRef.current) return;
    setHeadLoading(false);
    if (result._tag === "Success") {
      const resolvedHead = result.value.commitSha?.trim() || null;
      setHeadSha(resolvedHead);
      if (!commitDirtyRef.current && !props.task.closeCommit.trim() && resolvedHead) {
        setCommitSha(resolvedHead);
      }
    }
  };

  const handleConfirmClose = async () => {
    const trimmedSummary = summary.trim();
    if (!trimmedSummary || submitting || awaitingPrChoice) {
      if (!trimmedSummary) {
        setErrorMessage(
          phone ? gt`Completion summary cannot be empty` : gt`Close summary cannot be empty`,
        );
      }
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.close,
      {
        environmentId: props.environmentId,
        input: {
          id: props.task.id,
          summary: trimmedSummary,
          ...(prUrl.trim() ? { prUrl: prUrl.trim() } : {}),
          ...(commitSha.trim() ? { commitSha: commitSha.trim() } : {}),
          actor: "user",
          envId: props.environmentId,
          threadId: props.threadId,
          threadTitle: props.threadTitle,
        },
      },
      { label: "mobile-taskboard:capsule-close", reportFailure: false, reportDefect: true },
    );
    setSubmitting(false);

    if (result._tag === "Success") {
      headRequestSeqRef.current += 1;
      setCloseOpen(false);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const err = squashAtomCommandFailure(result);
      setErrorMessage(errorDisplayMessage(err, resolve) ?? resolve(m(msg`Task update failed`)));
    }
  };

  const selectedPrOption =
    prDefaults.prOptions.find((option) => option.url === prUrl.trim()) ?? null;
  const statusLabel = taskStatusLabel(props.task.status, gt);
  const taskTag = gt`Task #${{ id: props.task.id }}`;
  const openAccessibilityLabel = phone
    ? gt`Open task #${{ id: props.task.id }}, ${{ title: props.task.title }}, ${{ status: statusLabel }}`
    : gt`Open task #${{ id: props.task.id }}`;
  const completeActionLabel = phone ? gt`Complete task` : gt`Close`;
  const completeActionAccessibilityLabel = phone
    ? gt`Complete task #${{ id: props.task.id }}`
    : gt`Close task`;

  return (
    <>
      <View
        testID="thread-taskboard-capsule"
        className="bg-screen px-4 pt-1 pb-2 android:bg-header"
      >
        <View
          className={cn(
            "flex-row items-center gap-2",
            phone
              ? "rounded-2xl bg-grouped-card py-2 pl-3.5"
              : "rounded-full border border-border-subtle bg-card py-1.5 pl-3",
            props.task.status === "done" ? "pr-3" : phone ? "pr-2" : "pr-1.5",
          )}
        >
          <Pressable
            hitSlop={3}
            testID="thread-taskboard-capsule-open"
            accessibilityRole="button"
            accessibilityLabel={openAccessibilityLabel}
            onPress={handleOpenBoard}
            className={cn(
              "min-w-0 flex-1 active:opacity-75",
              phone ? "min-h-12 justify-center gap-0.5" : "flex-row items-center gap-2",
            )}
          >
            {phone ? (
              <>
                <View className="min-w-0 flex-row items-center gap-1.5">
                  <View
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      statusDotClassName(props.task.status),
                    )}
                  />
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    className="min-w-0 flex-1 text-[11px] font-t3-medium tabular-nums text-foreground-muted"
                  >
                    {props.task.status === "done" ? taskTag : `${taskTag} · ${statusLabel}`}
                  </Text>
                </View>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  className="min-w-0 text-xs font-t3-medium text-foreground"
                >
                  {props.task.title}
                </Text>
              </>
            ) : (
              <>
                <View
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full",
                    statusDotClassName(props.task.status),
                  )}
                />
                <Text className="shrink-0 font-t3-mono text-xs tabular-nums text-foreground-muted">
                  #{props.task.id}
                </Text>
                <Text
                  numberOfLines={1}
                  className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
                >
                  {props.task.title}
                </Text>
              </>
            )}
          </Pressable>

          {props.task.status !== "done" ? (
            <Pressable
              testID="thread-taskboard-capsule-close"
              accessibilityRole="button"
              accessibilityLabel={completeActionAccessibilityLabel}
              onPress={() => void handleOpenCloseModal()}
              hitSlop={6}
              className={cn(
                "shrink-0 flex-row items-center gap-1 rounded-full bg-subtle active:opacity-75",
                phone ? "min-h-9 px-3" : "px-2.5 py-1",
              )}
            >
              <SymbolView name="checkmark" size={12} tintColorClassName="accent-link" />
              <Text
                numberOfLines={phone ? 1 : undefined}
                className="text-xs font-t3-medium text-link"
              >
                {completeActionLabel}
              </Text>
            </Pressable>
          ) : phone ? (
            <View
              testID="thread-taskboard-capsule-done"
              accessible
              accessibilityLabel={gt`Task #${{ id: props.task.id }} completed`}
              className="shrink-0 flex-row items-center gap-1"
            >
              <SymbolView
                name="checkmark.circle"
                size={13}
                tintColorClassName="accent-adaptive-emerald-700-300"
              />
              <Text numberOfLines={1} className="text-xs font-t3-medium text-foreground-secondary">
                {statusLabel}
              </Text>
            </View>
          ) : (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="checkmark.circle"
                size={13}
                tintColorClassName="accent-adaptive-emerald-700-300"
              />
              <Text className="text-xs font-t3-medium text-foreground-secondary">{gt`Done`}</Text>
            </View>
          )}
        </View>
      </View>

      {closeOpen ? (
        <Modal
          visible
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={handleDismissCloseModal}
        >
          <SafeAreaProvider style={{ flex: 1 }}>
            <View testID="thread-taskboard-close-modal" className="flex-1 bg-screen">
              <SafeAreaView style={{ flex: 1 }}>
                <SheetHeader
                  presentation="inline"
                  title={phone ? gt`Complete task` : gt`Close & archive task`}
                  subtitle={
                    phone
                      ? `${taskTag} · ${props.task.title}`
                      : `#${props.task.id} · ${props.task.title}`
                  }
                  onClose={handleDismissCloseModal}
                  accessibilityLabel={gt`Cancel`}
                />
                <ScrollView
                  className="flex-1"
                  contentContainerClassName="gap-4 px-4 pt-3 pb-8"
                  keyboardShouldPersistTaps="handled"
                >
                  {errorMessage ? <ErrorBanner message={errorMessage} /> : null}

                  <View className="gap-1.5">
                    <Text className="text-xs font-t3-medium text-foreground-secondary">
                      {gt`Completion summary`}
                    </Text>
                    <TextInput
                      testID="thread-taskboard-close-summary"
                      value={summary}
                      onChangeText={(text) => {
                        setSummary(text);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      editable={!submitting}
                      multiline
                      placeholder={gt`Summary of what was completed (required)`}
                      accessibilityLabel={gt`Completion summary`}
                      className="min-h-24 rounded-xl px-3.5 py-2.5 text-sm"
                      textAlignVertical="top"
                    />
                  </View>

                  <View className="gap-1.5">
                    <Text className="text-xs font-t3-medium text-foreground-secondary">
                      {gt`PR URL`}
                    </Text>
                    {prDefaults.prOptions.length > 1 ? (
                      <View className="flex-row items-center">
                        <ListFilterMenu
                          label={
                            selectedPrOption
                              ? `#${selectedPrOption.number} · ${selectedPrOption.title ?? selectedPrOption.repository}`
                              : prDraft === ""
                                ? gt`None`
                                : gt`PR URL`
                          }
                          accessibilityLabel={gt`PR URL`}
                          active={selectedPrOption !== null}
                          actions={[
                            {
                              id: NO_PR_MENU_ID,
                              title: gt`None`,
                              state: prDraft === "" ? "on" : "off",
                            },
                            ...prDefaults.prOptions.map((option) => ({
                              id: option.url,
                              title: `#${option.number} · ${option.title ?? option.repository}`,
                              state:
                                selectedPrOption?.url === option.url
                                  ? ("on" as const)
                                  : ("off" as const),
                            })),
                          ]}
                          onSelect={(id) => {
                            setPrDraft(id === NO_PR_MENU_ID ? "" : id);
                          }}
                        />
                      </View>
                    ) : null}
                    {awaitingPrChoice ? (
                      <Text className="text-xs text-foreground-secondary">{gt`Choose a PR or select None before closing this task.`}</Text>
                    ) : null}
                    <TextInput
                      testID="thread-taskboard-close-pr"
                      value={prUrl}
                      onChangeText={setPrDraft}
                      editable={!submitting}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={gt`PR URL (optional)`}
                      accessibilityLabel={gt`PR URL`}
                      className="min-h-11 rounded-xl px-3.5 py-2 text-sm"
                    />
                  </View>

                  <View className="gap-1.5">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-xs font-t3-medium text-foreground-secondary">
                        {gt`Commit SHA`}
                      </Text>
                      {headLoading ? (
                        <AppActivityIndicator />
                      ) : headSha && commitSha.trim() !== headSha ? (
                        <Pressable
                          testID="thread-taskboard-use-head"
                          accessibilityRole="button"
                          onPress={() => {
                            commitDirtyRef.current = true;
                            setCommitSha(headSha);
                          }}
                          className="rounded-full bg-subtle px-2.5 py-0.5 active:opacity-75"
                        >
                          <Text className="font-t3-mono text-[11px] text-foreground-secondary">
                            {headSha.slice(0, 7)}
                          </Text>
                        </Pressable>
                      ) : commitDefaults.autoFilledFromHead && headSha ? (
                        <Text className="font-t3-mono text-[11px] text-foreground-muted">
                          {headSha.slice(0, 7)}
                        </Text>
                      ) : null}
                    </View>
                    <TextInput
                      testID="thread-taskboard-close-commit"
                      value={commitSha}
                      onChangeText={(text) => {
                        commitDirtyRef.current = true;
                        setCommitSha(text);
                      }}
                      editable={!submitting}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={gt`Commit SHA (optional)`}
                      accessibilityLabel={gt`Commit SHA`}
                      className="min-h-11 rounded-xl px-3.5 py-2 font-t3-mono text-sm"
                    />
                  </View>

                  <View className="flex-row items-center justify-end gap-2 pt-2">
                    <Button
                      size="compact"
                      tone="secondary"
                      label={gt`Cancel`}
                      disabled={submitting}
                      onPress={handleDismissCloseModal}
                    />
                    <View testID="thread-taskboard-close-confirm">
                      <Button
                        size="compact"
                        tone="primary"
                        label={phone ? gt`Complete task` : gt`Close task`}
                        loading={submitting}
                        disabled={submitting || awaitingPrChoice || !summary.trim()}
                        onPress={() => void handleConfirmClose()}
                      />
                    </View>
                  </View>
                </ScrollView>
              </SafeAreaView>
            </View>
          </SafeAreaProvider>
        </Modal>
      ) : null}
    </>
  );
}
