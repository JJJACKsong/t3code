import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2RemoteTaskChild,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import * as DateTime from "effect/DateTime";
import { matchTasksForThread } from "./logic.ts";

export type SessionTaskTreeProject = Pick<
  OrchestrationProjectShell,
  "id" | "title" | "workspaceRoot" | "repositoryIdentity"
> & {
  readonly environmentId?: EnvironmentId;
  readonly isScratch?: true;
};

export interface BuildSessionTaskTreeInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly childThreads?: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projects?: ReadonlyArray<SessionTaskTreeProject>;
}

export interface SessionTaskTreeAgentNode {
  readonly key: string;
  readonly subagent: OrchestrationV2Subagent;
  readonly subagentIds: ReadonlyArray<NodeId>;
  readonly runCount: number;
  readonly childThreadId: ThreadId | null;
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
  readonly isRemote: boolean;
  readonly childThread: OrchestrationV2ThreadShell | null;
  readonly project: SessionTaskTreeProject | null;
  readonly projectName: string | null;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly boundTaskId: number | null;
  readonly boundTaskEnvironmentId: EnvironmentId | null;
  readonly recoveryCount: number;
  readonly effectiveStatus: OrchestrationV2Subagent["status"];
  readonly isActive: boolean;
  readonly isError: boolean;
  readonly hasPendingRequest: boolean;
  readonly needsAttention: boolean;
  readonly isFinished: boolean;
  readonly startedAt: DateTime.Utc | null;
  readonly completedAt: DateTime.Utc | null;
  readonly updatedAtMs: number;
}

export type SessionTaskTreeTaskAvailability = "active" | "closed" | "reassigned" | "removed";

export interface SessionTaskTreeTaskGroup {
  readonly taskId: number;
  readonly taskEnvironmentId: EnvironmentId;
  readonly task: TaskboardTask | null;
  readonly availability: SessionTaskTreeTaskAvailability;
  readonly agents: ReadonlyArray<SessionTaskTreeAgentNode>;
}

export interface SessionTaskTreeCompleted {
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly subagents: ReadonlyArray<SessionTaskTreeAgentNode>;
  readonly totalCount: number;
}

export interface SessionTaskTree {
  readonly mainTasks: ReadonlyArray<SessionTaskTreeTaskGroup>;
  readonly unboundBranches: ReadonlyArray<SessionTaskTreeAgentNode>;
  readonly completed: SessionTaskTreeCompleted;
  readonly sessionTasks: ReadonlyArray<TaskboardTask>;
  readonly absorbedSubagentIds: ReadonlySet<NodeId>;
  readonly absorbedThreadKeys: ReadonlySet<string>;
  readonly activeAgentCount: number;
  readonly attentionCount: number;
  readonly isEmpty: boolean;
}

