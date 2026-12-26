import { useAtom } from "@effect/atom-react";
import {
  indexTaskThreads,
  type TaskboardEnvironmentOption,
} from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  Keyboard,
  ScrollView,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from "react-native";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBar, OfflinePage } from "../../../components/phone/OfflineBar";
import { PhoneChip } from "../../../components/phone/PhoneChip";
import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { doneHaptic, errorHaptic, usePhoneColors } from "../../../components/phone/phoneTheme";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { Notice } from "../../../components/ui/Notice";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { Toast } from "../../../components/ui/Toast";
import { useHardwareBack } from "../../../lib/backHandler";
import { useNowMinuteMs } from "../../../lib/clock";
import { useThreadShells } from "../../../state/entities";
import { formatEnvironmentQueryError } from "../../../state/query";
import { EnvironmentPager } from "../../home/phone/EnvironmentPager";
import { EnvironmentStrip, type StripEnvironment } from "../../home/phone/EnvironmentStrip";
import { PhoneHeader } from "../../home/phone/PhoneHeader";
import { useHeldWhileTouched } from "../../home/phone/useHeldWhileTouched";
import {
  computeActiveRepoCounts,
  mergeTaskboards,
  resolveMobileTaskboardPermissions,
  taskboardRoute,
} from "../taskboard-mobile";
import { TaskboardDetailModal } from "../TaskboardDetailModal";
import { useCreateTask } from "../useCreateTask";
import { useTaskThreads } from "../useTaskThreads";
import { NewTaskSheet, type NewTaskDraft } from "./NewTaskSheet";
import { TaskSections, type TaskFolds } from "./TaskSections";
import { useMarkDone } from "./useMarkDone";
import { useTaskboards, type Taskboard } from "./useTaskboards";
import { useTaskPlace } from "./useTaskPlace";

/** How the board was left, for the next time it opens. */
const viewAtom = Atom.make<{ readonly repo: string; readonly folds: TaskFolds }>({
  repo: "",
  folds: { parked: false, done: false },
}).pipe(Atom.keepAlive, Atom.withLabel("mobile-taskboard:phone-view"));

export interface PhoneTaskboardProps {
  /** The user's own machines, and the one chosen among them; null for all of them. */
  readonly environments: ReadonlyArray<StripEnvironment>;
  readonly environmentId: EnvironmentId | null;
  readonly attentionEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  /** The task that opens along with its board. */
  readonly taskId?: number | undefined;
  readonly paddingBottom?: number;
  readonly scrollerRef?: Ref<{ readonly toTop: () => void }>;
  readonly onBack?: () => void;
  readonly onOpenMore?: () => void;
  readonly onOpenEnvironments: () => void;
}

