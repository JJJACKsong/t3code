import {
  groupProjectByMachine,
  isPickableProjectMember,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { HomeProjectScope } from "../homeThreadList";
import {
  getProjectScopeSelectionTarget,
  workspaceFolderName,
} from "../../threads/new-task-project-selection";

export interface TaskPlace {
  readonly project: EnvironmentProject;
  /** Tells the folders of one repository on one machine apart; null where there is only one. */
  readonly folder: string | null;
}

/** Everywhere a repository's work can go, each machine's usual folder ahead of its others. */
export function taskPlaces(projects: ReadonlyArray<EnvironmentProject>): ReadonlyArray<TaskPlace> {
  return groupProjectByMachine(projects).flatMap((usual): ReadonlyArray<TaskPlace> => {
    const folders = [
      usual,
      ...projects.filter(
        (project) =>
          project !== usual &&
          project.environmentId === usual.environmentId &&
          isPickableProjectMember(project),
      ),
    ];
    if (folders.length === 1) return [{ project: usual, folder: null }];
    const names = folders.map(({ workspaceRoot }) => workspaceFolderName(workspaceRoot));
    return folders.map((project, index) => {
      const name = names[index];
      const unique = name && names.indexOf(name) === names.lastIndexOf(name);
      return { project, folder: unique ? name : project.workspaceRoot };
    });
  });
}

/** Where a workspace's work goes until the user picks another place, as in every project picker. */
export const usualTaskPlace = (
  scope: HomeProjectScope,
  environmentId: EnvironmentId | null,
  connected: ReadonlySet<EnvironmentId>,
): EnvironmentProject =>
  scope.archived
    ? scope.representative
    : getProjectScopeSelectionTarget(scope, environmentId, connected);
