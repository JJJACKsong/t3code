import { emptyTaskboardLinkSummary, type TaskboardTask } from "@t3tools/contracts/taskboard";
import {
  EnvironmentId,
  GitRefName,
  NodeId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  buildSessionTaskTree,
  isTaskMatchingThreadRepository,
  type SessionTaskTreeProject,
} from "./index.ts";

const envA = EnvironmentId.make("env-a");
const envB = EnvironmentId.make("env-b");
const parentThreadId = ThreadId.make("thread-main");
const teamProjectId = ProjectId.make("proj-team");
const t3ProjectId = ProjectId.make("proj-t3code");

function makeTask(overrides: Partial<TaskboardTask> = {}): TaskboardTask {
  return {
    id: 1,
    title: "Task",
    description: "",
    status: "doing",
    repo: "",
    projectId: "",
    canvasId: null,
    parkReason: "",
    nextStep: "",
    currentThreadId: "",
    currentThreadTitle: "",
    closeSummary: "",
    prUrl: "",
    closeCommit: "",
    closedThreadId: "",
    sortOrder: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    closedAt: null,
    relayCount: 0,
    commitCount: 0,
    linkSummary: emptyTaskboardLinkSummary(),
    ...overrides,
  };
}

function makeSubagent(overrides: Partial<OrchestrationV2Subagent> = {}): OrchestrationV2Subagent {
  const updatedAt = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
  return {
    id: NodeId.make("sub-1"),
    threadId: parentThreadId,
    runId: null,
    parentNodeId: NodeId.make("root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make("child-1"),
    nativeTaskRef: null,
    prompt: "Implement feature",
    title: "Implement feature",
    model: "gpt-5.4",
    status: "running",
    result: null,
    startedAt: updatedAt,
    completedAt: null,
    updatedAt,
    ...overrides,
  };
}

function makeShell(
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const now = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
  const id = overrides.id ?? ThreadId.make("child-1");
  return {
    createdBy: "agent",
    creationSource: "mcp",
    id,
    projectId: t3ProjectId,
    title: "Child thread",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId,
      relationshipToParent: "subagent",
      rootThreadId: parentThreadId,
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "running",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  };
}

const projects: ReadonlyArray<SessionTaskTreeProject> = [
  {
    id: teamProjectId,
    environmentId: envA,
    title: "team",
    workspaceRoot: "/Users/dev/team",
    repositoryIdentity: {
      canonicalKey: "github:studio/team",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/studio/team",
      },
      owner: "studio",
      name: "team",
    },
  },
  {
    id: t3ProjectId,
    environmentId: envA,
    title: "t3code",
    workspaceRoot: "/Users/dev/Documents/coder/t3code",
    repositoryIdentity: {
      canonicalKey: "github:acme/t3code",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/t3code",
      },
      owner: "acme",
      name: "t3code",
    },
  },
];

