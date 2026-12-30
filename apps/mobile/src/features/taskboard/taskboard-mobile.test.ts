import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  emptyTaskboardLinkSummary,
  type TaskboardSnapshot,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import type { MessageResolver } from "../../i18n/messages";
import {
  indexTaskThreads,
  mergeTaskboardEnvironmentOptions,
  resolveActiveTaskboardEnvironment,
} from "@t3tools/client-runtime/taskboard";
import {
  buildMobileTaskboardSections,
  canTransitionTaskStatus,
  closeTaskInput,
  computeActiveRepoCounts,
  filterAndSortDoneTasks,
  markDoneInput,
  taskboardRevisionConflict,
  taskboardUnsupported,
  mergeTaskboards,
  reconcileTaskboardManualRefresh,
  resolveMobileTaskLiveState,
  resolveMobileTaskRowInteraction,
  resolveMobileTaskRowSummary,
  resolveMobileTaskboardPermissions,
  selectVisibleDirectEnvironments,
  startedTask,
  stepTaskboardEnvironmentOption,
  taskboardAnswered,
  taskboardEnvironmentOptionKey,
  undoMarkDone,
} from "./taskboard-mobile";

const mockResolve = ((raw, vars) => {
  const text = mSource(raw) ?? "";
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ""));
}) as MessageResolver;

function makeTask(overrides: Partial<TaskboardTask> = {}): TaskboardTask {
  return {
    id: 1,
    title: "Implement mobile taskboard",
    description: "Build native screen and modals",
    status: "todo",
    repo: "t3code",
    projectId: "",
    canvasId: null,
    parkReason: "",
    nextStep: "Add quick entry",
    currentThreadId: "",
    currentThreadTitle: "",
    closeSummary: "",
    prUrl: "",
    closeCommit: "",
    closedThreadId: "",
    sortOrder: 100,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T02:00:00.000Z",
    closedAt: null,
    relayCount: 1,
    commitCount: 2,
    linkSummary: emptyTaskboardLinkSummary(),
    ...overrides,
  };
}

