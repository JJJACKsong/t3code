import { useAtomValue } from "@effect/atom-react";
import { resolveTargetProjectForTask } from "@t3tools/client-runtime/taskboard";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useProjects } from "../../../state/entities";
import { useWorkspaceNames } from "../../../state/use-workspace-names";
import { threadWorkspaceKey, workspacesAtom } from "../../../state/workspaces";
import { scopedProjectKey } from "../../../lib/scopedEntities";
import type { TaskboardRow } from "../taskboard-mobile";

/** The line over a task's title: its workspace as the other tabs name it, and the machine. */
export function useTaskPlace(
  selectedEnvironmentId: EnvironmentId | null,
  machines: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>,
  threads: ReadonlyMap<string, EnvironmentThreadShell | null>,
) {
  const projects = useProjects();
  const workspaces = useAtomValue(workspacesAtom);
  const names = useWorkspaceNames(selectedEnvironmentId, machines);
  return ({ board, task }: TaskboardRow): string => {
    const thread = threads.get(task.currentThreadId.trim());
    const project = thread
      ? null
      : resolveTargetProjectForTask(task, projects, board.environmentId);
    const key = thread
      ? threadWorkspaceKey(workspaces, thread)
      : project
        ? workspaces.keyOf(scopedProjectKey(project.environmentId, project.id))
        : null;
    // A tag that no project here goes by still says more than nothing.
    const title =
      key === null && task.repo.trim()
        ? task.repo.trim()
        : names.titleOf(key ?? SCRATCH_PROJECT_SCOPE_KEY);
    const machine =
      key !== null
        ? names.machineOf(key, board.environmentId)
        : selectedEnvironmentId === null && machines.length > 1
          ? board.label
          : null;
    return [machine, title].filter(Boolean).join(" · ");
  };
}