describe("buildSessionTaskTree", () => {
  it("returns isEmpty=true when thread has no tasks and only provider_native subagents", () => {
    const tree = buildSessionTaskTree({
      environmentId: envA,
      threadId: parentThreadId,
      tasks: [makeTask({ id: 1, currentThreadId: "other-thread" })],
      subagents: [makeSubagent({ id: NodeId.make("native-1"), origin: "provider_native" })],
      projects,
    });

    expect(tree.isEmpty).toBe(true);
    expect(tree.mainTasks).toEqual([]);
    expect(tree.unboundBranches).toEqual([]);
    expect(tree.completed.totalCount).toBe(0);
    expect(tree.absorbedSubagentIds.size).toBe(0);
    expect(tree.absorbedThreadKeys.size).toBe(0);
  });

  it("builds multi-task mainTasks, unboundBranches, and completed collapsible section", () => {
    const childA = ThreadId.make("child-a");
    const childB = ThreadId.make("child-b");
    const childDone = ThreadId.make("child-done");
    const remoteThreadId = ThreadId.make("remote-1");

    const tasks = [
      makeTask({ id: 67, title: "Track C UI", status: "doing", currentThreadId: parentThreadId }),
      makeTask({
        id: 68,
        title: "Docs cleanup",
        status: "parked",
        currentThreadId: parentThreadId,
      }),
      makeTask({
        id: 65,
        title: "Track A server",
        status: "done",
        closedThreadId: parentThreadId,
        closedAt: "2026-12-01T09:00:00.000Z",
      }),
    ];

    const subagents = [
      makeSubagent({
        id: NodeId.make("sub-a"),
        childThreadId: childA,
        taskboardTaskId: 67,
        taskboardEnvironmentId: envA,
        status: "running",
      }),
      makeSubagent({
        id: NodeId.make("sub-done"),
        childThreadId: childDone,
        taskboardTaskId: 67,
        taskboardEnvironmentId: envA,
        status: "completed",
        completedAt: DateTime.makeUnsafe("2026-12-01T09:30:00.000Z"),
      }),
      makeSubagent({
        id: NodeId.make("sub-unbound"),
        childThreadId: childB,
        status: "failed",
      }),
      makeSubagent({
        id: NodeId.make("sub-remote-done"),
        childThreadId: null,
        remoteChild: {
          environmentId: envB,
          threadId: remoteThreadId,
          label: "Build Box",
        },
        status: "completed",
      }),
    ];

    const childThreads = [
      makeShell({
        id: childA,
        projectId: t3ProjectId,
        branch: GitRefName.make("feat/track-c"),
        worktreePath: "/tmp/wt-a",
      }),
      makeShell({
        id: childB,
        projectId: teamProjectId,
        branch: null,
        worktreePath: null,
      }),
    ];

    const tree = buildSessionTaskTree({
      environmentId: envA,
      threadId: parentThreadId,
      tasks,
      subagents,
      childThreads,
      projects,
    });

    expect(tree.isEmpty).toBe(false);
    expect(tree.mainTasks.map((g) => g.taskId)).toEqual([67, 68]);
    expect(tree.mainTasks[0]!.agents).toHaveLength(1);
    expect(tree.mainTasks[0]!.agents[0]!.branch).toBe("feat/track-c");
    expect(tree.mainTasks[0]!.agents[0]!.worktreePath).toBe("/tmp/wt-a");
    expect(tree.mainTasks[0]!.agents[0]!.projectName).toBe("t3code");
    expect(tree.mainTasks[1]!.agents).toEqual([]);

    expect(tree.unboundBranches).toHaveLength(1);
    expect(tree.unboundBranches[0]!.childThreadId).toBe(childB);
    expect(tree.unboundBranches[0]!.branch).toBeNull();
    expect(tree.unboundBranches[0]!.projectName).toBe("team");

    expect(tree.completed.tasks.map((t) => t.id)).toEqual([65]);
    expect(tree.completed.subagents.map((a) => a.subagent.id)).toEqual([
      "sub-done",
      "sub-remote-done",
    ]);
    expect(tree.completed.totalCount).toBe(3);

    expect(tree.activeAgentCount).toBe(1);
    expect(tree.attentionCount).toBe(1); // failed unbound child-b
    expect(tree.absorbedSubagentIds).toEqual(
      new Set(["sub-a", "sub-done", "sub-unbound", "sub-remote-done"]),
    );
    expect(tree.absorbedThreadKeys).toEqual(
      new Set([childA, childDone, childB, `${envB}:${remoteThreadId}`]),
    );
  });

  it("aggregates t3_thread_send continuations per local childThreadId and remote env:threadId without collision", () => {
    const sharedThreadId = ThreadId.make("th-same");
    const t1 = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
    const t2 = DateTime.makeUnsafe("2026-12-01T10:05:00.000Z");

    const tree = buildSessionTaskTree({
      environmentId: envA,
      threadId: parentThreadId,
      tasks: [makeTask({ id: 10, currentThreadId: parentThreadId })],
      subagents: [
        // Local run 1: completed
        makeSubagent({
          id: NodeId.make("local-r1"),
          childThreadId: sharedThreadId,
          taskboardTaskId: 10,
          status: "completed",
          updatedAt: t2,
          completedAt: t2,
        }),
        // Local run 2: active even with earlier timestamp -> active wins
        makeSubagent({
          id: NodeId.make("local-r2"),
          childThreadId: sharedThreadId,
          taskboardTaskId: 10,
          status: "running",
          updatedAt: t1,
        }),
        // Remote run 1 on envB with same threadId -> stays separate from local!
        makeSubagent({
          id: NodeId.make("remote-r1"),
          childThreadId: null,
          remoteChild: {
            environmentId: envB,
            threadId: sharedThreadId,
            label: "Mac M2",
          },
          taskboardTaskId: 10,
          status: "completed",
          updatedAt: t1,
        }),
        // Remote run 2: failed -> error wins over historical completed
        makeSubagent({
          id: NodeId.make("remote-r2"),
          childThreadId: null,
          remoteChild: {
            environmentId: envB,
            threadId: sharedThreadId,
            label: "Mac M2",
          },
          status: "failed",
          updatedAt: t2,
        }),
      ],
      projects,
    });

    expect(tree.mainTasks).toHaveLength(1);
    const agents = tree.mainTasks[0]!.agents;
    expect(agents).toHaveLength(2);

    const localNode = agents.find((a) => !a.isRemote)!;
    const remoteNode = agents.find((a) => a.isRemote)!;
    expect(localNode.runCount).toBe(2);
    expect(localNode.effectiveStatus).toBe("running");
    expect(localNode.subagentIds).toEqual(["local-r1", "local-r2"]);

    expect(remoteNode.runCount).toBe(2);
    expect(remoteNode.effectiveStatus).toBe("failed");
    expect(remoteNode.boundTaskId).toBe(10);
    expect(remoteNode.subagentIds).toEqual(["remote-r1", "remote-r2"]);

    expect(tree.absorbedSubagentIds.size).toBe(4);
    expect(tree.absorbedThreadKeys).toEqual(new Set([sharedThreadId, `${envB}:${sharedThreadId}`]));
  });

  it("never drops active/attention subagents when bound task was closed, reassigned, or deleted", () => {
    const childClosed = ThreadId.make("child-closed");
    const childReassigned = ThreadId.make("child-reassigned");
    const childDeleted = ThreadId.make("child-deleted");
    const childWaiting = ThreadId.make("child-waiting");

    const tasks = [
      makeTask({
        id: 21,
        title: "Closed early",
        status: "done",
        closedThreadId: parentThreadId,
      }),
      makeTask({
        id: 22,
        title: "Handed off",
        status: "doing",
        currentThreadId: "another-thread",
      }),
    ];

    const subagents = [
      makeSubagent({
        id: NodeId.make("s-closed"),
        childThreadId: childClosed,
        taskboardTaskId: 21,
        status: "running",
      }),
      makeSubagent({
        id: NodeId.make("s-reassigned"),
        childThreadId: childReassigned,
        taskboardTaskId: 22,
        status: "pending",
      }),
      makeSubagent({
        id: NodeId.make("s-deleted"),
        childThreadId: childDeleted,
        taskboardTaskId: 999,
        status: "running",
      }),
      makeSubagent({
        id: NodeId.make("s-waiting"),
        childThreadId: childWaiting,
        taskboardTaskId: 999,
        status: "completed",
      }),
    ];

    const childThreads = [
      makeShell({
        id: childWaiting,
        status: "idle",
        pendingRuntimeRequest: {
          kind: "command",
          id: RuntimeRequestId.make("req-1"),
          createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00.000Z"),
        },
      }),
    ];

    const tree = buildSessionTaskTree({
      environmentId: envA,
      threadId: parentThreadId,
      tasks,
      subagents,
      childThreads,
      projects,
    });

    const byId = new Map(tree.mainTasks.map((g) => [g.taskId, g]));
    expect(byId.get(21)?.availability).toBe("closed");
    expect(byId.get(21)?.agents).toHaveLength(1);
    expect(byId.get(22)?.availability).toBe("reassigned");
    expect(byId.get(22)?.agents).toHaveLength(1);
    expect(byId.get(999)?.availability).toBe("removed");
    expect(byId.get(999)?.task).toBeNull();
    expect(byId.get(999)?.agents.map((a) => a.childThreadId)).toEqual([childWaiting, childDeleted]);
    // Task 21 stays in mainTasks while it has active subagents, not duplicated in completed.tasks
    expect(tree.completed.tasks).toEqual([]);
    expect(tree.attentionCount).toBe(1);
    expect(tree.activeAgentCount).toBe(4);
  });
});