describe("taskboard-mobile pure logic", () => {
  it("finds what was begun for a task by its machine and number", () => {
    const mac = EnvironmentId.make("mac");
    const task = { environmentId: mac, id: 7, title: "#7 Water plants" };
    const project = { environmentId: mac, projectId: ProjectId.make("home"), createdAt: "" };
    const drafts = {
      "new-task:other": { project: { ...project, task: { ...task, id: 8 } } },
      "new-task:asked": { project: { ...project, task } },
    };
    expect(startedTask(task, drafts, [])).toMatchObject({
      kind: "draft",
      draftId: "new-task:asked",
    });
    const mini = { ...task, environmentId: EnvironmentId.make("mini") };
    expect(startedTask(mini, drafts, [])).toBeNull();
  });

  it("filters, searches, and sorts done tasks", () => {
    const tasks = [
      makeTask({ id: 3, status: "todo", repo: "web", sortOrder: 200, title: "Web polish" }),
      makeTask({ id: 1, status: "todo", repo: "mobile", sortOrder: 100, title: "Mobile UI" }),
      makeTask({ id: 2, status: "doing", repo: "mobile", sortOrder: 50, title: "Sync atoms" }),
      makeTask({ id: 4, status: "parked", repo: "server", parkReason: "Waiting on schema" }),
      makeTask({
        id: 5,
        status: "done",
        repo: "mobile",
        title: "Shipped auth",
        closeSummary: "Merged PR #12",
        closedAt: "2026-12-10T05:00:00.000Z",
      }),
      makeTask({
        id: 6,
        status: "done",
        repo: "web",
        title: "Old task",
        closedAt: "2026-12-09T05:00:00.000Z",
      }),
    ];

    expect(filterAndSortDoneTasks(tasks).map((task) => task.id)).toEqual([5, 6]);
    expect(filterAndSortDoneTasks(tasks, "PR #12").map((task) => task.id)).toEqual([5]);
  });

  it("resolves permissions and status transition guards for direct, writable peer, and read-only peer", () => {
    const env1 = EnvironmentId.make("env-1");
    const host = EnvironmentId.make("env-host");
    const directPerms = resolveMobileTaskboardPermissions({
      kind: "direct",
      environmentId: env1,
      hostEnvironmentId: undefined,
      hostLabel: undefined,
      label: "Local",
      readOnly: false,
      supportsReorderAndDelete: true,
      access: undefined,
      linkStatus: undefined,
    });
    expect(directPerms.canLaunch).toBe(true);
    expect(directPerms.canDelete).toBe(true);
    expect(canTransitionTaskStatus("todo", "doing", directPerms).allowed).toBe(true);

    const peerWritablePerms = resolveMobileTaskboardPermissions({
      kind: "peer",
      environmentId: env1,
      hostEnvironmentId: host,
      hostLabel: "Host",
      label: "Remote",
      readOnly: false,
      supportsReorderAndDelete: false,
      access: "auto",
      linkStatus: "reachable",
    });
    expect(peerWritablePerms.canCreate).toBe(true);
    expect(peerWritablePerms.canLaunch).toBe(false);
    expect(peerWritablePerms.canDelete).toBe(false);
    expect(canTransitionTaskStatus("todo", "doing", peerWritablePerms).allowed).toBe(false);
    expect(canTransitionTaskStatus("todo", "parked", peerWritablePerms).allowed).toBe(true);
    expect(canTransitionTaskStatus("done", "todo", peerWritablePerms).allowed).toBe(true);

    const peerReadOnlyPerms = resolveMobileTaskboardPermissions({
      kind: "peer",
      environmentId: env1,
      hostEnvironmentId: host,
      hostLabel: "Host",
      label: "Readonly",
      readOnly: true,
      supportsReorderAndDelete: false,
      access: "read-only",
      linkStatus: "reachable",
    });
    expect(peerReadOnlyPerms.isReadOnly).toBe(true);
    expect(peerReadOnlyPerms.canCreate).toBe(false);
    expect(peerReadOnlyPerms.canReopen).toBe(false);
    expect(canTransitionTaskStatus("todo", "done", peerReadOnlyPerms).allowed).toBe(false);
  });

  it("computes active repo counts excluding done tasks", () => {
    const counts = computeActiveRepoCounts([
      makeTask({ id: 1, status: "todo", repo: "team" }),
      makeTask({ id: 2, status: "doing", repo: "team" }),
      makeTask({ id: 3, status: "parked", repo: "gear-guide" }),
      makeTask({ id: 4, status: "todo", repo: "" }),
      makeTask({ id: 5, status: "done", repo: "team" }),
    ]);

    expect(counts.total).toBe(4);
    expect(counts.byRepo.get("team")).toBe(2);
    expect(counts.byRepo.get("gear-guide")).toBe(1);
    expect(counts.byRepo.has("")).toBe(false);
  });

  it("reconciles manual refresh state for live direct subscriptions and peer queries", () => {
    const snap1: TaskboardSnapshot = {
      tasks: [],
      revision: 1,
      counts: { todo: 0, doing: 0, parked: 0, done: 0, active: 0, all: 0 },
      repos: [],
    };
    const snap2: TaskboardSnapshot = { ...snap1, revision: 2 };

    // Live direct subscription starts with waiting:true and settles on next emission or terminal failure.
    const liveBaseline = AsyncResult.success(snap1, { waiting: true });
    const liveRefresh = {
      token: 1,
      kind: "direct" as const,
      envKey: "direct::env-1",
      baseline: liveBaseline,
    };
    expect(
      reconcileTaskboardManualRefresh(liveRefresh, {
        activeEnvKey: "direct::env-1",
        targetKind: "direct",
        directResult: liveBaseline,
        peerIsPending: false,
        peerSuccessResult: null,
        peerError: null,
      }),
    ).toBe(liveRefresh);
    expect(
      reconcileTaskboardManualRefresh(liveRefresh, {
        activeEnvKey: "direct::env-1",
        targetKind: "direct",
        directResult: AsyncResult.success(snap2, { waiting: true }),
        peerIsPending: false,
        peerSuccessResult: null,
        peerError: null,
      }),
    ).toBeNull();
    expect(
      reconcileTaskboardManualRefresh(liveRefresh, {
        activeEnvKey: "direct::env-1",
        targetKind: "direct",
        directResult: AsyncResult.failure(Cause.fail(new Error("dropped"))),
        peerIsPending: false,
        peerSuccessResult: null,
        peerError: null,
      }),
    ).toBeNull();

    // Refreshing from a non-waiting success ignores the synchronous waiting wrapper.
    const settledBaseline = AsyncResult.success(snap1);
    const settledRefresh = {
      token: 2,
      kind: "direct" as const,
      envKey: "direct::env-1",
      baseline: settledBaseline,
    };
    expect(
      reconcileTaskboardManualRefresh(settledRefresh, {
        activeEnvKey: "direct::env-1",
        targetKind: "direct",
        directResult: AsyncResult.waiting(settledBaseline),
        peerIsPending: false,
        peerSuccessResult: null,
        peerError: null,
      }),
    ).toBe(settledRefresh);

    // Refreshing from a failure ignores intermediate waiting failure until settled.
    const failedBaseline = AsyncResult.failure<TaskboardSnapshot, Error>(
      Cause.fail(new Error("offline")),
    );
    const retryRefresh = {
      token: 3,
      kind: "direct" as const,
      envKey: "direct::env-1",
      baseline: failedBaseline,
    };
    expect(
      reconcileTaskboardManualRefresh(retryRefresh, {
        activeEnvKey: "direct::env-1",
        targetKind: "direct",
        directResult: AsyncResult.waiting(failedBaseline),
        peerIsPending: false,
        peerSuccessResult: null,
        peerError: null,
      }),
    ).toBe(retryRefresh);

    // Peer refresh tracks pending -> settled and clears on env switch.
    const peerRefresh = {
      token: 4,
      kind: "peer" as const,
      envKey: "peer:host-1:peer-1",
      sawPending: false,
      startSuccess: AsyncResult.success(snap1),
      startError: null,
    };
    const sawPending = reconcileTaskboardManualRefresh(peerRefresh, {
      activeEnvKey: "peer:host-1:peer-1",
      targetKind: "peer",
      directResult: AsyncResult.initial(),
      peerIsPending: true,
      peerSuccessResult: peerRefresh.startSuccess,
      peerError: null,
    });
    expect(sawPending).toEqual({ ...peerRefresh, sawPending: true });
    expect(
      reconcileTaskboardManualRefresh(sawPending, {
        activeEnvKey: "peer:host-1:peer-1",
        targetKind: "peer",
        directResult: AsyncResult.initial(),
        peerIsPending: false,
        peerSuccessResult: AsyncResult.success(snap2),
        peerError: null,
      }),
    ).toBeNull();
    expect(
      reconcileTaskboardManualRefresh(sawPending, {
        activeEnvKey: "direct::env-1",
        targetKind: "direct",
        directResult: liveBaseline,
        peerIsPending: false,
        peerSuccessResult: null,
        peerError: null,
      }),
    ).toBeNull();
  });

  it("keeps active reconnecting direct environments visible without shadowing explicit peer routes or adding unrequested offline hosts", () => {
    const env1 = EnvironmentId.make("env-1");
    const env2 = EnvironmentId.make("env-2");
    const envOffline = EnvironmentId.make("env-offline");
    const pinnedDirect = {
      kind: "direct" as const,
      environmentId: env1,
      hostEnvironmentId: undefined,
      hostLabel: undefined,
      label: "Mac Studio",
      readOnly: false as const,
      supportsReorderAndDelete: true as const,
      access: undefined,
      linkStatus: undefined,
    };

    const visible = selectVisibleDirectEnvironments({
      directEnvironments: [{ environmentId: env2, label: "MacBook Air" }],
      reconnectingDirectEnvironments: [
        { environmentId: env1, label: "Mac Studio" },
        { environmentId: envOffline, label: "Old PC" },
      ],
      peerHosts: [],
      pinnedTarget: pinnedDirect,
    });
    expect(visible.map((env) => env.environmentId)).toEqual([env2, env1]);

    // Explicit requestedVia peer route must not be shadowed by a reconnecting direct config.
    const explicitPeerVisible = selectVisibleDirectEnvironments({
      directEnvironments: [{ environmentId: env2, label: "MacBook Air" }],
      reconnectingDirectEnvironments: [{ environmentId: env1, label: "Mac Studio" }],
      peerHosts: [{ links: [{ environmentId: env1 }] }],
      requestedEnv: env1,
      requestedVia: env2,
      pinnedTarget: null,
    });
    expect(explicitPeerVisible.map((env) => env.environmentId)).toEqual([env2]);

    // Pinned direct environment stays selected when no explicit env is requested.
    const merged = mergeTaskboardEnvironmentOptions({
      directEnvironments: visible,
      peerHosts: [],
    });
    expect(
      resolveActiveTaskboardEnvironment({
        options: merged,
        defaultEnvironmentId: env2,
        pinnedTarget: pinnedDirect,
        peerListsLoading: false,
      }),
    ).toEqual({
      status: "resolved",
      option: expect.objectContaining({ kind: "direct", environmentId: env1 }),
    });
  });

  const makeShell = (overrides: Partial<EnvironmentThreadShell>): EnvironmentThreadShell =>
    ({
      environmentId: EnvironmentId.make("env-1"),
      id: ThreadId.make("t-1"),
      projectId: ProjectId.make("p-1"),
      title: "Thread",
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      pendingSubagentRequest: null,
      pendingGuestMessageCount: 0,
      pendingBackgroundTasks: [],
      runningSubagentCount: 0,
      latestRun: null,
      runtime: null,
      lastVisitedAt: null,
      source: {},
      ...overrides,
    }) as EnvironmentThreadShell;

  it("prioritizes only unambiguous pending questions and restores board order on resolution", () => {
    const tasks = [
      makeTask({ id: 1, status: "todo", sortOrder: 1 }),
      makeTask({ id: 2, status: "todo", sortOrder: 2, currentThreadId: "t-1" }),
    ];
    const order = (...shells: EnvironmentThreadShell[]) => {
      const index = indexTaskThreads(shells);
      return buildMobileTaskboardSections(tasks, {
        nowMs: 0,
        resolve: mockResolve,
        lookupThreadShell: (id) => index.get(id) ?? null,
      }).todo.map(({ task, live }) => [task.id, live.visualState]);
    };
    const ordinary = [
      [1, "todo"],
      [2, "todo"],
    ];
    const pending = makeShell({ hasPendingUserInput: true });
    expect(order()).toEqual(ordinary);
    expect(order(pending)).toEqual([
      [2, "input"],
      [1, "todo"],
    ]);
    expect(order(makeShell({ hasPendingApprovals: true }))).toEqual([
      [2, "approval"],
      [1, "todo"],
    ]);
    expect(order(makeShell({}))).toEqual(ordinary);
    expect(order(pending, makeShell({ environmentId: EnvironmentId.make("env-2") }))).toEqual(
      ordinary,
    );
  });

  it("derives live task state, keeps grouped counts self-consistent, and handles row interactions", () => {
    const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
    const approvalTask = makeTask({
      id: 1,
      status: "doing",
      currentThreadId: "t-approval",
      updatedAt: "2026-12-22T11:58:00.000Z",
    });
    const staleTask = makeTask({
      id: 2,
      status: "doing",
      updatedAt: "2026-12-18T00:00:00.000Z",
      nextStep: "Wait for device",
    });
    const blockedTask = makeTask({
      id: 3,
      status: "doing",
      updatedAt: "2026-12-22T11:50:00.000Z",
      linkSummary: {
        ...emptyTaskboardLinkSummary(),
        blockedByCount: 1,
        unresolvedBlockerIds: [9],
      },
    });
    const workingTask = makeTask({
      id: 4,
      status: "doing",
      currentThreadId: "t-working",
      updatedAt: "2026-12-22T11:55:00.000Z",
    });
    const reviewTask = makeTask({
      id: 5,
      status: "doing",
      currentThreadId: "t-review",
      updatedAt: "2026-12-22T11:45:00.000Z",
    });
    const fallbackDoingTask = makeTask({
      id: 6,
      status: "doing",
      currentThreadId: "t-missing",
      updatedAt: "2026-12-22T11:30:00.000Z",
    });
    const todoTask = makeTask({ id: 7, status: "todo" });
    const parkedTask = makeTask({ id: 8, status: "parked", parkReason: "Paused" });
    const doneTask = makeTask({ id: 9, status: "done" });

    const shells = new Map<string, EnvironmentThreadShell>([
      ["t-approval", makeShell({ id: ThreadId.make("t-approval"), hasPendingApprovals: true })],
      [
        "t-working",
        makeShell({
          id: ThreadId.make("t-working"),
          runningSubagentCount: 2,
          runtime: {
            status: "running",
            activeRunId: "run-1" as never,
            activityStartedAt: "2026-12-22T11:56:00.000Z",
            providerInstanceId: "codex" as never,
            providerName: null,
            lastError: null,
            lastErrorClass: null,
            lastErrorCode: null,
            usageLimitResetAt: null,
            updatedAt: "2026-12-22T11:59:00.000Z",
          },
        }),
      ],
      [
        "t-review",
        makeShell({
          id: ThreadId.make("t-review"),
          lastVisitedAt: "2026-12-22T11:00:00.000Z",
          latestRun: {
            runId: "run-2" as never,
            status: "completed",
            requestedAt: "2026-12-22T11:40:00.000Z",
            startedAt: "2026-12-22T11:40:00.000Z",
            completedAt: "2026-12-22T11:45:00.000Z",
            assistantMessageId: null,
          },
        }),
      ],
    ]);

    const sections = buildMobileTaskboardSections(
      [
        doneTask,
        parkedTask,
        todoTask,
        fallbackDoingTask,
        reviewTask,
        workingTask,
        blockedTask,
        staleTask,
        approvalTask,
      ],
      {
        nowMs,
        lookupThreadShell: (id) => shells.get(id) ?? null,
        resolve: mockResolve,
      },
    );

    expect(sections.attention.map((entry) => entry.task.id)).toEqual([1, 2, 3]);
    expect(sections.attention.map((entry) => entry.live.visualState)).toEqual([
      "approval",
      "stale",
      "blocked",
    ]);
    expect(sections.doing.map((entry) => entry.task.id)).toEqual([4, 5, 6]);
    expect(sections.doing.map((entry) => entry.live.visualState)).toEqual([
      "working",
      "review",
      "unknown",
    ]);
    expect(sections.doing[0]?.live.elapsedLabel).toBe("4m");
    expect(sections.doing[0]?.live.subagentCount).toBe(2);
    expect(sections.todo.map((entry) => entry.task.id)).toEqual([7]);
    expect(sections.parked.map((entry) => entry.task.id)).toEqual([8]);

    // Strict count self-consistency: all = attention + doing + todo + parked
    expect(sections.counts).toEqual({
      all: 8,
      attention: 3,
      doing: 3,
      todo: 1,
      parked: 1,
    });
    expect(sections.counts.all).toBe(
      sections.counts.attention +
        sections.counts.doing +
        sections.counts.todo +
        sections.counts.parked,
    );

    expect(
      resolveMobileTaskLiveState(fallbackDoingTask, null, nowMs, mockResolve).visualState,
    ).toBe("unknown");
    expect(
      resolveMobileTaskRowSummary(approvalTask, sections.attention[0]!.live, mockResolve),
    ).toEqual({ text: "Waiting for your approval", tone: "warning" });
    expect(
      resolveMobileTaskRowSummary(blockedTask, sections.attention[2]!.live, mockResolve),
    ).toEqual({ text: "Waiting on #9", tone: "warning" });
    expect(resolveMobileTaskRowSummary(parkedTask, sections.parked[0]!.live, mockResolve)).toEqual({
      text: "Parked: Paused",
      tone: "warning",
    });

    // Row click interactions
    expect(
      resolveMobileTaskRowInteraction(approvalTask, { canLaunch: true, isReadOnly: false }),
    ).toEqual({ rowAction: "thread", trailingAction: "details" });
    expect(
      resolveMobileTaskRowInteraction(todoTask, { canLaunch: true, isReadOnly: false }),
    ).toEqual({ rowAction: "detail", trailingAction: "launch" });
    expect(
      resolveMobileTaskRowInteraction(todoTask, { canLaunch: false, isReadOnly: true }),
    ).toEqual({ rowAction: "detail", trailingAction: "none" });
    expect(
      resolveMobileTaskRowInteraction(staleTask, { canLaunch: true, isReadOnly: false }),
    ).toEqual({ rowAction: "detail", trailingAction: "details" });

    // The thread was deleted, so there is only the task left to look at.
    expect(
      resolveMobileTaskRowInteraction(approvalTask, { canLaunch: true, isReadOnly: false }, true),
    ).toEqual({ rowAction: "detail", trailingAction: "details" });

    // Environment swipe stepping wraps cleanly
    const envOptions = mergeTaskboardEnvironmentOptions({
      directEnvironments: [
        { environmentId: EnvironmentId.make("env-1"), label: "Mac mini" },
        { environmentId: EnvironmentId.make("env-2"), label: "MacBook Air" },
      ],
      peerHosts: [],
    });
    const firstKey = taskboardEnvironmentOptionKey(envOptions[0]!);
    expect(stepTaskboardEnvironmentOption(envOptions, firstKey, 1)?.environmentId).toBe("env-2");
    expect(stepTaskboardEnvironmentOption(envOptions, firstKey, -1)?.environmentId).toBe("env-2");
  });

  it("shows the boards of several machines as one and keeps tasks with the same number apart", () => {
    const [mac, mini] = mergeTaskboardEnvironmentOptions({
      directEnvironments: [
        { environmentId: EnvironmentId.make("mac"), label: "Mac" },
        { environmentId: EnvironmentId.make("mini"), label: "Mini" },
      ],
      peerHosts: [],
    });
    const threadId = ThreadId.make("thread-1");
    const waiting = {
      id: threadId,
      environmentId: EnvironmentId.make("mini"),
      runtime: { status: "waiting", activeRunId: "run-1" },
      latestRun: null,
      hasPendingApprovals: true,
      hasPendingUserInput: false,
    } as unknown as EnvironmentThreadShell;
    const merge = (repoFilter: string, searchQuery: string) =>
      mergeTaskboards(
        [
          {
            board: mac!,
            tasks: [
              makeTask({ id: 1, status: "todo", repo: "web" }),
              makeTask({ id: 2, status: "done", closedAt: "2026-12-10T03:00:00.000Z" }),
              makeTask({ id: 3, status: "parked" }),
            ],
          },
          {
            board: mini!,
            tasks: [
              makeTask({ id: 1, status: "doing", currentThreadId: threadId }),
              makeTask({ id: 2, status: "done", closedAt: "2026-12-10T05:00:00.000Z" }),
            ],
          },
        ],
        {
          repoFilter,
          searchQuery,
          nowMs: Date.parse("2026-12-11T00:00:00.000Z"),
          threads: indexTaskThreads([waiting]),
          resolve: mockResolve,
        },
      );
    const keys = (sections: ReturnType<typeof mergeTaskboards>) =>
      Object.fromEntries(
        Object.entries(sections).map(([name, rows]) => [name, rows.map(({ key }) => key)]),
      );
    expect(keys(merge("", ""))).toEqual({
      attention: ["mini:1"],
      doing: [],
      todo: ["mac:1"],
      parked: ["mac:3"],
      done: ["mini:2", "mac:2"],
    });
    expect(keys(merge("web", ""))).toEqual({
      attention: [],
      doing: [],
      todo: ["mac:1"],
      parked: [],
      done: [],
    });
  });

  it("closes a task without losing what it held, and puts it back", () => {
    const task = makeTask({
      status: "parked",
      parkReason: "Waits for the parts",
      closeSummary: "Shipped the first half",
      prUrl: "https://example.com/pull/1",
      closeCommit: "abc1234",
      closedThreadId: "thread-0",
      currentThreadId: " thread-1 ",
    });
    expect(markDoneInput(task, "Marked done")).toEqual({
      id: 1,
      summary: "Shipped the first half",
      prUrl: "https://example.com/pull/1",
      commitSha: "abc1234",
      threadId: "thread-1",
      threadTitle: "",
      expectedCurrentThreadId: "thread-1",
    });
    expect(markDoneInput(makeTask(), "Marked done")).not.toHaveProperty("expectedCurrentThreadId");
    expect(undoMarkDone(task)).toEqual({
      id: 1,
      status: "parked",
      parkReason: "Waits for the parts",
      closeSummary: "Shipped the first half",
      prUrl: "https://example.com/pull/1",
      closeCommit: "abc1234",
      closedThreadId: "thread-0",
    });
  });

  it("ends a pull once a board has news, though a live one never stops waiting", () => {
    const snapshot: TaskboardSnapshot = {
      tasks: [],
      revision: 1,
      counts: { todo: 0, doing: 0, parked: 0, done: 0, active: 0, all: 0 },
      repos: [],
    };
    const before = AsyncResult.success<TaskboardSnapshot, unknown>(snapshot, { waiting: true });
    expect(taskboardAnswered(before, before)).toBe(false);
    expect(
      taskboardAnswered(
        before,
        AsyncResult.success(snapshot, { waiting: true, timestamp: before.timestamp }),
      ),
    ).toBe(false);
    expect(taskboardAnswered(before, AsyncResult.success({ ...snapshot }, { waiting: true }))).toBe(
      true,
    );
    expect(taskboardAnswered(before, AsyncResult.fail("away"))).toBe(true);
  });

  it("recognizes unsupported_remote_operation, Unknown request tag, and revision_conflict", () => {
    expect(
      taskboardUnsupported(
        Cause.fail({ _tag: "TaskboardError", reason: "unsupported_remote_operation" }),
      ),
    ).toBe(true);
    expect(taskboardUnsupported(Cause.fail(new Error("Unknown request tag: taskboard.list")))).toBe(
      true,
    );
    expect(taskboardUnsupported(Cause.fail(new Error("timeout")))).toBe(false);
    expect(taskboardRevisionConflict({ _tag: "TaskboardError", reason: "revision_conflict" })).toBe(
      true,
    );
  });

  it("always includes expectedCurrentThreadId and clientRequestId in closeTaskInput", () => {
    const task = makeTask({
      id: 9,
      status: "doing",
      currentThreadId: " thread-9 ",
      currentThreadTitle: "Work",
    });
    expect(
      closeTaskInput(
        task,
        { summary: "Accepted", prUrl: "", commitSha: "abc123" },
        { clientRequestId: "req-close-9", expectedRevision: 4 },
      ),
    ).toEqual({
      id: 9,
      summary: "Accepted",
      clientRequestId: "req-close-9",
      expectedCurrentThreadId: "thread-9",
      expectedRevision: 4,
      commitSha: "abc123",
      threadId: "thread-9",
      threadTitle: "Work",
    });
    expect(
      closeTaskInput(
        makeTask({ id: 10, status: "done", closedThreadId: "thread-old" }),
        { summary: "Updated receipt", prUrl: "", commitSha: "" },
        { clientRequestId: "req-close-10" },
      ),
    ).toMatchObject({
      id: 10,
      clientRequestId: "req-close-10",
      expectedCurrentThreadId: "",
      threadId: "thread-old",
    });
  });
});