/** The tasks of every machine, by where they stand. */
export function PhoneTaskboard(props: PhoneTaskboardProps) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const insets = useSafeAreaInsets();
  const nowMs = useNowMinuteMs();
  const paddingBottom = props.paddingBottom ?? insets.bottom + 24;

  /** A machine of another user account or host, which only this page can choose. */
  const [linked, setLinked] = useState<EnvironmentId | null>(null);
  const { boards, environmentId, isLoading, isRefreshing, refresh, strip } = useTaskboards(
    props.environments,
    linked ?? props.environmentId,
  );
  const changeEnvironment = (next: EnvironmentId | null) => {
    const own = next === null || props.environments.some((item) => item.environmentId === next);
    setLinked(own ? null : next);
    if (own) props.onEnvironmentChange(next);
  };

  const [view, setView] = useAtom(viewAtom);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const searchInput = useRef<TextInputInstance>(null);
  const closeSearch = () => {
    setQuery("");
    setSearching(false);
    Keyboard.dismiss();
  };
  useHardwareBack(searching, () => {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else closeSearch();
    return true;
  });

  const threads = indexTaskThreads(useThreadShells());
  const placeOf = useTaskPlace(environmentId, props.environments, threads);
  const repos = [...new Set(boards.flatMap(({ snapshot }) => snapshot?.repos ?? []))];
  const repo = repos.includes(view.repo) ? view.repo : "";
  const tasks = boards.flatMap(({ snapshot }) => snapshot?.tasks ?? []);
  const repoCounts = computeActiveRepoCounts(tasks).byRepo;
  const rows = mergeTaskboards(
    boards.map(({ board, snapshot }) => ({ board, tasks: snapshot?.tasks ?? [] })),
    { repoFilter: repo, searchQuery: query, nowMs, threads, resolve: m },
  );
  const taskOf = (key: string): TaskboardTask | undefined => {
    for (const { board, snapshot } of boards)
      for (const task of snapshot?.tasks ?? [])
        if (`${board.environmentId}:${task.id}` === key) return task;
    return undefined;
  };

  // As a whole, so a row under the finger stays where it is.
  const current = { environmentId, repo, rows };
  const held = useHeldWhileTouched(current);
  const shown =
    held.value.environmentId === environmentId && held.value.repo === repo ? held.value : current;

  const scroller = useRef<ScrollViewInstance>(null);
  useImperativeHandle(
    props.scrollerRef,
    () => ({ toTop: () => scroller.current?.scrollTo({ y: 0, animated: true }) }),
    [],
  );

  const actions = useTaskThreads();
  const creation = useCreateTask();
  const [writing, setWriting] = useState(false);
  const [dropped, setDropped] = useState(false);
  const [draft, setDraft] = useState<NewTaskDraft>({ line: "", environmentId: null, repo: "" });
  const [openTask, setOpenTask] = useState<{
    readonly environmentId: EnvironmentId;
    readonly taskId: number;
    readonly closing?: boolean;
  } | null>(null);
  const { dismissNotice, isDone, notice, toggle, undo } = useMarkDone({
    latest: taskOf,
    onClose: ({ board, task }) =>
      setOpenTask({ environmentId: board.environmentId, taskId: task.id, closing: true }),
  });
  const [asked, setAsked] = useState(props.taskId ?? null);
  if (asked !== null && boards.length === 1 && environmentId !== null) {
    setAsked(null);
    setOpenTask({ environmentId, taskId: asked });
  }
  const detail = openTask
    ? boards.find(({ board }) => board.environmentId === openTask.environmentId)
    : undefined;

  const writable = boards.flatMap(({ board, offline }) =>
    offline || !resolveMobileTaskboardPermissions(board).canCreate ? [] : [board],
  );
  const target =
    writable.find((board) => board.environmentId === draft.environmentId) ?? writable[0];
  const targetRepos =
    boards.find(({ board }) => board.environmentId === target?.environmentId)?.snapshot?.repos ??
    [];
  // A tag chosen for another machine is not in sight, so it must not go along.
  const shownDraft = targetRepos.includes(draft.repo) ? draft : { ...draft, repo: "" };
  const write = () => {
    if (repo && draft.line === "") setDraft({ ...draft, repo });
    setWriting(true);
  };
  const submit = async (board: TaskboardEnvironmentOption) => {
    setDropped(false);
    const outcome = await creation.create(board, shownDraft.line, shownDraft.repo);
    if (outcome === "created") {
      doneHaptic();
      setDraft((now) => (now.line === shownDraft.line ? { ...now, line: "" } : now));
    } else {
      errorHaptic();
      setDropped(outcome === "interrupted");
    }
    // A sheet that was closed in the meantime comes back with what went wrong.
    setWriting(outcome !== "created");
  };

  const narrowed = query.trim() !== "" || repo !== "";
  return (
    <View testID="phone-taskboard" style={{ flex: 1, backgroundColor: colors.surface }}>
      <PhoneHeader
        title={gt({ context: "page title: the board of tasks" })`Tasks`}
        onBack={props.onBack}
        search={{
          open: searching,
          label: gt`Search tasks`,
          query,
          inputRef: searchInput,
          onOpen: () => setSearching(true),
          onClose: closeSearch,
          onChange: setQuery,
          onSubmit: () => Keyboard.dismiss(),
        }}
        actions={
          writable.length > 0 ? (
            <PhoneIconButton
              variant="tonal"
              accessibilityLabel={gt`Write down a task`}
              icon="plus"
              onPress={write}
            />
          ) : null
        }
        onOpenMore={props.onOpenMore}
        onOpenEnvironments={props.onOpenEnvironments}
      />
      <EnvironmentStrip
        environments={strip}
        selectedEnvironmentId={environmentId}
        attentionEnvironmentIds={props.attentionEnvironmentIds}
        onSelect={changeEnvironment}
      />
      {repos.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel={gt`Filter by repository`}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 8 }}
        >
          {repos.map((name) => (
            <PhoneChip
              key={name}
              label={`${name} ${repoCounts.get(name) ?? 0}`}
              selected={name === repo}
              trailingIcon={name === repo ? "xmark" : undefined}
              onPress={() => {
                setView({ ...view, repo: name === repo ? "" : name });
                scroller.current?.scrollTo({ y: 0, animated: false });
              }}
            />
          ))}
        </ScrollView>
      ) : null}
      <View style={{ flex: 1 }}>
        <EnvironmentPager
          environmentIds={strip.map((item) => item.environmentId)}
          selectedEnvironmentId={environmentId}
          enabled={!searching}
          onChange={changeEnvironment}
        >
          <ScrollView
            ref={scroller}
            {...held.touchProps}
            {...held.scrollProps}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom }}
            refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} />}
          >
            <BoardNotes boards={boards} />
            {boards.length === 0 && !isLoading ? (
              <EmptyState
                variant="plain"
                icon="desktopcomputer"
                title={gt`No environments connected`}
                detail={gt`Connect to an environment to view and manage its taskboard.`}
                actionLabel={gt`Environments`}
                onAction={props.onOpenEnvironments}
              />
            ) : isLoading ? (
              <View style={{ alignItems: "center", gap: 12, paddingVertical: 48 }}>
                <AppActivityIndicator size="large" />
                <PhoneText size={14} color={colors.textMuted}>
                  {gt`Loading taskboard…`}
                </PhoneText>
              </View>
            ) : boards.every(({ snapshot }) => snapshot === null) ? (
              <NothingHeard boards={boards} onRetry={refresh} />
            ) : (
              <LayoutAnimationConfig key={environmentId ?? "all"} skipEntering skipExiting>
                <TaskSections
                  rows={shown.rows}
                  narrowed={narrowed}
                  folds={query.trim() ? { parked: true, done: true } : view.folds}
                  onFold={(folds) => setView({ ...view, folds })}
                  onClear={() => {
                    closeSearch();
                    setView({ ...view, repo: "" });
                  }}
                  onWrite={writable.length > 0 ? write : undefined}
                  rowProps={(row) => {
                    const thread = threads.get(row.task.currentThreadId.trim());
                    const open = () =>
                      setOpenTask({ environmentId: row.board.environmentId, taskId: row.task.id });
                    return {
                      place: placeOf(row),
                      done: isDone(row),
                      offline: boards.some(({ board, offline }) => offline && board === row.board),
                      launching:
                        actions.launching?.taskId === row.task.id &&
                        actions.launching.environmentId === row.board.environmentId,
                      progress: String(thread?.source.itemCount ?? 0),
                      nowMs,
                      onMark: () => void toggle(row),
                      onOpenDetails: open,
                      onOpenThread: () =>
                        actions.open(row.board, row.task.currentThreadId, thread?.environmentId),
                      onLaunch: () => void actions.launch(row.board, row.task, {}, () => {}),
                    };
                  }}
                />
              </LayoutAnimationConfig>
            )}
          </ScrollView>
        </EnvironmentPager>
      </View>
      {notice ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 12, right: 12, bottom: paddingBottom }}
        >
          <Toast
            message={notice.message}
            tone={notice.failed ? "danger" : "default"}
            {...(notice.closed ? { action: { label: gt`Undo`, onPress: () => void undo() } } : {})}
            dismissMode="swipe"
            onDismiss={dismissNotice}
          />
        </View>
      ) : null}
      <NewTaskSheet
        open={writing}
        draft={shownDraft}
        boards={writable}
        board={target}
        repos={targetRepos}
        submitting={creation.submitting}
        error={
          dropped
            ? gt`The connection dropped. Check whether the task is there before you send it again.`
            : creation.error
        }
        onChange={(next) => {
          creation.clearError();
          setDropped(false);
          setDraft(next);
        }}
        onSubmit={(board) => void submit(board)}
        onClose={() => setWriting(false)}
      />
      {detail && openTask ? (
        <TaskboardDetailModal
          taskId={openTask.taskId}
          closing={openTask.closing === true}
          environmentId={taskboardRoute(detail.board).environmentId}
          targetEnvironmentId={taskboardRoute(detail.board).target.targetEnvironmentId}
          permissions={resolveMobileTaskboardPermissions(detail.board)}
          nowMs={nowMs}
          launchingTaskId={actions.launching?.taskId ?? null}
          onClose={() => setOpenTask(null)}
          onOpenTask={(taskId) =>
            setOpenTask({ environmentId: detail.board.environmentId, taskId })
          }
          onLaunch={(task, events, links) =>
            void actions.launch(detail.board, task, { events, links }, () => setOpenTask(null))
          }
          onNavigateThread={(threadId, environment) => {
            setOpenTask(null);
            actions.open(detail.board, threadId, environment);
          }}
        />
      ) : null}
    </View>
  );
}

