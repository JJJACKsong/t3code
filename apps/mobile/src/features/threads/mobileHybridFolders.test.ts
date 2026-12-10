import {
  presentThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import {
  buildMobileHybridProjectFolders,
  hybridProjectFolderExpansionKey,
  isMobileHybridInProgressThread,
  partitionMobileHybridActiveThreads,
  prependHybridFoldersToThreadListV2Items,
  resolveMobileFolderStatusDot,
  shouldShowMobileThreadEnvironmentLabel,
  stepMobileEnvironmentScope,
} from "./mobileHybridFolders";
import { buildThreadListV2Items, buildThreadListV2ListItems } from "./threadListV2";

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
      pinnedAt: "2026-06-01T01:00:00.000Z",
    });
    const repoEnvA = makeProject(envA, "nebula-a", { title: "nebula" });
    const repoEnvB = makeProject(envB, "nebula-b", { title: "nebula" });
    const settledOnly = makeProject(envA, "settled-only", { title: "Settled Repo" });

    const folders = buildMobileHybridProjectFolders({
      projects: [scratch, pinnedIdle, repoEnvB, repoEnvA, settledOnly],
      threads: [
        makeThread(envA, "nebula-a", "t-older", {
          latestUserMessageAt: "2026-06-02T09:00:00.000Z",
        }),
        makeThread(envA, "nebula-a", "t-newer", {
          latestUserMessageAt: "2026-06-02T11:00:00.000Z",
        }),
        makeThread(envB, "nebula-b", "t-b", {
          latestUserMessageAt: "2026-06-02T11:30:00.000Z",
        }),
        makeThread(envA, "settled-only", "t-settled", {
          settledOverride: "settled",
          settledAt: "2026-06-02T11:50:00.000Z",
        }),
      ],
      environmentId: null,
      environmentsCount: 2,
      environmentLabelsById: { [envA]: "Mac Mini", [envB]: "Linux Server" },
      scratchWorkspaceRootsByEnvironmentId: new Map([[envA, "/scratch"]]),
      expandedByKey: {
        [hybridProjectFolderExpansionKey(envA, repoEnvA.id)]: true,
      },
      now: NOW,
    });

    expect(folders.map((folder) => folder.key)).toEqual([
      hybridProjectFolderExpansionKey(envA, pinnedIdle.id),
      hybridProjectFolderExpansionKey(envB, repoEnvB.id),
      hybridProjectFolderExpansionKey(envA, repoEnvA.id),
    ]);
    expect(folders.map((folder) => folder.environmentLabel)).toEqual([
      "Mac Mini",
      "Linux Server",
      "Mac Mini",
    ]);
    expect(folders[1]?.expanded).toBe(false);
    expect(folders[2]?.expanded).toBe(true);
    expect(folders[2]?.activeThreads.map((thread) => thread.id)).toEqual(["t-newer", "t-older"]);
  });

  it("hides environment labels on folders when filtered to a single environment", () => {
    const repoEnvB = makeProject(envB, "nebula-b", { title: "nebula" });
    const folders = buildMobileHybridProjectFolders({
      projects: [repoEnvB],
      threads: [makeThread(envB, "nebula-b", "t-b")],
      environmentId: envB,
      environmentsCount: 2,
      environmentLabelsById: { [envA]: "Mac Mini", [envB]: "Linux Server" },
      expandedByKey: {},
      now: NOW,
    });

    expect(folders).toHaveLength(1);
    expect(folders[0]?.environmentLabel).toBeNull();
  });
});

