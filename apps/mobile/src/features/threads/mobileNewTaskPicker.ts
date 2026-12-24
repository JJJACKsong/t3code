import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";

export interface MobileNewTaskPickerEnvironment {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}

export interface MobileNewTaskPickerCurrentProject {
  readonly project: EnvironmentProject;
  readonly environmentLabel: string | null;
}

export interface MobileNewTaskPickerScratchItem {
  readonly environmentId: EnvironmentId;
  readonly ready: boolean;
  readonly environmentLabel: string | null;
}

export interface MobileNewTaskPickerEnvironmentSection {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}

export interface MobileNewTaskPickerPlan {
  readonly preferredEnvironmentId: EnvironmentId | null;
  readonly pickableProjectCount: number;
  readonly quick: {
    readonly scratch: MobileNewTaskPickerScratchItem | null;
    readonly currentProject: MobileNewTaskPickerCurrentProject | null;
  } | null;
  readonly environmentSections: ReadonlyArray<MobileNewTaskPickerEnvironmentSection>;
}

export function resolveMobileNewTaskPreferredEnvironmentId(input: {
  readonly activeEnvironmentFilterId: EnvironmentId | null | undefined;
  readonly currentEnvironmentId: EnvironmentId | null | undefined;
  readonly defaultEnvironmentId: EnvironmentId | null | undefined;
}): EnvironmentId | null {
  return (
    input.activeEnvironmentFilterId ??
    input.currentEnvironmentId ??
    input.defaultEnvironmentId ??
    null
  );
}

