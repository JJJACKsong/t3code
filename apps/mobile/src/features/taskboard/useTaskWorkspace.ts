import { useAtomValue } from "@effect/atom-react";
import { resolveTargetProjectForTask } from "@t3tools/client-runtime/taskboard";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import { useWorkspaceTitle } from "../../state/use-workspace-names";
import { threadWorkspaceKey, workspacesAtom } from "../../state/workspaces";
import { useAndroidPhone } from "../layout/useAndroidPhone";

/** Names a task's workspace on phones, as the other tabs do. Null where its row shows its tag. */
export function useTaskWorkspace(
  threads: ReadonlyMap<string, EnvironmentThreadShell | null>,
  environmentId: EnvironmentId | undefined,
) {
  const phone = useAndroidPhone();
  const projects = useProjects();
  const workspaces = useAtomValue(workspacesAtom);
  const titleOf = useWorkspaceTitle();
  return (task: TaskboardTask): string | null => {
    if (!phone) return null;
    const thread = threads.get(task.currentThreadId.trim());
    if (thread) return titleOf(threadWorkspaceKey(workspaces, thread));
    const project = environmentId && resolveTargetProjectForTask(task, projects, environmentId);
    return project
      ? titleOf(workspaces.keyOf(scopedProjectKey(project.environmentId, project.id)))
      : task.repo.trim() || titleOf(SCRATCH_PROJECT_SCOPE_KEY);
  };
}
