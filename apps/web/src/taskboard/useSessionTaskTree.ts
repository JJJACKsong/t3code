import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { buildSessionTaskTree, type SessionTaskTree } from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useArchivedThreadSnapshots } from "~/lib/archivedThreadsState";
import {
  useProjects,
  useQuietThreadProjection,
  useThreadRelationshipShells,
} from "~/state/entities";
import { taskboardEnvironment } from "./taskboardAtoms";

const EMPTY_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial()).pipe(
  Atom.withLabel("web-taskboard:empty-session-tree-snapshot"),
);
const EMPTY_SHELLS = Object.freeze([]);
const EMPTY_TASKS: ReadonlyArray<TaskboardTask> = Object.freeze([]);

export interface SessionTaskTreeWithSnapshot extends SessionTaskTree {
  readonly allTasks: ReadonlyArray<TaskboardTask>;
}

const EMPTY_TASK_TREE: SessionTaskTreeWithSnapshot = {
  mainTasks: [],
  unboundBranches: [],
  completed: { tasks: [], subagents: [], totalCount: 0 },
  sessionTasks: [],
  allTasks: EMPTY_TASKS,
  absorbedSubagentIds: new Set(),
  absorbedThreadKeys: new Set(),
  activeAgentCount: 0,
  attentionCount: 0,
  isEmpty: true,
};

/**
 * Pure read-only projection hook computing the session's AgentTeam task tree from existing
 * client snapshots and thread projections without adding polling or standalone subscriptions.
 */
export function useSessionTaskTree(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly enabled?: boolean;
}): SessionTaskTreeWithSnapshot {
  const enabled = input.enabled ?? true;
  const ref = enabled ? scopeThreadRef(input.environmentId, input.threadId) : null;

  const snapshotResult = useAtomValue(
    enabled ? taskboardEnvironment.snapshot(input.environmentId) : EMPTY_SNAPSHOT_ATOM,
  );
  const projection = useQuietThreadProjection(ref)?.projection ?? null;
  // A local draft has no server projection until its first send.
  const relationshipShells = useThreadRelationshipShells(ref);
  const archived = useArchivedThreadSnapshots(enabled ? [input.environmentId] : []);
  const allProjects = useProjects();

  if (!enabled) {
    return EMPTY_TASK_TREE;
  }

  const snapshot = AsyncResult.getOrElse(snapshotResult, () => null);
  const allTasks = snapshot?.tasks ?? EMPTY_TASKS;
  const archivedShells =
    archived.snapshots.find((entry) => entry.environmentId === input.environmentId)?.snapshot
      .threads ?? EMPTY_SHELLS;

  return {
    ...buildSessionTaskTree({
      environmentId: input.environmentId,
      threadId: input.threadId,
      tasks: allTasks,
      subagents: projection?.subagents ?? [],
      childThreads: [...relationshipShells, ...archivedShells],
      projects: allProjects,
    }),
    allTasks,
  };
}