export function matchesMobileNewTaskSearch(
  query: string,
  fields: {
    readonly environmentLabel: string;
    readonly title: string;
    readonly workspaceRoot: string;
  },
): boolean {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return true;
  const haystack =
    `${fields.environmentLabel} ${fields.title} ${fields.workspaceRoot}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function projectRecencyScore(project: EnvironmentProject): number {
  return (
    toSortableTimestamp(project.updatedAt) ??
    toSortableTimestamp(project.createdAt) ??
    Number.NEGATIVE_INFINITY
  );
}

function sortProjectsForPicker(
  projects: ReadonlyArray<EnvironmentProject>,
): ReadonlyArray<EnvironmentProject> {
  return [...projects].sort((left, right) => {
    const leftPinned = left.pinnedAt != null ? 1 : 0;
    const rightPinned = right.pinnedAt != null ? 1 : 0;
    if (leftPinned !== rightPinned) return rightPinned - leftPinned;
    const scoreDiff = projectRecencyScore(right) - projectRecencyScore(left);
    if (scoreDiff !== 0) return scoreDiff;
    const titleDiff = left.title.localeCompare(right.title);
    if (titleDiff !== 0) return titleDiff;
    return `${left.environmentId}:${left.id}`.localeCompare(`${right.environmentId}:${right.id}`);
  });
}

export function planMobileNewTaskPicker(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly environments: ReadonlyArray<MobileNewTaskPickerEnvironment>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "scratchWorkspaceRoot">>;
  readonly activeEnvironmentFilterId?: EnvironmentId | null;
  readonly currentProject?: EnvironmentProject | null;
  readonly defaultEnvironmentId?: EnvironmentId | null;
  readonly scratchOption: {
    readonly environmentId: EnvironmentId;
    readonly ready: boolean;
  } | null;
  readonly reservedDestinationProject?: EnvironmentProject | null;
  readonly searchText: string;
  readonly fallbackEnvironmentLabel?: (environmentId: EnvironmentId) => string;
}): MobileNewTaskPickerPlan {
  const pickableProjects = sortProjectsForPicker(
    input.projects.filter(
      (project) =>
        project.archivedAt == null &&
        !isScratchProject(
          project,
          input.serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot,
        ),
    ),
  );

  const labelByEnvironmentId = new Map<EnvironmentId, string>();
  const orderedEnvironmentIds: EnvironmentId[] = [];
  for (const environment of input.environments) {
    if (!labelByEnvironmentId.has(environment.environmentId)) {
      labelByEnvironmentId.set(environment.environmentId, environment.environmentLabel);
      orderedEnvironmentIds.push(environment.environmentId);
    }
  }
  for (const project of pickableProjects) {
    if (!labelByEnvironmentId.has(project.environmentId)) {
      labelByEnvironmentId.set(
        project.environmentId,
        input.fallbackEnvironmentLabel?.(project.environmentId) ?? String(project.environmentId),
      );
      orderedEnvironmentIds.push(project.environmentId);
    }
  }

  const currentNonScratchProject =
    input.currentProject != null &&
    input.currentProject.archivedAt == null &&
    !isScratchProject(
      input.currentProject,
      input.serverConfigs.get(input.currentProject.environmentId)?.scratchWorkspaceRoot,
    )
      ? (pickableProjects.find(
          (candidate) =>
            candidate.environmentId === input.currentProject!.environmentId &&
            candidate.id === input.currentProject!.id,
        ) ?? null)
      : null;

  const preferredEnvironmentId = resolveMobileNewTaskPreferredEnvironmentId({
    activeEnvironmentFilterId: input.activeEnvironmentFilterId,
    currentEnvironmentId: currentNonScratchProject?.environmentId,
    defaultEnvironmentId: input.defaultEnvironmentId,
  });

  const sortedEnvironmentIds =
    preferredEnvironmentId !== null && labelByEnvironmentId.has(preferredEnvironmentId)
      ? [
          preferredEnvironmentId,
          ...orderedEnvironmentIds.filter(
            (environmentId) => environmentId !== preferredEnvironmentId,
          ),
        ]
      : orderedEnvironmentIds;

  const searching = input.searchText.trim().length > 0;
  const quickScratch: MobileNewTaskPickerScratchItem | null =
    !searching &&
    input.reservedDestinationProject === null &&
    input.scratchOption !== null &&
    pickableProjects.length > 0
      ? {
          environmentId: input.scratchOption.environmentId,
          ready: input.scratchOption.ready,
          environmentLabel: labelByEnvironmentId.get(input.scratchOption.environmentId) ?? null,
        }
      : null;
  const quickCurrent: MobileNewTaskPickerCurrentProject | null =
    !searching && input.reservedDestinationProject == null && currentNonScratchProject !== null
      ? {
          project: currentNonScratchProject,
          environmentLabel:
            labelByEnvironmentId.get(currentNonScratchProject.environmentId) ?? null,
        }
      : null;

  const quick =
    quickScratch !== null || quickCurrent !== null
      ? {
          scratch: quickScratch,
          currentProject: quickCurrent,
        }
      : null;

  const projectsByEnvironment = new Map<EnvironmentId, EnvironmentProject[]>();
  for (const project of pickableProjects) {
    if (
      quickCurrent !== null &&
      project.environmentId === quickCurrent.project.environmentId &&
      project.id === quickCurrent.project.id
    ) {
      continue;
    }
    const environmentLabel = labelByEnvironmentId.get(project.environmentId) ?? "";
    if (
      !matchesMobileNewTaskSearch(input.searchText, {
        environmentLabel,
        title: project.title,
        workspaceRoot: project.workspaceRoot,
      })
    ) {
      continue;
    }
    const bucket = projectsByEnvironment.get(project.environmentId);
    if (bucket) bucket.push(project);
    else projectsByEnvironment.set(project.environmentId, [project]);
  }

  const environmentSections: MobileNewTaskPickerEnvironmentSection[] = [];
  for (const environmentId of sortedEnvironmentIds) {
    const projects = projectsByEnvironment.get(environmentId);
    if (!projects || projects.length === 0) continue;
    environmentSections.push({
      environmentId,
      environmentLabel: labelByEnvironmentId.get(environmentId) ?? String(environmentId),
      projects,
    });
  }

  return {
    preferredEnvironmentId,
    pickableProjectCount: pickableProjects.length,
    quick,
    environmentSections,
  };
}
