import { RegistryContext, useAtom } from "@effect/atom-react";
import {
  indexTaskThreads,
  type TaskboardEnvironmentOption,
} from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import {
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  Keyboard,
  ScrollView,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from "react-native";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBar, OfflinePage, TroubleBar } from "../../../components/phone/OfflineBar";
import { PhoneChip } from "../../../components/phone/PhoneChip";
import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { doneHaptic, errorHaptic, usePhoneColors } from "../../../components/phone/phoneTheme";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { Toast } from "../../../components/ui/Toast";
import { useHardwareBack } from "../../../lib/backHandler";
import { useNowMinuteMs } from "../../../lib/clock";
import { quietThreadShellList } from "@t3tools/client-runtime/state/threads";
import { environmentThreadShells } from "../../../state/threads";
import { useAtomValueWhileVisible } from "../../home/home-route-visibility";
import { ThreadProgress } from "../../home/phone/ThreadProgress";
import { formatEnvironmentQueryError } from "../../../state/query";
import { EnvironmentPager } from "../../home/phone/EnvironmentPager";
import { EnvironmentStrip, type StripEnvironment } from "../../home/phone/EnvironmentStrip";
import { PhoneHeader } from "../../home/phone/PhoneHeader";
import { useHeldWhileTouched } from "../../home/phone/useHeldWhileTouched";
import { useFabScroll } from "../../home/FabScrollContext";
import {
  matchesTaskDraft,
  newTaskDraftAtom,
  newTaskSubmissionAtom,
  useForgetTaskEdits,
  visitedTask,
  type BoardVisit,
  type BoardVisitProps,
} from "../boardVisit";
import {
  askedTaskBoard,
  computeActiveRepoCounts,
  mergeTaskboards,
  newTaskTarget,
  resolveMobileTaskboardPermissions,
  taskboardRoute,
  taskboardUnsupported,
} from "../taskboard-mobile";
import { TaskboardDetailModal } from "../TaskboardDetailModal";
import { useCreateTask } from "../useCreateTask";
import { useTaskThreads } from "../useTaskThreads";
import { NewTaskSheet } from "./NewTaskSheet";
import { TaskSections, type TaskFolds } from "./TaskSections";
import { useMarkDone } from "./useMarkDone";
import { useBoardSnapshot, useTaskboards, type Taskboard } from "./useTaskboards";
import { useTaskPlace } from "./useTaskPlace";

/** How the board was left, for the next time it opens. */
const viewAtom = Atom.make<{ readonly repo: string; readonly folds: TaskFolds }>({
  repo: "",
  folds: { parked: false, done: false },
}).pipe(Atom.keepAlive, Atom.withLabel("mobile-taskboard:phone-view"));

/** Monotonic across mounts so an unmounted submission cannot collide with a new one. */
let nextSubmissionId = 0;

/** In-memory scroll offset per non-search view, bounded so tab switches restore position without retaining queries. */
const MAX_SCROLL_OFFSETS = 24;
const scrollOffsets = new Map<string, number>();

function writeScrollOffset(key: string, offset: number): void {
  if (offset <= 0) {
    scrollOffsets.delete(key);
    return;
  }
  scrollOffsets.delete(key);
  scrollOffsets.set(key, offset);
  if (scrollOffsets.size > MAX_SCROLL_OFFSETS) {
    const oldest = scrollOffsets.keys().next().value;
    if (oldest !== undefined) scrollOffsets.delete(oldest);
  }
}

const boardShells = quietThreadShellList(environmentThreadShells.threadShellsAtom);

export interface PhoneTaskboardProps extends BoardVisitProps {
  readonly visible: boolean;
  /** The user's own machines, and the one chosen among them; null for all of them. */
  readonly environments: ReadonlyArray<StripEnvironment>;
  readonly environmentId: EnvironmentId | null;
  readonly attentionEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  /** The task that opens along with its board; no machine means the only one there is. */
  readonly asked?: {
    readonly environmentId: EnvironmentId | null;
    readonly taskId: number;
  } | null;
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
  const nowMs = useNowMinuteMs(props.visible);
  const onFabScroll = useFabScroll();
  const paddingBottom = props.paddingBottom ?? insets.bottom + 24;