/** What the user has to know about the boards below before they read them. */
function BoardNotes(props: { readonly boards: ReadonlyArray<Taskboard> }) {
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const { boards } = props;
  // A machine that says nothing yet has no place among the tasks, so it is named instead.
  const silent = boards.filter(({ offline, snapshot }) => offline && snapshot === null);
  return (
    <>
      {boards.map(({ board, away, offline, result, snapshot }) => {
        if (snapshot === null) return null;
        const { isPeerTarget, isReadOnly } = resolveMobileTaskboardPermissions(board);
        return (
          <View key={board.environmentId} style={{ marginHorizontal: -16 }}>
            {away ? (
              <OfflineBar environmentId={away} />
            ) : offline ? (
              <Notice
                tone="warning"
                message={gt`${{ machine: board.label }} can't be reached. This is what was here before.`}
              />
            ) : result._tag === "Failure" ? (
              <ErrorBanner
                message={`${board.label}: ${formatEnvironmentQueryError(result.cause, m)}`}
              />
            ) : null}
            {isReadOnly ? (
              <Notice
                message={gt`Read-only linked environment. Viewing tasks and timelines only.`}
                icon="info.circle"
              />
            ) : isPeerTarget ? (
              <Notice
                message={gt`Linked environment via ${{ host: board.hostLabel ?? "" }}. Direct connection is required to start threads or delete tasks.`}
                icon="info.circle"
              />
            ) : null}
          </View>
        );
      })}
      {silent.length > 0 && silent.length < boards.length ? (
        <PhoneText size={13} color={colors.textMuted} style={{ marginHorizontal: 6 }}>
          {gt`Not connected, so their tasks are missing here: ${{ machines: silent.map(({ board }) => board.label).join(", ") }}`}
        </PhoneText>
      ) : null}
    </>
  );
}

function NothingHeard(props: {
  readonly boards: ReadonlyArray<Taskboard>;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const failed = props.boards.find(({ offline, result }) => !offline && result._tag === "Failure");
  if (failed?.result._tag === "Failure") {
    return (
      <EmptyState
        variant="plain"
        tone="error"
        title={gt`Could not load taskboard`}
        detail={formatEnvironmentQueryError(failed.result.cause, m)}
        actionLabel={gt`Retry`}
        onAction={props.onRetry}
      />
    );
  }
  const [first] = props.boards;
  if (first?.away) return <OfflinePage environmentId={first.away} />;
  return first ? (
    <EmptyState
      variant="plain"
      tone="error"
      title={gt`${{ machine: first.board.label }} can't be reached`}
      detail={gt`What is here shows up once it is connected.`}
      actionLabel={gt`Retry`}
      onAction={props.onRetry}
    />
  ) : null;
}
