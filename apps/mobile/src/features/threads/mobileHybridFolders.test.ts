import {
  presentThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import {
  buildMobileHybridProjectFolders,
  hybridProjectFolderExpansionKey,
  isMobileHybridInProgressThread,
  partitionMobileHybridActiveThreads,
  prependHybridFoldersToThreadListItems,
  resolveMobileFolderStatusDot,
  shouldShowMobileThreadEnvironmentLabel,
} from "./mobileHybridFolders";
import { buildThreadListRowItems } from "@t3tools/client-runtime/state/thread-list";

const envA = EnvironmentId.make("env-a");
const envB = EnvironmentId.make("env-b");

function makeProject(
  environmentId: EnvironmentId,
  id: string,
  options: {
    readonly title?: string;
    readonly workspaceRoot?: string;
    readonly pinnedAt?: string | null;
    readonly archivedAt?: string | null;
    readonly isScratch?: true;
  } = {},
): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title: options.title ?? id,
    workspaceRoot: options.workspaceRoot ?? `/work/${id}`,
    repositoryIdentity: {
      canonicalKey: `github.com/org/${options.title ?? id}`,
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: `https://github.com/org/${options.title ?? id}.git`,
      },
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...(options.pinnedAt !== undefined ? { pinnedAt: options.pinnedAt } : {}),
    ...(options.archivedAt !== undefined ? { archivedAt: options.archivedAt } : {}),
    ...(options.isScratch ? { isScratch: true } : {}),
  };
}

function makeThread(
  environmentId: EnvironmentId,
  projectId: string,
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    environmentId,
    projectId: ProjectId.make(projectId),
    id: ThreadId.make(id),
    title: id,
    ...overrides,
  });
}

const NOW = "2026-06-02T12:00:00.000Z";
const ENV_LABELS = new Map<EnvironmentId, string>([
  [envA, "Mac Mini"],
  [envB, "Studio"],
]);

describe("shouldShowMobileThreadEnvironmentLabel", () => {
  it("shows environment labels only when scope is All and >= 2 environments exist", () => {
    expect(shouldShowMobileThreadEnvironmentLabel(null, 1)).toBe(false);
    expect(shouldShowMobileThreadEnvironmentLabel(null, 2)).toBe(true);
    expect(shouldShowMobileThreadEnvironmentLabel(envA, 2)).toBe(false);
    expect(shouldShowMobileThreadEnvironmentLabel(envB, 3)).toBe(false);
  });
});