function dateTimeToMillis(value: unknown): number {
  if (DateTime.isDateTime(value)) {
    const ms = DateTime.toEpochMillis(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
}

function subagentTimestampMs(subagent: OrchestrationV2Subagent): number {
  return Math.max(
    dateTimeToMillis(subagent.updatedAt),
    dateTimeToMillis(subagent.completedAt),
    dateTimeToMillis(subagent.startedAt),
  );
}

function remoteThreadKey(remote: OrchestrationV2RemoteTaskChild): string {
  return `${remote.environmentId}:${remote.threadId}`;
}

function aggregationKeyForSubagent(subagent: OrchestrationV2Subagent): {
  readonly groupKey: string;
  readonly threadKey: string | null;
} {
  if (subagent.childThreadId !== null) {
    return {
      groupKey: `local:${subagent.childThreadId}`,
      threadKey: subagent.childThreadId,
    };
  }
  if (subagent.remoteChild !== undefined) {
    const key = remoteThreadKey(subagent.remoteChild);
    return {
      groupKey: `remote:${key}`,
      threadKey: key,
    };
  }
  return {
    groupKey: `subagent:${subagent.id}`,
    threadKey: null,
  };
}

function pickRepresentativeSubagent(
  orderedDesc: ReadonlyArray<{
    readonly run: OrchestrationV2Subagent;
    readonly index: number;
    readonly ts: number;
  }>,
): OrchestrationV2Subagent {
  const active = orderedDesc.find((entry) => isOrchestrationV2WorkActive(entry.run.status));
  if (active) return active.run;

  const newest = orderedDesc[0]!;
  const failed = orderedDesc.find((entry) => entry.run.status === "failed");
  if (failed && (newest.run.status !== "completed" || newest.ts <= failed.ts)) {
    return failed.run;
  }
  if (newest.run.status === "completed") {
    return newest.run;
  }

  const statusRank = (status: OrchestrationV2Subagent["status"]) => {
    if (status === "failed") return 2;
    if (status === "interrupted" || status === "cancelled") return 1;
    return 0;
  };
  return [...orderedDesc].sort(
    (a, b) =>
      statusRank(b.run.status) - statusRank(a.run.status) || b.ts - a.ts || b.index - a.index,
  )[0]!.run;
}

function mapThreadShellStatusToSubagentStatus(
  status: string,
  fallback: OrchestrationV2Subagent["status"],
): OrchestrationV2Subagent["status"] {
  switch (status) {
    case "preparing":
    case "starting":
    case "queued":
      return "pending";
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "rolled_back":
      return "interrupted";
    case "completed":
    case "failed":
    case "cancelled":
    case "interrupted":
    case "idle":
      return status;
    default:
      return fallback;
  }
}

function compareAgentsForActiveList(
  a: SessionTaskTreeAgentNode,
  b: SessionTaskTreeAgentNode,
): number {
  const rank = (node: SessionTaskTreeAgentNode) => {
    if (node.needsAttention) return 0;
    if (node.isActive) return 1;
    return 2;
  };
  return rank(a) - rank(b) || b.updatedAtMs - a.updatedAtMs || a.key.localeCompare(b.key);
}

/**
 * Pure read-only projection building the session's AgentTeam task tree and topbar summary
 * from existing client snapshots, subagent records, thread shells, and project lists.
 */
export function buildSessionTaskTree(input: BuildSessionTaskTreeInput): SessionTaskTree {
  const { environmentId, threadId, tasks, subagents, childThreads = [], projects = [] } = input;

  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const matchedTasks = matchTasksForThread(tasks, threadId);

  const childThreadsById = new Map<ThreadId, OrchestrationV2ThreadShell>();
  for (const shell of childThreads) {
    if (!childThreadsById.has(shell.id)) {
      childThreadsById.set(shell.id, shell);
    }
  }

  const projectsById = new Map<string, SessionTaskTreeProject>();
  for (const project of projects) {
    if (project.environmentId !== undefined && project.environmentId !== environmentId) {
      continue;
    }
    if (!projectsById.has(project.id)) {
      projectsById.set(project.id, project);
    }
  }

  const absorbedSubagentIds = new Set<NodeId>();
  const absorbedThreadKeys = new Set<string>();

  interface GroupedRuns {
    readonly groupKey: string;
    readonly threadKey: string | null;
    readonly runs: Array<{
      readonly run: OrchestrationV2Subagent;
      readonly index: number;
      readonly ts: number;
    }>;
  }

  const groupsByKey = new Map<string, GroupedRuns>();
  subagents.forEach((run, index) => {
    if (run.origin !== "app_owned") return;
    absorbedSubagentIds.add(run.id);
    const { groupKey, threadKey } = aggregationKeyForSubagent(run);
    if (threadKey !== null) {
      absorbedThreadKeys.add(threadKey);
    }
    const entry = { run, index, ts: subagentTimestampMs(run) };
    const existing = groupsByKey.get(groupKey);
    if (existing) {
      existing.runs.push(entry);
    } else {
      groupsByKey.set(groupKey, { groupKey, threadKey, runs: [entry] });
    }
  });

  const agentNodes: SessionTaskTreeAgentNode[] = [];
  for (const group of groupsByKey.values()) {
    const orderedDesc = [...group.runs].sort((a, b) => b.ts - a.ts || b.index - a.index);
    const rep = pickRepresentativeSubagent(orderedDesc);

    const boundRun =
      rep.taskboardTaskId !== undefined
        ? rep
        : orderedDesc.find((entry) => entry.run.taskboardTaskId !== undefined)?.run;
    const boundTaskId = boundRun?.taskboardTaskId ?? null;
    const boundTaskEnvironmentId =
      boundTaskId === null ? null : (boundRun?.taskboardEnvironmentId ?? environmentId);

    const recoveryCount =
      rep.recoveryCount ??
      orderedDesc.find((entry) => entry.run.recoveryCount !== undefined)?.run.recoveryCount ??
      0;

    const childThread =
      rep.childThreadId !== null ? (childThreadsById.get(rep.childThreadId) ?? null) : null;
    const isRemote = rep.childThreadId === null && rep.remoteChild !== undefined;
    const remoteChild = rep.remoteChild ?? null;

    let effectiveStatus = rep.status;
    let startedAt = rep.startedAt;
    let completedAt = rep.completedAt;
    const hasPendingRequest = childThread?.pendingRuntimeRequest != null;

    if (childThread && !isOrchestrationV2WorkActive(rep.status)) {
      const liveStatus =
        childThread.activityRunStatus ?? (childThread.status === "queued" ? "queued" : null);
      const repAnchorMs = Math.max(
        dateTimeToMillis(rep.completedAt),
        dateTimeToMillis(rep.startedAt),
        dateTimeToMillis(rep.updatedAt),
      );
      const newerRun =
        childThread.latestRunRequestedAt != null &&
        dateTimeToMillis(childThread.latestRunRequestedAt) > repAnchorMs;

      if (liveStatus !== null || newerRun) {
        effectiveStatus = mapThreadShellStatusToSubagentStatus(
          liveStatus ?? childThread.status,
          rep.status,
        );
        startedAt = liveStatus
          ? (childThread.activityRunStartedAt ?? rep.startedAt)
          : (childThread.latestRunStartedAt ?? rep.startedAt);
        completedAt = liveStatus ? null : (childThread.latestRunCompletedAt ?? null);
      } else if (hasPendingRequest && effectiveStatus !== "failed") {
        effectiveStatus = "waiting";
      }
    }

    const isActive = isOrchestrationV2WorkActive(effectiveStatus);
    const isError = effectiveStatus === "failed";
    const needsAttention = effectiveStatus === "waiting" || isError || hasPendingRequest;
    const isFinished = !isActive && !needsAttention;

    const project = childThread ? (projectsById.get(childThread.projectId) ?? null) : null;
    const projectName = isRemote
      ? (remoteChild?.label ?? null)
      : project && !project.isScratch
        ? project.title
        : null;
    const branch = childThread?.branch ?? null;
    const worktreePath = childThread?.worktreePath ?? null;

    agentNodes.push({
      key: group.groupKey,
      subagent: rep,
      subagentIds: group.runs.map((entry) => entry.run.id),
      runCount: group.runs.length,
      childThreadId: rep.childThreadId,
      remoteChild,
      isRemote,
      childThread,
      project,
      projectName,
      branch,
      worktreePath,
      boundTaskId,
      boundTaskEnvironmentId,
      recoveryCount,
      effectiveStatus,
      isActive,
      isError,
      hasPendingRequest,
      needsAttention,
      isFinished,
      startedAt,
      completedAt,
      updatedAtMs: Math.max(
        orderedDesc[0]!.ts,
        childThread ? dateTimeToMillis(childThread.updatedAt) : 0,
      ),
    });
  }

  const activeClaimedTasks = matchedTasks.filter((task) => task.status !== "done");
  const closedMatchedTasks = matchedTasks.filter((task) => task.status === "done");

  const mainTaskMap = new Map<
    string,
    {
      readonly taskId: number;
      readonly taskEnvironmentId: EnvironmentId;
      readonly task: TaskboardTask | null;
      readonly availability: SessionTaskTreeTaskAvailability;
      readonly agents: SessionTaskTreeAgentNode[];
    }
  >();

  const taskGroupKey = (envId: EnvironmentId, id: number) => `${envId}:${id}`;

  for (const task of activeClaimedTasks) {
    mainTaskMap.set(taskGroupKey(environmentId, task.id), {
      taskId: task.id,
      taskEnvironmentId: environmentId,
      task,
      availability: "active",
      agents: [],
    });
  }

  const unboundBranches: SessionTaskTreeAgentNode[] = [];
  const completedSubagents: SessionTaskTreeAgentNode[] = [];
  const tasksKeptAliveIds = new Set<number>();

  for (const node of agentNodes) {
    if (node.isFinished) {
      completedSubagents.push(node);
      continue;
    }

    if (node.boundTaskId === null) {
      unboundBranches.push(node);
      continue;
    }

    const targetEnvId = node.boundTaskEnvironmentId ?? environmentId;
    const key = taskGroupKey(targetEnvId, node.boundTaskId);
    const existingGroup = mainTaskMap.get(key);
    if (existingGroup) {
      existingGroup.agents.push(node);
      continue;
    }

    const localTask = targetEnvId === environmentId ? taskById.get(node.boundTaskId) : undefined;
    let availability: SessionTaskTreeTaskAvailability = "removed";
    if (localTask) {
      availability = localTask.status === "done" ? "closed" : "reassigned";
      if (targetEnvId === environmentId) {
        tasksKeptAliveIds.add(localTask.id);
      }
    }

    mainTaskMap.set(key, {
      taskId: node.boundTaskId,
      taskEnvironmentId: targetEnvId,
      task: localTask ?? null,
      availability,
      agents: [node],
    });
  }

  const mainTasks: SessionTaskTreeTaskGroup[] = [...mainTaskMap.values()]
    .map((group) => ({
      ...group,
      agents: [...group.agents].sort(compareAgentsForActiveList),
    }))
    .sort((a, b) => {
      const aActive = a.availability === "active" ? 0 : 1;
      const bActive = b.availability === "active" ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      if (a.availability === "active" && b.availability === "active") {
        // Preserve matchTasksForThread order
        return 0;
      }
      return a.taskId - b.taskId;
    });

  const sortedUnbound = [...unboundBranches].sort(compareAgentsForActiveList);
  const completedTasks = closedMatchedTasks.filter((task) => !tasksKeptAliveIds.has(task.id));
  const sortedCompletedSubagents = [...completedSubagents].sort(
    (a, b) => b.updatedAtMs - a.updatedAtMs || a.key.localeCompare(b.key),
  );

  const activeAgentCount = agentNodes.filter((node) => node.isActive).length;
  const attentionCount = agentNodes.filter((node) => node.needsAttention).length;
  const completedTotalCount = completedTasks.length + sortedCompletedSubagents.length;
  const isEmpty = mainTasks.length === 0 && sortedUnbound.length === 0 && completedTotalCount === 0;

  return {
    mainTasks,
    unboundBranches: sortedUnbound,
    completed: {
      tasks: completedTasks,
      subagents: sortedCompletedSubagents,
      totalCount: completedTotalCount,
    },
    sessionTasks: matchedTasks,
    absorbedSubagentIds,
    absorbedThreadKeys,
    activeAgentCount,
    attentionCount,
    isEmpty,
  };
}
