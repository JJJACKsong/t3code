import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { Project } from "../../types";
import {
  buildHybridProjectFolders,
  consumeEnvironmentWheelDelta,
  hybridProjectFolderExpansionKey,
  INITIAL_WHEEL_ENVIRONMENT_SWITCH_STATE,
  isHybridInProgressThread,
  partitionHybridActiveThreads,
  shouldShowThreadEnvironmentLabel,
  stepEnvironmentScope,
} from "./SidebarHybrid.logic";

const ENV_LOCAL = EnvironmentId.make("local");
const ENV_STUDIO = EnvironmentId.make("studio");
const ENV_CLOUD = EnvironmentId.make("cloud");

function makeProject(
  id: string,
  environmentId: EnvironmentId,
  overrides: Partial<Project> = {},
): Project {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: id,
    workspaceRoot: `/repos/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
    ...overrides,
  };
}

describe("hybridProjectFolderExpansionKey", () => {
  it("scopes expansion state by environmentId and projectId under hybrid namespace", () => {
    expect(hybridProjectFolderExpansionKey(ENV_LOCAL, ProjectId.make("repo"))).toBe(
      "hybrid-folder:local:repo",
    );
    expect(hybridProjectFolderExpansionKey(ENV_STUDIO, ProjectId.make("repo"))).toBe(
      "hybrid-folder:studio:repo",
    );
  });
});

describe("shouldShowThreadEnvironmentLabel", () => {
  it("shows environment label only when scope is all and at least 2 environments exist", () => {
    expect(shouldShowThreadEnvironmentLabel(null, 2)).toBe(true);
    expect(shouldShowThreadEnvironmentLabel(null, 3)).toBe(true);
    expect(shouldShowThreadEnvironmentLabel(null, 1)).toBe(false);
    expect(shouldShowThreadEnvironmentLabel(null, 0)).toBe(false);
    expect(shouldShowThreadEnvironmentLabel(ENV_LOCAL, 2)).toBe(false);
    expect(shouldShowThreadEnvironmentLabel(ENV_STUDIO, 3)).toBe(false);
  });
});

describe("stepEnvironmentScope", () => {
  it("returns undefined when fewer than 2 environments exist", () => {
    expect(stepEnvironmentScope(null, [], 1)).toBeUndefined();
    expect(stepEnvironmentScope(null, [ENV_LOCAL], 1)).toBeUndefined();
    expect(stepEnvironmentScope(ENV_LOCAL, [ENV_LOCAL, ENV_LOCAL], 1)).toBeUndefined();
  });

  it("cycles forward and backward across null (All) and environments", () => {
    const envs = [ENV_LOCAL, ENV_STUDIO, ENV_CLOUD];
    expect(stepEnvironmentScope(null, envs, 1)).toBe(ENV_LOCAL);
    expect(stepEnvironmentScope(ENV_LOCAL, envs, 1)).toBe(ENV_STUDIO);
    expect(stepEnvironmentScope(ENV_STUDIO, envs, 1)).toBe(ENV_CLOUD);
    expect(stepEnvironmentScope(ENV_CLOUD, envs, 1)).toBeNull();

    expect(stepEnvironmentScope(null, envs, -1)).toBe(ENV_CLOUD);
    expect(stepEnvironmentScope(ENV_CLOUD, envs, -1)).toBe(ENV_STUDIO);
    expect(stepEnvironmentScope(ENV_STUDIO, envs, -1)).toBe(ENV_LOCAL);
    expect(stepEnvironmentScope(ENV_LOCAL, envs, -1)).toBeNull();
  });

  it("falls back to index 0 when currentId is unknown", () => {
    const envs = [ENV_LOCAL, ENV_STUDIO];
    expect(stepEnvironmentScope(EnvironmentId.make("missing"), envs, 1)).toBe(ENV_LOCAL);
    expect(stepEnvironmentScope(EnvironmentId.make("missing"), envs, -1)).toBe(ENV_STUDIO);
  });
});

describe("consumeEnvironmentWheelDelta", () => {
  it("uses the dominant axis (deltaX vs deltaY), enforces threshold, cooldown, and idle reset", () => {
    let state = INITIAL_WHEEL_ENVIRONMENT_SWITCH_STATE;

    // Below threshold does not trigger.
    const r1 = consumeEnvironmentWheelDelta(state, { deltaX: 20, deltaY: 5, now: 1000 });
    expect(r1.direction).toBe(0);
    state = r1.nextState;

    // Accumulating within idle window crosses threshold (20 + 20 = 40 >= 36).
    const r2 = consumeEnvironmentWheelDelta(state, { deltaX: 20, deltaY: 0, now: 1050 });
    expect(r2.direction).toBe(1);
    state = r2.nextState;

    // Cooldown (< 180ms) suppresses inertial follow-up events.
    const r3 = consumeEnvironmentWheelDelta(state, { deltaX: 0, deltaY: 80, now: 1150 });
    expect(r3.direction).toBe(0);
    state = r3.nextState;

    // After cooldown, negative dominant deltaY triggers backward step.
    const r4 = consumeEnvironmentWheelDelta(state, { deltaX: 10, deltaY: -40, now: 1300 });
    expect(r4.direction).toBe(-1);
    state = r4.nextState;

    // Idle > 250ms resets prior partial accumulation.
    const r5 = consumeEnvironmentWheelDelta(state, { deltaX: 25, deltaY: 0, now: 1600 });
    expect(r5.direction).toBe(0);
    const r6 = consumeEnvironmentWheelDelta(r5.nextState, { deltaX: 20, deltaY: 0, now: 1900 });
    expect(r6.direction).toBe(0);
  });

  it("absorbs a continuous 600ms inertial wheel stream as a single switch", () => {
    let state = INITIAL_WHEEL_ENVIRONMENT_SWITCH_STATE;
    const triggers: number[] = [];

    for (let t = 0; t <= 600; t += 20) {
      // Decaying deltas every 20ms (~40 down to ~10) simulate trackpad momentum across 600ms.
      const deltaY = Math.max(8, Math.round(40 - t * 0.05));
      const result = consumeEnvironmentWheelDelta(state, { deltaX: 0, deltaY, now: t });
      state = result.nextState;
      if (result.direction !== 0) {
        triggers.push(t);
      }
    }

    expect(triggers).toEqual([0]);
  });

  it("triggers twice for separate gestures >= 200ms apart and supports reverse switching", () => {
    let state = INITIAL_WHEEL_ENVIRONMENT_SWITCH_STATE;

    const g1 = consumeEnvironmentWheelDelta(state, { deltaX: 0, deltaY: 42, now: 0 });
    expect(g1.direction).toBe(1);
    state = g1.nextState;

    // 200ms silence (>= 140ms gesture end and >= 180ms cooldown) ends lock cleanly.
    const g2 = consumeEnvironmentWheelDelta(state, { deltaX: 0, deltaY: 42, now: 200 });
    expect(g2.direction).toBe(1);
    state = g2.nextState;

    // Reverse scroll gesture after cooldown switches back.
    const rev = consumeEnvironmentWheelDelta(state, { deltaX: 0, deltaY: -42, now: 400 });
    expect(rev.direction).toBe(-1);
  });
});

describe("buildHybridProjectFolders", () => {
  it("splits same-name repositories by environment, excludes scratch, and sorts pinned then activity", () => {
    const scratchProject = makeProject("scratch", ENV_LOCAL, {
      title: "Scratch",
      workspaceRoot: "/tmp/scratch",
      isScratch: true,
    });
    const pinnedIdle = makeProject("pinned-idle", ENV_STUDIO, {
      title: "Pinned Idle",
      pinnedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const repoLocal = makeProject("t3-local", ENV_LOCAL, {
      title: "t3code",
      workspaceRoot: "/repos/t3code",
      repositoryIdentity: {
        canonicalKey: "github.com/pingdotgg/t3code",
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/pingdotgg/t3code.git",
        },
        displayName: "pingdotgg/t3code",
      },
    });
    const repoStudio = makeProject("t3-studio", ENV_STUDIO, {
      title: "t3code",
      workspaceRoot: "/repos/t3code",
      repositoryIdentity: repoLocal.repositoryIdentity,
    });
    const idleUnpinned = makeProject("idle-unpinned", ENV_LOCAL, {
      title: "Idle Unpinned",
    });

    const olderStudioThread = makeThreadFixture({
      id: ThreadId.make("th-studio"),
      environmentId: ENV_STUDIO,
      projectId: repoStudio.id,
      updatedAt: "2026-02-01T10:00:00.000Z",
    });
    const newerLocalThread = makeThreadFixture({
      id: ThreadId.make("th-local"),
      environmentId: ENV_LOCAL,
      projectId: repoLocal.id,
      updatedAt: "2026-02-02T10:00:00.000Z",
    });
    const scratchThread = makeThreadFixture({
      id: ThreadId.make("th-scratch"),
      environmentId: ENV_LOCAL,
      projectId: scratchProject.id,
      updatedAt: "2026-02-05T10:00:00.000Z",
    });

    const folders = buildHybridProjectFolders({
      projects: [scratchProject, idleUnpinned, repoStudio, repoLocal, pinnedIdle],
      activeThreads: [newerLocalThread, olderStudioThread, scratchThread],
      environmentLabelById: new Map([
        [ENV_LOCAL, "Local"],
        [ENV_STUDIO, "Studio Mac mini"],
      ]),
      isScratch: (project) => project.id === scratchProject.id,
    });

    expect(folders.map((folder) => `${folder.project.environmentId}:${folder.project.id}`)).toEqual(
      [
        `${ENV_STUDIO}:${pinnedIdle.id}`,
        `${ENV_LOCAL}:${repoLocal.id}`,
        `${ENV_STUDIO}:${repoStudio.id}`,
      ],
    );
    expect(folders[0]?.threads).toEqual([]);
    expect(folders[1]?.environmentLabel).toBe("Local");
    expect(folders[2]?.environmentLabel).toBe("Studio Mac mini");
    expect(folders[1]?.threads.map((t) => t.id)).toEqual([newerLocalThread.id]);
    expect(folders[2]?.threads.map((t) => t.id)).toEqual([olderStudioThread.id]);
  });

  it("returns empty array when no projects are pinned or have active threads", () => {
    const folders = buildHybridProjectFolders({
      projects: [makeProject("empty", ENV_LOCAL)],
      activeThreads: [],
      environmentLabelById: new Map([[ENV_LOCAL, "Local"]]),
      isScratch: () => false,
    });
    expect(folders).toEqual([]);
  });
});

function makeRunningRuntime(status: "running" | "starting" = "running") {
  return {
    status,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };
}

describe("isHybridInProgressThread", () => {
  it("matches running, starting, pending approval, pending input, and guest requests", () => {
    expect(
      isHybridInProgressThread(
        makeThreadFixture({
          id: ThreadId.make("idle"),
          environmentId: ENV_LOCAL,
          projectId: ProjectId.make("repo"),
        }),
      ),
    ).toBe(false);

    expect(
      isHybridInProgressThread(
        makeThreadFixture({
          id: ThreadId.make("running"),
          environmentId: ENV_LOCAL,
          projectId: ProjectId.make("repo"),
          runtime: makeRunningRuntime("running"),
        }),
      ),
    ).toBe(true);

    expect(
      isHybridInProgressThread(
        makeThreadFixture({
          id: ThreadId.make("starting"),
          environmentId: ENV_LOCAL,
          projectId: ProjectId.make("repo"),
          runtime: makeRunningRuntime("starting"),
        }),
      ),
    ).toBe(true);

    expect(
      isHybridInProgressThread(
        makeThreadFixture({
          id: ThreadId.make("approval"),
          environmentId: ENV_LOCAL,
          projectId: ProjectId.make("repo"),
          hasPendingApprovals: true,
        }),
      ),
    ).toBe(true);

    expect(
      isHybridInProgressThread(
        makeThreadFixture({
          id: ThreadId.make("input"),
          environmentId: ENV_LOCAL,
          projectId: ProjectId.make("repo"),
          hasPendingUserInput: true,
        }),
      ),
    ).toBe(true);

    expect(
      isHybridInProgressThread(
        makeThreadFixture({
          id: ThreadId.make("request"),
          environmentId: ENV_LOCAL,
          projectId: ProjectId.make("repo"),
          pendingGuestMessageCount: 1,
        }),
      ),
    ).toBe(true);
  });
});

describe("partitionHybridActiveThreads", () => {
  it("promotes running and awaiting threads even when workingThreads is empty and deduplicates recentActiveThreads", () => {
    const runningThread = makeThreadFixture({
      id: ThreadId.make("th-running"),
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("repo"),
      runtime: makeRunningRuntime("running"),
      latestUserMessageAt: "2026-03-09T10:05:00.000Z",
    });
    const approvalThread = makeThreadFixture({
      id: ThreadId.make("th-approval"),
      environmentId: ENV_STUDIO,
      projectId: ProjectId.make("repo"),
      hasPendingApprovals: true,
      latestUserMessageAt: "2026-03-09T10:02:00.000Z",
    });
    const idleThread = makeThreadFixture({
      id: ThreadId.make("th-idle"),
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("repo"),
      updatedAt: "2026-03-09T10:01:00.000Z",
    });

    const result = partitionHybridActiveThreads({
      activeThreads: [idleThread, approvalThread, runningThread],
      workingThreads: [],
      pinnedThreads: [],
    });

    expect(result.inProgressThreads.map((t) => t.id)).toEqual([
      approvalThread.id,
      runningThread.id,
    ]);
    expect(result.recentActiveThreads.map((t) => t.id)).toEqual([idleThread.id]);
  });

  it("merges workingThreads and activeThreads without duplicates and excludes pinnedThreads", () => {
    const workingOnly = makeThreadFixture({
      id: ThreadId.make("th-working-only"),
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("repo"),
      runtime: makeRunningRuntime("running"),
      latestUserMessageAt: "2026-03-09T10:10:00.000Z",
    });
    const overlapping = makeThreadFixture({
      id: ThreadId.make("th-overlap"),
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("repo"),
      runtime: makeRunningRuntime("starting"),
      latestUserMessageAt: "2026-03-09T10:03:00.000Z",
    });
    const pinnedRunning = makeThreadFixture({
      id: ThreadId.make("th-pinned-running"),
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("repo"),
      runtime: makeRunningRuntime("running"),
    });
    const idle = makeThreadFixture({
      id: ThreadId.make("th-idle"),
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("repo"),
    });

    const result = partitionHybridActiveThreads({
      activeThreads: [overlapping, idle],
      workingThreads: [workingOnly, overlapping, pinnedRunning],
      pinnedThreads: [pinnedRunning],
    });

    expect(result.inProgressThreads.map((t) => t.id)).toEqual([overlapping.id, workingOnly.id]);
    expect(result.recentActiveThreads.map((t) => t.id)).toEqual([idle.id]);
  });

  it("returns empty inProgressThreads when all active threads are idle", () => {
    const idle = makeThreadFixture({
      id: ThreadId.make("th-idle"),
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("repo"),
    });

    const result = partitionHybridActiveThreads({
      activeThreads: [idle],
      workingThreads: [],
      pinnedThreads: [],
    });

    expect(result.inProgressThreads).toEqual([]);
    expect(result.recentActiveThreads.map((t) => t.id)).toEqual([idle.id]);
  });
});