describe("isTaskMatchingThreadRepository", () => {
  const teamProject = projects[0]!;
  const t3Project = projects[1]!;

  it("blocks cross-repo auto-fill when control-plane thread closes a business-repo task", () => {
    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: "", repo: "t3code" },
        activeProject: teamProject,
        projects,
      }),
    ).toBe(false);

    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: t3ProjectId, repo: "" },
        activeProject: teamProject,
        projects,
      }),
    ).toBe(false);

    // Even if projectId was accidentally left on team while repo says t3code
    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: teamProjectId, repo: "t3code" },
        activeProject: teamProject,
        projects,
      }),
    ).toBe(false);

    // Indeterminate task (no projectId and no repo) must NOT guess
    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: "", repo: "" },
        activeProject: teamProject,
        projects,
      }),
    ).toBe(false);

    // Subagents bound to another repo block auto-fill
    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: teamProjectId, repo: "team" },
        activeProject: teamProject,
        projects,
        boundSubagentProjectIds: [t3ProjectId],
      }),
    ).toBe(false);
  });

  it("allows auto-fill only when repository positively matches", () => {
    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: "", repo: "t3code" },
        activeProject: t3Project,
        projects,
      }),
    ).toBe(true);

    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: "", repo: "acme/t3code" },
        activeProject: t3Project,
        projects,
      }),
    ).toBe(true);

    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: t3ProjectId, repo: "" },
        activeProject: t3Project,
        projects,
      }),
    ).toBe(true);

    expect(
      isTaskMatchingThreadRepository({
        task: { projectId: t3ProjectId, repo: "t3code" },
        activeProject: t3Project,
        projects,
        boundSubagentProjectIds: [t3ProjectId],
      }),
    ).toBe(true);
  });
});
