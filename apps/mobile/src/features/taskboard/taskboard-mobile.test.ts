import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  emptyTaskboardLinkSummary,
  type TaskboardEvent,
  type TaskboardSnapshot,
  type TaskboardTask,
} from "@t3tools/contracts/taskboard";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import type { MessageResolver } from "../../i18n/messages";
import {
  buildMobileTaskboardSections,
  buildTaskRelayPrompt,
  buildTaskThreadTitle,
  canTransitionTaskStatus,
  computeActiveRepoCounts,
  computeTaskboardSummary,
  countActiveTasksByStatus,
  filterAndSortDoneTasks,
  filterAndSortMobileTasks,
  formatTaskRelativeTime,
  isSafeHttpUrl,
  isStaleDoingTask,
  matchTaskForThread,
  matchTasksForThread,
  mergeTaskboardEnvironmentOptions,
  parseQuickEntryInput,
  projectTaskTimeline,
  reconcileTaskboardManualRefresh,
  resolveActiveTaskboardEnvironment,
  resolveCloseCommitDefault,
  resolveClosePrUrlDefaults,
  resolveMobileTaskLiveState,
  resolveMobileTaskRowInteraction,
  resolveMobileTaskRowSummary,
  resolveMobileTaskboardPermissions,
  resolveTargetProjectForTask,
  selectVisibleDirectEnvironments,
  stepTaskboardEnvironmentOption,
  taskboardEnvironmentOptionKey,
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

function makeEvent(overrides: Partial<TaskboardEvent> = {}): TaskboardEvent {
  return {
    id: 1,
    taskId: 1,
    kind: "created",
    actor: "user",
    threadId: "",
    threadTitle: "",
    envId: "",
    repo: "",
    commitSha: "",
    prUrl: "",
    message: "",
    signal: null,
    createdAt: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

describe("taskboard-mobile pure logic", () => {
  it("parses @repo and #repo quick entry and rejects empty titles", () => {
    expect(parseQuickEntryInput("  @t3code  Fix mobile header  ")).toEqual({
      ok: true,
      repo: "t3code",
      title: "Fix mobile header",
    });
    expect(parseQuickEntryInput("  #social-ops  Audit pinned comments  ")).toEqual({
      ok: true,
      repo: "social-ops",
      title: "Audit pinned comments",
    });
    expect(parseQuickEntryInput("Plain task", "fallback-repo")).toEqual({
      ok: true,
      repo: "fallback-repo",
      title: "Plain task",
    });
    expect(parseQuickEntryInput("   ")).toEqual({ ok: false });
    expect(parseQuickEntryInput("@t3code")).toEqual({ ok: false });
    expect(parseQuickEntryInput("#t3code")).toEqual({ ok: false });
  });

  it("filters, searches, counts, and sorts active & done tasks", () => {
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

    expect(filterAndSortMobileTasks(tasks, { status: "todo" }).map((task) => task.id)).toEqual([
      1, 3,
    ]);
    expect(
      filterAndSortMobileTasks(tasks, { status: "todo", repoFilter: "mobile" }).map(
        (task) => task.id,
      ),
    ).toEqual([1]);
    expect(
      filterAndSortMobileTasks(tasks, { status: "doing", searchQuery: "#2" }).map(
        (task) => task.id,
      ),
    ).toEqual([2]);
    expect(countActiveTasksByStatus(tasks, { repoFilter: "mobile" })).toEqual({
      todo: 1,
      doing: 1,
      parked: 0,
    });
    expect(filterAndSortDoneTasks(tasks).map((task) => task.id)).toEqual([5, 6]);
    expect(filterAndSortDoneTasks(tasks, "PR #12").map((task) => task.id)).toEqual([5]);
  });

  it("computes summary metrics accurately", () => {
    const empty = computeTaskboardSummary([]);
    expect(empty.total).toBe(0);
    expect(empty.completionRate).toBe(0);

    const summary = computeTaskboardSummary([
      makeTask({ id: 1, status: "done", relayCount: 2, commitCount: 3 }),
      makeTask({ id: 2, status: "doing", relayCount: 1, commitCount: 1 }),
      makeTask({ id: 3, status: "todo", relayCount: 0, commitCount: 0 }),
      makeTask({ id: 4, status: "parked", relayCount: 1, commitCount: 0 }),
    ]);
    expect(summary).toMatchObject({
      total: 4,
      todo: 1,
      doing: 1,
      parked: 1,
      done: 1,
      active: 3,
      completionRate: 25,
      totalRelays: 4,
      totalCommits: 4,
      donePct: 25,
      doingPct: 25,
      todoPct: 25,
      parkedPct: 25,
    });
  });

  it("merges direct and peer link environments, preferring direct and healthiest peers", () => {
    const envLocal = EnvironmentId.make("env-local");
    const envPeer = EnvironmentId.make("env-peer");
    const envHostA = EnvironmentId.make("env-host-a");
    const envHostB = EnvironmentId.make("env-host-b");

    const options = mergeTaskboardEnvironmentOptions({
      directEnvironments: [{ environmentId: envLocal, label: "MacBook" }],
      peerHosts: [
        {
          hostEnvironmentId: envHostA,
          hostLabel: "Host A",
          links: [
            {
              environmentId: envLocal,
              label: "MacBook Duplicate",
              access: "full-access",
              status: "reachable",
            },
            {
              environmentId: envPeer,
              label: "GPU Box",
              access: "read-only",
              status: "unreachable",
            },
          ],
        },
        {
          hostEnvironmentId: envHostB,
          hostLabel: "Host B",
          links: [
            { environmentId: envPeer, label: "GPU Box", access: "auto", status: "reachable" },
          ],
        },
      ],
    });

    expect(options).toHaveLength(2);
    expect(options[0]).toMatchObject({ kind: "direct", environmentId: envLocal, readOnly: false });
    expect(options[1]).toMatchObject({
      kind: "peer",
      environmentId: envPeer,
      hostEnvironmentId: envHostB,
      readOnly: false,
      supportsEditAndDelete: false,
    });

    expect(
      resolveActiveTaskboardEnvironment({
        options: [options[0]!],
        requestedEnv: envPeer,
        defaultEnvironmentId: envLocal,
        peerListsLoading: true,
      }),
    ).toEqual({ status: "resolving", option: null });

    expect(
      resolveActiveTaskboardEnvironment({
        options,
        requestedEnv: envPeer,
        defaultEnvironmentId: envLocal,
        peerListsLoading: false,
      }),
    ).toEqual({ status: "resolved", option: options[1]! });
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
      supportsEditAndDelete: true,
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
      supportsEditAndDelete: false,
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
      supportsEditAndDelete: false,
      access: "read-only",
      linkStatus: "reachable",
    });
    expect(peerReadOnlyPerms.isReadOnly).toBe(true);
    expect(peerReadOnlyPerms.canCreate).toBe(false);
    expect(peerReadOnlyPerms.canReopen).toBe(false);
    expect(canTransitionTaskStatus("todo", "done", peerReadOnlyPerms).allowed).toBe(false);
  });

  it("projects relay timeline, formats prompts, resolves projects, and formats relative time", () => {
    const task = makeTask({
      id: 42,
      title: "Fix sync lag",
      repo: "t3code",
      description: "Reconcile snapshots cleanly",
      nextStep: "Run integration tests",
      currentThreadId: "thread-2",
      currentThreadTitle: "Relay #2",
    });
    const events: TaskboardEvent[] = [
      makeEvent({ id: 1, kind: "created" }),
      makeEvent({
        id: 2,
        kind: "claim",
        threadId: "thread-1",
        threadTitle: "Init",
        envId: "env-1",
      }),
      makeEvent({
        id: 3,
        kind: "commit",
        commitSha: "abcdef1234567",
        message: "Added batching",
      }),
      makeEvent({
        id: 4,
        kind: "handoff",
        threadId: "thread-2",
        threadTitle: "Old title",
        envId: "env-1",
      }),
    ];
    const timeline = projectTaskTimeline(task, events);
    expect(timeline.roundByEventId.get(2)).toBe(1);
    expect(timeline.roundByEventId.get(4)).toBe(2);
    expect(timeline.relays).toHaveLength(2);
    expect(timeline.relays[1]?.threadTitle).toBe("Relay #2");

    expect(buildTaskThreadTitle(task)).toBe("#42 Fix sync lag");
    const prompt = buildTaskRelayPrompt(task, events);
    expect(prompt).toContain("Task #42: Fix sync lag");
    expect(prompt).toContain("Next step: Run integration tests");
    expect(prompt).toContain("commit [abcdef1]: Added batching");

    const envId = EnvironmentId.make("env-1");
    const projects: EnvironmentProject[] = [
      {
        id: ProjectId.make("proj-1"),
        environmentId: envId,
        title: "T3 Code",
        workspaceRoot: "/Users/dev/t3code",
        repositoryIdentity: {
          provider: "github",
          owner: "t3tools",
          name: "t3code",
          displayName: "t3tools/t3code",
        },
        scripts: [],
        isScratch: false,
      } as unknown as EnvironmentProject,
    ];
    expect(resolveTargetProjectForTask(task, projects, envId)?.id).toBe("proj-1");

    expect(isSafeHttpUrl("https://github.com/org/repo/pull/1")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);

    const now = Date.parse("2026-12-10T06:00:00.000Z");
    expect(
      isStaleDoingTask(makeTask({ status: "doing", updatedAt: "2026-12-01T00:00:00.000Z" }), now),
    ).toBe(true);
    expect(
      isStaleDoingTask(makeTask({ status: "todo", updatedAt: "2026-12-01T00:00:00.000Z" }), now),
    ).toBe(false);
    expect(formatTaskRelativeTime("2026-12-10T05:59:30.000Z", now, mockResolve)).toBe("just now");
    expect(formatTaskRelativeTime("2026-12-10T05:50:00.000Z", now, mockResolve)).toBe("10m ago");
    expect(formatTaskRelativeTime("2026-12-10T03:00:00.000Z", now, mockResolve)).toBe("3h ago");
    expect(formatTaskRelativeTime("2026-12-08T06:00:00.000Z", now, mockResolve)).toBe("2d ago");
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

  it("matches bound task for a thread with doing > other active > closed precedence", () => {
    const parked = makeTask({
      id: 10,
      status: "parked",
      currentThreadId: "thread-1",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });
    const doing = makeTask({
      id: 11,
      status: "doing",
      currentThreadId: "thread-1",
      updatedAt: "2026-12-10T09:00:00.000Z",
    });
    const done = makeTask({
      id: 12,
      status: "done",
      closedThreadId: "thread-2",
      closedAt: "2026-12-10T11:00:00.000Z",
    });

    expect(matchTasksForThread([parked, doing, done], "thread-1").map((t) => t.id)).toEqual([
      11, 10,
    ]);
    expect(matchTaskForThread([parked, doing, done], "thread-1")?.id).toBe(11);
    expect(matchTaskForThread([parked, done], "thread-1")?.id).toBe(10);
    expect(matchTaskForThread([parked, done], "thread-2")?.id).toBe(12);
    expect(matchTaskForThread([parked, done], "thread-other")).toBeNull();

    const promptWithLinks = buildTaskRelayPrompt(
      doing,
      [],
      [
        {
          taskId: 10,
          kind: "depends_on",
          direction: "outgoing",
          title: "Schema",
          status: "doing",
          repo: "t3code",
          createdAt: "2026-12-10T00:00:00.000Z",
        },
        {
          taskId: 12,
          kind: "mutual",
          direction: "symmetric",
          title: "Companion",
          status: "todo",
          repo: "t3code",
          createdAt: "2026-12-10T00:00:00.000Z",
        },
      ],
    );
    expect(promptWithLinks).toContain("Linked tasks:");
    expect(promptWithLinks).toContain("Blocked by #10 (doing)");
    expect(promptWithLinks).toContain("Mutual with #12 (todo)");
  });

  it("resolves close PR URL and HEAD commit defaults", () => {
    const pr1 = {
      url: "https://github.com/org/repo/pull/10",
      number: 10,
      repository: "org/repo",
      snapshot: { title: "Ship mobile capsule" } as never,
    };
    const pr2 = {
      url: "https://github.com/org/repo/pull/11",
      number: 11,
      repository: "org/repo",
      snapshot: { title: "Follow-up" } as never,
    };

    expect(resolveClosePrUrlDefaults({ taskPrUrl: "", visiblePullRequests: [pr1] })).toEqual({
      initialPrUrl: pr1.url,
      autoFilled: true,
      prOptions: [
        { url: pr1.url, number: 10, repository: "org/repo", title: "Ship mobile capsule" },
      ],
    });
    expect(resolveClosePrUrlDefaults({ taskPrUrl: "", visiblePullRequests: [pr1, pr2] })).toEqual({
      initialPrUrl: "",
      autoFilled: false,
      prOptions: [
        { url: pr1.url, number: 10, repository: "org/repo", title: "Ship mobile capsule" },
        { url: pr2.url, number: 11, repository: "org/repo", title: "Follow-up" },
      ],
    });
    expect(
      resolveClosePrUrlDefaults({
        taskPrUrl: "https://github.com/org/repo/pull/99",
        visiblePullRequests: [pr1],
      }).initialPrUrl,
    ).toBe("https://github.com/org/repo/pull/99");

    expect(resolveCloseCommitDefault({ taskCloseCommit: "", headCommitSha: "abc1234" })).toEqual({
      commitSha: "abc1234",
      autoFilledFromHead: true,
      latestHeadSha: "abc1234",
    });
    expect(
      resolveCloseCommitDefault({ taskCloseCommit: "def5678", headCommitSha: "abc1234" }),
    ).toEqual({
      commitSha: "def5678",
      autoFilledFromHead: false,
      latestHeadSha: "abc1234",
    });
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
      supportsEditAndDelete: true as const,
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

  it("derives live task state, keeps grouped counts self-consistent, and handles row interactions", () => {
    const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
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
      "idle",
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
    ).toBe("idle");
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
});