describe("prependHybridFoldersToThreadListV2Items", () => {
  it("prepends collapsed/expanded folders with hidden child project/env and Recent activity divider only when unfiltered and not searching", () => {
    const repo = makeProject(envA, "app", { title: "app" });
    const thread = makeThread(envA, "app", "thread-1");
    const baseItems = buildThreadListV2ListItems({
      items: [
        {
          thread,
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

    const folderKey = hybridProjectFolderExpansionKey(envA, repo.id);
    const expanded = prependHybridFoldersToThreadListV2Items({
      baseItems,
      projects: [repo],
      threads: [thread],
      environmentId: null,
      projectFiltered: false,
      searchQuery: "",
      environmentsCount: 2,
      environmentLabelsById: { [envA]: "Mac Mini" },
      expandedByKey: { [folderKey]: true },
      now: NOW,
    });

    expect(expanded.map((item) => [item.type, item.key])).toEqual([
      ["hybrid-folder", `hybrid-folder:${folderKey}`],
      ["v2-thread", `hybrid-thread:${folderKey}:${envA}:thread-1`],
      ["hybrid-activity-header", "hybrid-activity-header"],
      ["v2-thread", `v2-thread:${envA}:thread-1`],
    ]);
    if (expanded[0]?.type === "hybrid-folder") {
      expect(expanded[0].cardGroupPosition).toBe("first");
    }
    if (expanded[1]?.type === "v2-thread") {
      expect(expanded[1].hideProjectAndEnvironment).toBe(true);
      expect(expanded[1].cardGroupPosition).toBe("last");
      expect(expanded[1].showTrailingDivider).toBe(false);
    }
    if (expanded[3]?.type === "v2-thread") {
      expect(expanded[3].cardGroupPosition).toBe("solo");
    }

    const searching = prependHybridFoldersToThreadListV2Items({
      baseItems,
      projects: [repo],
      threads: [thread],
      environmentId: null,
      projectFiltered: false,
      searchQuery: "thread",
      environmentsCount: 2,
      environmentLabelsById: { [envA]: "Mac Mini" },
      expandedByKey: { [folderKey]: true },
      now: NOW,
    });
    expect(searching).toBe(baseItems);

    const projectFiltered = prependHybridFoldersToThreadListV2Items({
      baseItems,
      projects: [repo],
      threads: [thread],
      environmentId: null,
      projectFiltered: true,
      searchQuery: "",
      environmentsCount: 2,
      environmentLabelsById: { [envA]: "Mac Mini" },
      expandedByKey: { [folderKey]: true },
      now: NOW,
    });
    expect(projectFiltered).toBe(baseItems);
  });

  it("promotes In progress threads below Projects, deduplicates Recent activity, and marks multi-child group boundaries", () => {
    const repo = makeProject(envA, "app", { title: "app" });
    const idleChild = makeThread(envA, "app", "idle-child", {
      updatedAt: "2026-06-02T10:00:00.000Z",
    });
    const workingChild = presentThreadShell(
      envA,
      makeRawThreadShell({
        id: ThreadId.make("working-child"),
        projectId: repo.id,
        title: "Working child",
        status: "running",
        activeRunId: RunId.make("run-1"),
        latestRunId: RunId.make("run-1"),
        latestUserMessageAt: DateTime.makeUnsafe("2026-06-02T10:05:00.000Z"),
      }),
    );
    const approvalChild = makeThread(envA, "app", "approval-child", {
      hasPendingApprovals: true,
      latestUserMessageAt: "2026-06-02T10:02:00.000Z",
    });
    const pinnedWorking = presentThreadShell(
      envA,
      makeRawThreadShell({
        id: ThreadId.make("pinned-working"),
        projectId: repo.id,
        title: "Pinned working",
        status: "running",
        activeRunId: RunId.make("run-pinned"),
        latestRunId: RunId.make("run-pinned"),
      }),
    );
    const pinnedThread = { ...pinnedWorking, pinnedAt: "2026-06-02T09:00:00.000Z" };
    const allThreads = [idleChild, workingChild, approvalChild, pinnedThread];

    const layout = buildThreadListV2Items({
      threads: allThreads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      workingShelfEnabled: true,
      workingShelfExpanded: false,
    });
    const baseItems = buildThreadListV2ListItems({
      items: layout.items,
      pendingTasks: [],
      workingCount: layout.workingCount,
      workingShelfExpanded: false,
      workingShelfHeaderIndex: layout.workingShelfHeaderIndex,
      snoozedCount: layout.snoozedCount,
      snoozedShelfExpanded: false,
      snoozedShelfHeaderIndex: layout.snoozedShelfHeaderIndex,
      settledCount: layout.settledCount,
      settledShelfExpanded: true,
      settledShelfHeaderIndex: layout.settledShelfHeaderIndex,
      snoozeLabelNow: NOW,
    });

    const folderKey = hybridProjectFolderExpansionKey(envA, repo.id);
    const items = prependHybridFoldersToThreadListV2Items({
      baseItems,
      projects: [repo],
      threads: allThreads,
      environmentId: null,
      projectFiltered: false,
      searchQuery: "",
      environmentsCount: 1,
      environmentLabelsById: { [envA]: "Mac Mini" },
      expandedByKey: { [folderKey]: true },
      now: NOW,
    });

    expect(items.map((item) => [item.type, item.key])).toEqual([
      ["hybrid-folder", `hybrid-folder:${folderKey}`],
      ["v2-thread", `hybrid-thread:${folderKey}:${envA}:working-child`],
      ["v2-thread", `hybrid-thread:${folderKey}:${envA}:approval-child`],
      ["v2-thread", `hybrid-thread:${folderKey}:${envA}:idle-child`],
      ["v2-thread", `hybrid-thread:${folderKey}:${envA}:pinned-working`],
      ["hybrid-in-progress-header", "hybrid-in-progress-header"],
      ["v2-thread", `hybrid-in-progress:${envA}:approval-child`],
      ["v2-thread", `hybrid-in-progress:${envA}:working-child`],
      ["hybrid-activity-header", "hybrid-activity-header"],
      ["v2-thread", `v2-thread:${envA}:pinned-working`],
      ["v2-thread", `v2-thread:${envA}:idle-child`],
    ]);

    expect(items[0]?.type === "hybrid-folder" && items[0].cardGroupPosition).toBe("first");
    expect(items[1]?.type === "v2-thread" && items[1].cardGroupPosition).toBe("middle");
    expect(items[1]?.type === "v2-thread" && items[1].showTrailingDivider).toBe(true);
    expect(items[4]?.type === "v2-thread" && items[4].cardGroupPosition).toBe("last");
    expect(items[4]?.type === "v2-thread" && items[4].showTrailingDivider).toBe(false);
    expect(items[6]?.type === "v2-thread" && items[6].cardGroupPosition).toBe("solo");
  });

  it("omits hybrid-in-progress-header when no threads are in progress", () => {
    const repo = makeProject(envA, "app", { title: "app" });
    const idle = makeThread(envA, "app", "idle");
    const baseItems = buildThreadListV2ListItems({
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

    const items = prependHybridFoldersToThreadListV2Items({
      baseItems,
      projects: [repo],
      threads: [idle],
      environmentId: null,
      projectFiltered: false,
      searchQuery: "",
      environmentsCount: 1,
      environmentLabelsById: { [envA]: "Mac Mini" },
      expandedByKey: {},
      now: NOW,
    });

    expect(items.some((item) => item.type === "hybrid-in-progress-header")).toBe(false);
    expect(items[0]?.type === "hybrid-folder" && items[0].cardGroupPosition).toBe("solo");
  });
});

describe("stepMobileEnvironmentScope", () => {
  it("returns undefined when fewer than 2 environments exist", () => {
    expect(stepMobileEnvironmentScope(null, [], 1)).toBeUndefined();
    expect(stepMobileEnvironmentScope(null, [envA], 1)).toBeUndefined();
    expect(stepMobileEnvironmentScope(envA, [envA], -1)).toBeUndefined();
  });

  it("steps circularly across [null (All), ...environmentIds] in both directions", () => {
    const envC = EnvironmentId.make("env-c");
    const envs = [envA, envB, envC];

    expect(stepMobileEnvironmentScope(null, envs, 1)).toBe(envA);
    expect(stepMobileEnvironmentScope(envA, envs, 1)).toBe(envB);
    expect(stepMobileEnvironmentScope(envB, envs, 1)).toBe(envC);
    expect(stepMobileEnvironmentScope(envC, envs, 1)).toBeNull();

    expect(stepMobileEnvironmentScope(null, envs, -1)).toBe(envC);
    expect(stepMobileEnvironmentScope(envC, envs, -1)).toBe(envB);
    expect(stepMobileEnvironmentScope(envB, envs, -1)).toBe(envA);
    expect(stepMobileEnvironmentScope(envA, envs, -1)).toBeNull();

    expect(stepMobileEnvironmentScope(EnvironmentId.make("missing"), envs, 1)).toBe(envA);
    expect(stepMobileEnvironmentScope(EnvironmentId.make("missing"), envs, -1)).toBe(envC);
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