  /** A machine of another user account or host, which only this page can choose. */
  const [linked, setLinked] = useState<EnvironmentId | null>(null);
  const {
    boards,
    environmentId,
    heardThreads,
    isLoading,
    isRefreshing,
    isSettled,
    reached,
    refresh,
    strip,
  } = useTaskboards(props.environments, linked ?? props.environmentId);
  const [view, setView] = useAtom(viewAtom);
  const { visit, onVisit } = props;
  const { query } = visit;
  const [askedTask, setAskedTask] = useState<BoardVisit["task"]>(null);
  const openTask = visit.arrived ? visit.task : askedTask;
  const setQuery = (query: string) => onVisit({ query });
  const [searching, setSearching] = useState(query !== "");
  const searchInput = useRef<TextInputInstance>(null);
  const closeSearch = () => {
    setQuery("");
    setSearching(false);
    Keyboard.dismiss();
  };
  useHardwareBack(searching || props.onBack !== undefined, () => {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else if (searching) closeSearch();
    else props.onBack?.();
    return true;
  });

  const shells = useAtomValueWhileVisible(boardShells, props.visible);
  const threads = useMemo(() => indexTaskThreads(shells), [shells]);
  const placeOf = useTaskPlace(environmentId, props.environments, threads);
  const repos = [...new Set(boards.flatMap(({ snapshot }) => snapshot?.repos ?? []))];
  const repo = repos.includes(view.repo) ? view.repo : "";
  const foldsLocked = query.trim() !== "";
  const scrollKey = `${environmentId ?? "all"}:${repo}`;
  const boardsReady = !isLoading && boards.some(({ snapshot }) => snapshot !== null);
  const scrollMetrics = useRef({ viewportHeight: 0, contentHeight: 0 });
  const pendingRestore = useRef<{
    readonly key: string;
    readonly y: number;
    readonly afterSearchHeight?: number;
  } | null>(null);
  const appliedScrollKeyRef = useRef<string | null>(null);
  const wasSearchingRef = useRef(foldsLocked);
  const searchContentHeightRef = useRef<number | null>(null);
  const tryRestoreScroll = () => {
    const pending = pendingRestore.current;
    if (foldsLocked || !pending || pending.key !== scrollKey || !boardsReady) return;
    if (pending.y === 0) {
      pendingRestore.current = null;
      scroller.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const { viewportHeight, contentHeight } = scrollMetrics.current;
    const maxY = contentHeight - viewportHeight;
    if (viewportHeight <= 0 || maxY <= 0) return;
    // Keep the saved target until the full list relayout changes the stale search height.
    if (
      pending.afterSearchHeight !== undefined &&
      contentHeight === pending.afterSearchHeight &&
      pending.y > maxY
    ) {
      return;
    }
    const y = Math.min(pending.y, maxY);
    pendingRestore.current = null;
    scroller.current?.scrollTo({ y, animated: false });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore or reset the native scroll position whenever the active board view key changes
  useEffect(() => {
    if (foldsLocked) {
      if (!wasSearchingRef.current)
        searchContentHeightRef.current = scrollMetrics.current.contentHeight;
      wasSearchingRef.current = true;
      appliedScrollKeyRef.current = null;
      pendingRestore.current = null;
      return;
    }
    const exitedSearch = wasSearchingRef.current;
    const afterSearchHeight = exitedSearch ? searchContentHeightRef.current : undefined;
    wasSearchingRef.current = false;
    searchContentHeightRef.current = null;
    const previousKey = appliedScrollKeyRef.current;
    if (previousKey !== scrollKey) {
      appliedScrollKeyRef.current = scrollKey;
      const saved = scrollOffsets.get(scrollKey) ?? 0;
      if (saved > 0) {
        pendingRestore.current = {
          key: scrollKey,
          y: saved,
          ...(afterSearchHeight !== undefined && afterSearchHeight !== null
            ? { afterSearchHeight }
            : {}),
        };
      } else if (previousKey !== null || exitedSearch) {
        // Switching to an uncached view or exiting search must not keep the previous scroll offset.
        pendingRestore.current = { key: scrollKey, y: 0 };
      } else {
        pendingRestore.current = null;
      }
    }
    const pending = pendingRestore.current;
    if (!pending || pending.key !== scrollKey || !boardsReady) return;
    if (pending.y === 0) {
      pendingRestore.current = null;
      scroller.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const { viewportHeight, contentHeight } = scrollMetrics.current;
    const maxY = contentHeight - viewportHeight;
    if (viewportHeight <= 0 || maxY <= 0) return;
    if (
      pending.afterSearchHeight !== undefined &&
      contentHeight === pending.afterSearchHeight &&
      pending.y > maxY
    ) {
      return;
    }
    const y = Math.min(pending.y, maxY);
    pendingRestore.current = null;
    scroller.current?.scrollTo({ y, animated: false });
  }, [boardsReady, foldsLocked, scrollKey]);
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
    () => ({
      toTop: () => {
        pendingRestore.current = null;
        if (!foldsLocked) writeScrollOffset(scrollKey, 0);
        scroller.current?.scrollTo({ y: 0, animated: true });
      },
    }),
    [foldsLocked, scrollKey],
  );

  const registry = useContext(RegistryContext);
  const actions = useTaskThreads();
  const creation = useCreateTask();
  const mountedRef = useRef(true);
  const sheetOpenRef = useRef(visit.writing);
  const sheetSessionRef = useRef(0);
  const [sheetSession, setSheetSession] = useState(0);
  const [activeSubmitSession, setActiveSubmitSession] = useState<number | null>(null);
  const activeSubmitRef = useRef<{
    readonly id: number;
    readonly session: number;
    readonly line: string;
    readonly boardId: EnvironmentId;
    readonly draftRepo: string;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track mount and open state so detached task completions never mutate unmounted UI
  useLayoutEffect(() => {
    mountedRef.current = true;
    sheetOpenRef.current = visit.writing;
    return () => {
      mountedRef.current = false;
    };
  }, [visit.writing]);
  const setWriting = (writing: boolean) => onVisit({ writing });
  const closeWriting = () => {
    sheetOpenRef.current = false;
    sheetSessionRef.current += 1;
    setSheetSession(sheetSessionRef.current);
    setWriting(false);
  };
  const [dropped, setDropped] = useState(false);
  const [draft, setDraft] = useAtom(newTaskDraftAtom);
  const [submission] = useAtom(newTaskSubmissionAtom);
  const matchesActiveSubmission = submission !== null && matchesTaskDraft(draft, submission);
  const isSubmitting = creation.submitting || matchesActiveSubmission;
  const sameSessionSubmitting =
    isSubmitting && activeSubmitSession !== null && activeSubmitSession === sheetSession;
  const forgetEdits = useForgetTaskEdits();
  const showTask = (board: TaskboardEnvironmentOption, taskId: number, closing = false) =>
    onVisit({ arrived: true, task: { ...visitedTask(board, taskId), closing } });
  const closeTask = () => {
    forgetEdits();
    onVisit({ arrived: true, task: null });
  };
  const { dismissNotice, isDone, notice, toggle, undo } = useMarkDone({
    latest: taskOf,
    onClose: ({ board, task }) => showTask(board, task.id, true),
  });
  const shownNotice = notice?.closed && taskOf(notice.closed.row.key) === undefined ? null : notice;
  const changeEnvironment = (next: EnvironmentId | null) => {
    if (notice?.closed && next !== null && notice.closed.row.board.environmentId !== next) {
      dismissNotice();
    }
    const own = next === null || props.environments.some((item) => item.environmentId === next);
    setLinked(own ? null : next);
    if (own) props.onEnvironmentChange(next);
  };
  const [asked, setAsked] = useState((!visit.arrived && props.asked) || null);
  const [missing, setMissing] = useState<number | null>(null);
  const askedBoard = asked ? askedTaskBoard(reached, asked.environmentId)?.board : undefined;
  if (asked !== null && (askedBoard || isSettled)) {
    setAsked(null);
    if (askedBoard) setAskedTask(visitedTask(askedBoard, asked.taskId));
    else setMissing(asked.taskId);
  }
  const detail = openTask
    ? reached.find(({ board }) => board.environmentId === openTask.environmentId)
    : undefined;

  const target = newTaskTarget(reached, draft.board);
  const writable = reached.flatMap(({ board, offline }) =>
    board.environmentId === target?.board.environmentId ||
    (!offline && resolveMobileTaskboardPermissions(board).canCreate)
      ? [board]
      : [],
  );
  const shownBoardOf = (item: TaskboardEnvironmentOption) =>
    boards.find(({ board }) => board.environmentId === item.environmentId);
  const inSight = writable.find((item) => shownBoardOf(item) !== undefined);
  // Its machine need not be the one on the page. A tag is dropped only once that one is known to
  // lack it.
  const targetRepos =
    useBoardSnapshot(target?.board ?? null)?.repos ?? (draft.repo === "" ? [] : [draft.repo]);
  const shownDraft = targetRepos.includes(draft.repo) ? draft : { ...draft, repo: "" };
  const write = () => {
    if (!visit.writing) {
      sheetOpenRef.current = true;
      sheetSessionRef.current += 1;
      setSheetSession(sheetSessionRef.current);
    }
    // A machine is only picked for a task that has no words yet.
    if (draft.line === "" || draft.board === null) {
      const has = inSight && shownBoardOf(inSight)?.snapshot?.repos.includes(repo);
      setDraft({ ...draft, board: inSight ?? null, repo: has ? repo : "" });
    }
    setWriting(true);
  };
  const submit = async (board: TaskboardEnvironmentOption) => {
    const currentDraft = registry.get(newTaskDraftAtom);
    const currentSubmission = registry.get(newTaskSubmissionAtom);
    // Read live refs and atoms so rapid taps in one render batch cannot pass a stale isSubmitting check.
    if (
      activeSubmitRef.current !== null ||
      (currentSubmission !== null && matchesTaskDraft(currentDraft, currentSubmission))
    ) {
      return;
    }
    const callSession = sheetSessionRef.current;
    const effectiveRepo = targetRepos.includes(currentDraft.repo) ? currentDraft.repo : "";
    let submitted: {
      readonly id: number;
      readonly session: number;
      readonly line: string;
      readonly boardId: EnvironmentId;
      readonly draftRepo: string;
    } | null = null;
    let settled = false;
    const settle = (outcome: "created" | "failed" | "interrupted") => {
      if (settled) return;
      settled = true;
      const finished = submitted;
      if (finished === null) {
        if (!mountedRef.current) return;
        const stillSameSession = sheetOpenRef.current && sheetSessionRef.current === callSession;
        if (stillSameSession && outcome !== "created") {
          errorHaptic();
          setDropped(outcome === "interrupted");
        }
        return;
      }
      const latestSubmission = registry.get(newTaskSubmissionAtom);
      const stillTracked = latestSubmission?.id === finished.id;
      if (stillTracked) {
        registry.set(newTaskSubmissionAtom, null);
        if (outcome === "created") {
          // Always clear an untouched draft so reopening or returning from another tab won't duplicate it.
          registry.update(newTaskDraftAtom, (now) =>
            matchesTaskDraft(now, finished) ? { ...now, line: "" } : now,
          );
        }
      }
      if (activeSubmitRef.current?.id !== finished.id) return;
      activeSubmitRef.current = null;
      if (!mountedRef.current) return;
      setActiveSubmitSession((current) => (current === finished.session ? null : current));
      const stillSameSession = sheetOpenRef.current && sheetSessionRef.current === finished.session;
      if (outcome === "created") {
        if (stillSameSession) {
          doneHaptic();
          closeWriting();
        }
        return;
      }
      // Never bounce a closed form back open or overwrite a reopened draft with an old error.
      if (!stillSameSession) return;
      errorHaptic();
      setDropped(outcome === "interrupted");
    };
    const outcome = await creation.create(board, currentDraft.line, effectiveRepo, {
      onStart: () => {
        sheetOpenRef.current = true;
        const id = nextSubmissionId + 1;
        nextSubmissionId = id;
        const started = {
          id,
          session: callSession,
          line: currentDraft.line,
          boardId: board.environmentId,
          draftRepo: currentDraft.repo,
        };
        submitted = started;
        activeSubmitRef.current = started;
        setActiveSubmitSession(started.session);
        registry.set(newTaskSubmissionAtom, {
          id,
          boardId: started.boardId,
          line: started.line,
          draftRepo: started.draftRepo,
        });
        setDropped(false);
      },
      onSettled: settle,
    });
    if (outcome !== "stale") settle(outcome);
  };

  const narrowed = foldsLocked || repo !== "";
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
          inSight || draft.line !== "" ? (
            <PhoneIconButton
              variant="tonal"
              icon="plus"
              accessibilityLabel={gt`Write down a task`}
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
              label={name}
              tail={String(repoCounts.get(name) ?? 0)}
              selected={name === repo}
              trailingIcon={name === repo ? "xmark" : undefined}
              onPress={() => {
                const nextRepo = name === repo ? "" : name;
                const nextKey = `${environmentId ?? "all"}:${nextRepo}`;
                pendingRestore.current = null;
                appliedScrollKeyRef.current = nextKey;
                writeScrollOffset(nextKey, 0);
                setView((now) => ({ ...now, repo: nextRepo }));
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
            onLayout={(event) => {
              scrollMetrics.current.viewportHeight = event.nativeEvent.layout.height;
              tryRestoreScroll();
            }}
            onContentSizeChange={(_, height) => {
              scrollMetrics.current.contentHeight = height;
              if (foldsLocked) searchContentHeightRef.current = height;
              tryRestoreScroll();
            }}
            onScrollBeginDrag={() => {
              pendingRestore.current = null;
              held.scrollProps?.onScrollBeginDrag?.();
            }}
            onScroll={(event) => {
              held.scrollProps?.onScroll?.();
              onFabScroll?.(event);
              if (!foldsLocked && pendingRestore.current === null) {
                writeScrollOffset(scrollKey, event.nativeEvent.contentOffset.y);
              }
            }}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom }}
            refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} />}
          >
            {missing !== null ? (
              <View style={{ marginHorizontal: -16 }}>
                <TroubleBar
                  text={gt`Task #${{ id: missing }} is on a machine that is not connected to this phone, so it can't be shown.`}
                  action={{
                    label: gt`OK`,
                    onPress: () => {
                      setMissing(null);
                      onVisit({ arrived: true });
                    },
                  }}
                />
              </View>
            ) : null}
            <BoardNotes boards={isLoading ? [] : boards} onRetry={refresh} />
            {boards.length === 0 && !isLoading ? (
              <EmptyState
                variant="plain"
                icon="desktopcomputer"
                title={gt`No machine yet`}
                detail={gt`Connect a machine to see and manage its tasks.`}
                actionLabel={gt`All machines`}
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
              boards.length === 1 ? (
                <NothingHeard board={boards[0]!} onRetry={refresh} />
              ) : null
            ) : (
              <LayoutAnimationConfig key={environmentId ?? "all"} skipEntering skipExiting>
                <TaskSections
                  rows={shown.rows}
                  narrowed={narrowed}
                  folds={foldsLocked ? { parked: true, done: true } : view.folds}
                  foldsLocked={foldsLocked}
                  onFold={(folds) => {
                    if (!foldsLocked) setView((now) => ({ ...now, folds }));
                  }}
                  onClear={() => {
                    closeSearch();
                    setView((now) => ({ ...now, repo: "" }));
                  }}
                  onWrite={inSight ? write : undefined}
                  rowProps={(row) => {
                    const thread = threads.get(row.task.currentThreadId.trim());
                    const { board, task } = row;
                    const open = () => showTask(board, task.id);
                    return {
                      place: placeOf(row),
                      done: isDone(row),
                      offline: boards.some(({ board, offline }) => offline && board === row.board),
                      launching:
                        actions.launching?.taskId === row.task.id &&
                        actions.launching.environmentId === row.board.environmentId,
                      threadGone:
                        board.kind === "direct" &&
                        heardThreads.has(board.environmentId) &&
                        !threads.has(task.currentThreadId.trim()),
                      progress: thread ? (
                        <ThreadProgress visible={props.visible} thread={thread} />
                      ) : null,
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
      {shownNotice ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 12, right: 12, bottom: paddingBottom }}
        >
          <Toast
            message={shownNotice.message}
            tone={shownNotice.failed ? "danger" : "default"}
            {...(shownNotice.closed
              ? { action: { label: gt`Undo`, onPress: () => void undo() } }
              : {})}
            dismissMode="swipe"
            onDismiss={dismissNotice}
          />
        </View>
      ) : null}
      <NewTaskSheet
        open={visit.writing}
        draft={shownDraft}
        boards={writable}
        target={target}
        repos={targetRepos}
        submitting={isSubmitting}
        locked={sameSessionSubmitting}
        error={
          dropped
            ? gt`The connection dropped. Check whether the task is there before you send it again.`
            : creation.error
        }
        onChange={(next) => {
          const currentDraft = registry.get(newTaskDraftAtom);
          const currentSubmission = registry.get(newTaskSubmissionAtom);
          const changed =
            next.line !== currentDraft.line ||
            next.repo !== currentDraft.repo ||
            (next.board?.environmentId ?? null) !== (currentDraft.board?.environmentId ?? null);
          const active = activeSubmitRef.current;
          const liveSameSession = active !== null && active.session === sheetSessionRef.current;
          if (!changed || liveSameSession) return;
          const liveMatchesSubmission =
            currentSubmission !== null && matchesTaskDraft(currentDraft, currentSubmission);
          if (active !== null || liveMatchesSubmission || creation.submitting) {
            activeSubmitRef.current = null;
            setActiveSubmitSession(null);
            registry.set(newTaskSubmissionAtom, null);
            creation.forget();
          }
          creation.clearError();
          setDropped(false);
          setDraft(next);
        }}
        onSubmit={(board) => void submit(board)}
        onClose={closeWriting}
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
          onClose={closeTask}
          onOpenTask={(taskId) => showTask(detail.board, taskId)}
          onLaunch={(task, events, links) =>
            void actions.launch(detail.board, task, { events, links }, closeTask)
          }
          onNavigateThread={(threadId, environment, linkedLabel) => {
            closeTask();
            actions.open(detail.board, threadId, environment, linkedLabel);
          }}
        />
      ) : null}
    </View>
  );
}

/** What the user has to know about the boards below before they read them. */
function BoardNotes(props: {
  readonly boards: ReadonlyArray<Taskboard>;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { boards } = props;
  const retry = { label: gt`Retry`, onPress: props.onRetry };
  return (
    <>
      {boards.map((item) => {
        const { board, away, offline, result, snapshot } = item;
        const machine = board.label;
        // The one board of the page says so in the place of its tasks.
        if (snapshot === null && boards.length === 1) return null;
        const { isPeerTarget, isReadOnly } = resolveMobileTaskboardPermissions(board);
        const unheard = snapshot === null;
        return (
          <View key={board.environmentId} style={{ marginHorizontal: -16 }}>
            {away ? (
              <OfflineBar environmentId={away} missing={unheard} />
            ) : offline ? (
              <TroubleBar
                text={
                  unheard
                    ? gt`${{ machine }} can't be reached, so what is on it is missing here.`
                    : gt`${{ machine }} can't be reached. This is what was here before.`
                }
                action={retry}
              />
            ) : result._tag === "Failure" ? (
              <TroubleBar
                text={
                  taskboardUnsupported(result.cause)
                    ? gt`${{ machine }} runs a version of T3 Code without tasks. Update it to see them here.`
                    : gt`The tasks of ${{ machine }} could not be loaded: ${{ reason: formatEnvironmentQueryError(result.cause, m) }}`
                }
                action={retry}
              />
            ) : unheard ? (
              <TroubleBar text={gt`Still loading the tasks of ${{ machine }}…`} />
            ) : null}
            {unheard ? null : isReadOnly ? (
              <Notice
                message={gt`Read-only linked machine. You can look at tasks and timelines only.`}
                icon="info.circle"
              />
            ) : isPeerTarget ? (
              <Notice
                message={gt`Linked machine via ${{ host: board.hostLabel ?? "" }}. Direct connection is required to start threads or delete tasks.`}
                icon="info.circle"
              />
            ) : null}
          </View>
        );
      })}
    </>
  );
}

/** The page of one machine that has not told its tasks. */
function NothingHeard(props: { readonly board: Taskboard; readonly onRetry: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { away, board, offline, result } = props.board;
  if (away) return <OfflinePage environmentId={away} />;
  const machine = board.label;
  const failed = !offline && result._tag === "Failure" ? result.cause : null;
  return (
    <EmptyState
      variant="plain"
      tone="error"
      title={failed ? gt`Could not load taskboard` : gt`${{ machine }} can't be reached`}
      detail={
        !failed
          ? gt`What is here shows up once it is connected.`
          : taskboardUnsupported(failed)
            ? gt`${{ machine }} runs a version of T3 Code without tasks. Update it to see them here.`
            : formatEnvironmentQueryError(failed, m)
      }
      actionLabel={gt`Retry`}
      onAction={props.onRetry}
    />
  );
}