describe("resolveMobileFolderStatusDot", () => {
  it("prioritizes attention > failed > unread > working > null", () => {
    const base = makeThread(envA, "p", "base");
    const working = presentThreadShell(
      envA,
      makeRawThreadShell({
        id: ThreadId.make("working"),
        projectId: ProjectId.make("p"),
        title: "working",
        status: "running",
        activeRunId: RunId.make("run-working"),
        latestRunId: RunId.make("run-working"),
      }),
    );
    const unread = makeThread(envA, "p", "unread", {
      lastVisitedAt: "2026-06-02T10:00:00.000Z",
      latestRun: {
        ...base.latestRun!,
        status: "completed",
        completedAt: "2026-06-02T11:00:00.000Z",
      },
    });
    const failed = presentThreadShell(
      envA,
      makeRawThreadShell({
        id: ThreadId.make("failed"),
        projectId: ProjectId.make("p"),
        title: "failed",
        status: "failed",
        latestRunId: RunId.make("run-failed"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-06-02T11:00:00.000Z"),
        lastVisitedAt: DateTime.makeUnsafe("2026-06-02T10:00:00.000Z"),
      }),
    );
    const attention = makeThread(envA, "p", "attention", {
      hasPendingApprovals: true,
    });

    expect(resolveMobileFolderStatusDot([makeThread(envA, "p", "idle")])).toBeNull();
    expect(resolveMobileFolderStatusDot([working])).toBe("working");
    expect(resolveMobileFolderStatusDot([working, unread])).toBe("unread");
    expect(resolveMobileFolderStatusDot([unread, failed])).toBe("failed");
    expect(resolveMobileFolderStatusDot([failed, attention])).toBe("attention");
  });
});

describe("buildMobileHybridProjectFolders", () => {
  it("splits folders strictly by (environmentId, projectId), excludes scratch/idle, and sorts pinned -> activity -> title", () => {
    const scratch = makeProject(envA, "scratch", { title: "Scratch", workspaceRoot: "/scratch" });
    const pinnedIdle = makeProject(envA, "pinned-idle", {
      title: "Pinned Idle",
      pinnedAt: "2026-06-01T00:00:00.000Z",
    });
    const repoA = makeProject(envA, "repo", { title: "shared-repo" });
    const repoB = makeProject(envB, "repo", { title: "shared-repo" });
    const idleUnpinned = makeProject(envA, "idle", { title: "Idle" });

    const threads = [
      makeThread(envA, "scratch", "t-scratch"),
      makeThread(envA, "repo", "t-a", { updatedAt: "2026-06-02T10:00:00.000Z" }),
      makeThread(envB, "repo", "t-b", { updatedAt: "2026-06-02T11:00:00.000Z" }),
    ];

    const folders = buildMobileHybridProjectFolders({
      projects: [scratch, pinnedIdle, repoA, repoB, idleUnpinned],
      threads,
      environmentId: null,
      environmentsCount: 2,
      environmentLabelsById: ENV_LABELS,
      scratchWorkspaceRootsByEnvironmentId: new Map([[envA, "/scratch"]]),
      expandedByKey: { [hybridProjectFolderExpansionKey(envB, ProjectId.make("repo"))]: true },
      now: NOW,
    });

    expect(folders.map((folder) => folder.key)).toEqual([
      `${envA}:pinned-idle`,
      `${envB}:repo`,
      `${envA}:repo`,
    ]);
    expect(folders[1]?.expanded).toBe(true);
    expect(folders[1]?.environmentLabel).toBe("Studio");
    expect(folders[2]?.expanded).toBe(false);
    expect(folders[2]?.environmentLabel).toBe("Mac Mini");
  });
});

describe("prependHybridFoldersToThreadListItems", () => {
  it("groups expanded folder rows, elevates in-progress threads, and deduplicates activity", () => {
    const repo = makeProject(envA, "app", { title: "app" });
    const approvalChild = makeThread(envA, "app", "approval-child", {
      hasPendingApprovals: true,
      latestUserAuthoredMessageAt: "2026-06-02T11:30:00.000Z",
      updatedAt: "2026-06-02T11:30:00.000Z",
    });
    const workingChild = presentThreadShell(
      envA,
      makeRawThreadShell({
        id: ThreadId.make("working-child"),
        projectId: ProjectId.make("app"),
        title: "working-child",
        status: "running",
        activeRunId: RunId.make("run-w"),
        latestRunId: RunId.make("run-w"),
        createdAt: DateTime.makeUnsafe("2026-06-02T11:00:00.000Z"),
        updatedAt: DateTime.makeUnsafe("2026-06-02T11:00:00.000Z"),
      }),
    );
    const pinnedWorking = {
      ...workingChild,
      id: ThreadId.make("pinned-working"),
      pinnedAt: NOW,
      updatedAt: "2026-06-02T10:30:00.000Z",
    };
    const idleChild = makeThread(envA, "app", "idle-child", {
      updatedAt: "2026-06-02T10:00:00.000Z",
    });

    const baseItems = buildThreadListRowItems({
      items: [
        {
          thread: pinnedWorking,
          variant: "card",
          snoozed: false,
          pinned: true,
          wokeAt: null,
          isLast: false,
        },
        {
          thread: approvalChild,
          variant: "card",
          snoozed: false,
          pinned: false,
          wokeAt: null,
          isLast: false,
        },
        {
          thread: idleChild,
          variant: "card",
          snoozed: false,
          pinned: false,
          wokeAt: null,
          isLast: false,
        },
        {
          thread: workingChild,
          variant: "card",
          snoozed: false,
          pinned: false,
          wokeAt: null,
          isLast: true,
        },
      ],
      pendingTasks: [],
      workingCount: 1,
      workingShelfExpanded: true,
      workingShelfHeaderIndex: 3,
      snoozeLabelNow: NOW,
    });

    const items = prependHybridFoldersToThreadListItems({
      baseItems,
      projects: [repo],
      threads: [approvalChild, workingChild, pinnedWorking, idleChild],
      environmentId: null,
      projectFiltered: false,
      searchQuery: "",
      environmentsCount: 1,
      environmentLabelsById: ENV_LABELS,
      expandedByKey: { [`${envA}:app`]: true },
      now: NOW,
    });

    expect(items.map((item) => [item.type, item.key])).toEqual([
      ["hybrid-folder", `hybrid-folder:${envA}:app`],
      ["list-thread", `hybrid-thread:${envA}:app:${envA}:approval-child`],
      ["list-thread", `hybrid-thread:${envA}:app:${envA}:working-child`],
      ["list-thread", `hybrid-thread:${envA}:app:${envA}:pinned-working`],
      ["list-thread", `hybrid-thread:${envA}:app:${envA}:idle-child`],
      ["hybrid-in-progress-header", "hybrid-in-progress-header"],
      ["list-thread", `hybrid-in-progress:${envA}:approval-child`],
      ["list-thread", `hybrid-in-progress:${envA}:working-child`],
      ["hybrid-activity-header", "hybrid-activity-header"],
      ["list-thread", `list-thread:${envA}:pinned-working`],
      ["list-thread", `list-thread:${envA}:idle-child`],
    ]);

    expect(items[0]?.type === "hybrid-folder" && items[0].cardGroupPosition).toBe("first");
    expect(items[1]?.type === "list-thread" && items[1].cardGroupPosition).toBe("middle");
    expect(items[1]?.type === "list-thread" && items[1].hideProjectAndEnvironment).toBe(true);
    expect(items[4]?.type === "list-thread" && items[4].cardGroupPosition).toBe("last");
    expect(items[4]?.type === "list-thread" && items[4].showTrailingDivider).toBe(false);
    expect(items[6]?.type === "list-thread" && items[6].cardGroupPosition).toBe("solo");
  });

  it("bypasses hybrid grouping when disabled, filtered, or searching", () => {
    const repo = makeProject(envA, "app", { title: "app" });
    const idle = makeThread(envA, "app", "idle");
    const baseItems = buildThreadListRowItems({
      items: [
        {
          thread: idle,
          variant: "card",
          snoozed: false,
          pinned: false,
          wokeAt: null,
          isLast: true,
        },
      ],
      pendingTasks: [],
      snoozeLabelNow: NOW,
    });

    expect(
      prependHybridFoldersToThreadListItems({
        enabled: false,
        baseItems,
        projects: [repo],
        threads: [idle],
        environmentId: null,
        projectFiltered: false,
        searchQuery: "",
        environmentsCount: 1,
        environmentLabelsById: ENV_LABELS,
        expandedByKey: {},
        now: NOW,
      }),
    ).toBe(baseItems);

    expect(
      prependHybridFoldersToThreadListItems({
        baseItems,
        projects: [repo],
        threads: [idle],
        environmentId: null,
        projectFiltered: true,
        searchQuery: "",
        environmentsCount: 1,
        environmentLabelsById: ENV_LABELS,
        expandedByKey: {},
        now: NOW,
      }),
    ).toBe(baseItems);

    expect(
      prependHybridFoldersToThreadListItems({
        baseItems,
        projects: [repo],
        threads: [idle],
        environmentId: null,
        projectFiltered: false,
        searchQuery: "idle",
        environmentsCount: 1,
        environmentLabelsById: ENV_LABELS,
        expandedByKey: {},
        now: NOW,
      }),
    ).toBe(baseItems);
  });

  it("omits hybrid-in-progress-header when no threads are in progress", () => {
    const repo = makeProject(envA, "app", { title: "app" });
    const idle = makeThread(envA, "app", "idle");
    const baseItems = buildThreadListRowItems({
      items: [
        {
          thread: idle,
          variant: "card",
          snoozed: false,
          pinned: false,
          wokeAt: null,
          isLast: true,
        },
      ],
      pendingTasks: [],
      snoozeLabelNow: NOW,
    });

    const items = prependHybridFoldersToThreadListItems({
      baseItems,
      projects: [repo],
      threads: [idle],
      environmentId: null,
      projectFiltered: false,
      searchQuery: "",
      environmentsCount: 1,
      environmentLabelsById: ENV_LABELS,
      expandedByKey: {},
      now: NOW,
    });

    expect(items.some((item) => item.type === "hybrid-in-progress-header")).toBe(false);
    expect(items[0]?.type === "hybrid-folder" && items[0].cardGroupPosition).toBe("solo");
  });
});

describe("isMobileHybridInProgressThread & partitionMobileHybridActiveThreads", () => {
  it("detects running/awaiting threads and excludes pinned, snoozed, and settled threads", () => {
    const idle = makeThread(envA, "p", "idle");
    const running = presentThreadShell(
      envA,
      makeRawThreadShell({
        id: ThreadId.make("running"),
        projectId: ProjectId.make("p"),
        title: "running",
        status: "running",
        activeRunId: RunId.make("run-r"),
        latestRunId: RunId.make("run-r"),
        createdAt: DateTime.makeUnsafe("2026-06-02T10:00:00.000Z"),
      }),
    );
    const inputNeeded = makeThread(envA, "p", "input", {
      hasPendingUserInput: true,
      latestUserAuthoredMessageAt: "2026-06-02T10:05:00.000Z",
    });
    const pinnedRunning = { ...running, id: ThreadId.make("pinned"), pinnedAt: NOW };
    const settledRunning = {
      ...running,
      id: ThreadId.make("settled"),
      settledOverride: "settled" as const,
    };
    const snoozedRunning = {
      ...running,
      id: ThreadId.make("snoozed"),
      snoozedUntil: "2026-06-03T12:00:00.000Z",
    };

    expect(isMobileHybridInProgressThread(idle)).toBe(false);
    expect(isMobileHybridInProgressThread(running)).toBe(true);
    expect(isMobileHybridInProgressThread(inputNeeded)).toBe(true);

    const partitioned = partitionMobileHybridActiveThreads({
      threads: [idle, running, inputNeeded, pinnedRunning, settledRunning, snoozedRunning],
      environmentId: null,
      now: NOW,
    });
    expect(partitioned.inProgressThreads.map((t) => t.id)).toEqual([
      ThreadId.make("input"),
      ThreadId.make("running"),
    ]);
  });
});
