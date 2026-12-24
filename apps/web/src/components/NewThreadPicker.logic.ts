import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";

import type { Project } from "../types";
import {
  enumerateCommandPaletteItems,
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
} from "./CommandPalette.logic";

export const NEW_THREAD_IN_GROUP = "projects";
const NEW_THREAD_IN_GROUP_PREFIX = "new-thread-in:";
export const NEW_THREAD_IN_QUICK_GROUP = `${NEW_THREAD_IN_GROUP_PREFIX}quick`;
export const NEW_THREAD_NO_PROJECT_VALUE = "new-thread-in:no-project";

export function newThreadInEnvironmentGroupValue(environmentId: EnvironmentId): string {
  return `${NEW_THREAD_IN_GROUP_PREFIX}env:${environmentId}`;
}

export function isNewThreadInGroupValue(value: string): boolean {
  return value === NEW_THREAD_IN_GROUP || value.startsWith(NEW_THREAD_IN_GROUP_PREFIX);
}

export function resolveNewThreadPreferredEnvironmentId(input: {
  readonly activeSidebarEnvironmentId: EnvironmentId | null;
  readonly currentProjectEnvironmentId: EnvironmentId | null;
  readonly defaultLocalEnvironmentId: EnvironmentId | null;
}): EnvironmentId | null {
  return (
    input.activeSidebarEnvironmentId ??
    input.currentProjectEnvironmentId ??
    input.defaultLocalEnvironmentId
  );
}

export function buildNewThreadProjectSearchTerms(input: {
  readonly title: string;
  readonly workspaceRoot: string;
  readonly repositoryName?: string | null | undefined;
  readonly environmentLabel?: string | null | undefined;
}): string[] {
  const raw = [
    input.title,
    input.workspaceRoot,
    input.repositoryName ?? "",
    input.environmentLabel ?? "",
    input.environmentLabel ? `${input.environmentLabel} ${input.title}` : "",
    input.environmentLabel ? `${input.title} ${input.environmentLabel}` : "",
  ];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const term of raw) {
    const trimmed = term.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    terms.push(trimmed);
  }
  return terms;
}

export function buildNewThreadNoProjectSearchTerms(environmentLabel?: string | null): string[] {
  const base = ["no project", "without project", "none"];
  const label = environmentLabel?.trim();
  if (!label) return base;
  return [...base, label, `${label} no project`, `no project ${label}`];
}

export interface NewThreadPickerEnvironmentSection {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly projects: ReadonlyArray<Project>;
}

export interface NewThreadPickerPlan {
  readonly noProjectEnvironmentId: EnvironmentId | null;
  readonly currentProject: Project | null;
  readonly environmentSections: ReadonlyArray<NewThreadPickerEnvironmentSection>;
}

export function planNewThreadPickerSections(input: {
  readonly projects: ReadonlyArray<Project>;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly preferredEnvironmentId: EnvironmentId | null;
  readonly currentProjectRef: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  } | null;
  readonly scratchEnvironmentId: EnvironmentId | null;
  readonly isScratch: (project: Project) => boolean;
  readonly fallbackEnvironmentLabel: (environmentId: EnvironmentId) => string;
}): NewThreadPickerPlan {
  const pickableProjects = input.projects
    .filter((project) => isPickableProjectMember(project) && !input.isScratch(project))
    .toSorted((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));

  const currentProject =
    input.currentProjectRef === null
      ? null
      : (pickableProjects.find(
          (project) =>
            project.environmentId === input.currentProjectRef?.environmentId &&
            project.id === input.currentProjectRef?.projectId,
        ) ?? null);

  const knownEnvironments: Array<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }> = [];
  const seenEnvironmentIds = new Set<EnvironmentId>();

  for (const environment of input.environments) {
    if (seenEnvironmentIds.has(environment.environmentId)) continue;
    seenEnvironmentIds.add(environment.environmentId);
    knownEnvironments.push(environment);
  }
  for (const project of pickableProjects) {
    if (seenEnvironmentIds.has(project.environmentId)) continue;
    seenEnvironmentIds.add(project.environmentId);
    knownEnvironments.push({
      environmentId: project.environmentId,
      label: input.fallbackEnvironmentLabel(project.environmentId),
    });
  }

  const orderedEnvironments =
    input.preferredEnvironmentId !== null && seenEnvironmentIds.has(input.preferredEnvironmentId)
      ? [
          ...knownEnvironments.filter(
            (environment) => environment.environmentId === input.preferredEnvironmentId,
          ),
          ...knownEnvironments.filter(
            (environment) => environment.environmentId !== input.preferredEnvironmentId,
          ),
        ]
      : knownEnvironments;

  const projectsByEnvironment = new Map<EnvironmentId, Project[]>();
  for (const project of pickableProjects) {
    if (
      currentProject !== null &&
      project.environmentId === currentProject.environmentId &&
      project.id === currentProject.id
    ) {
      continue;
    }
    const bucket = projectsByEnvironment.get(project.environmentId);
    if (bucket) bucket.push(project);
    else projectsByEnvironment.set(project.environmentId, [project]);
  }

  const environmentSections: NewThreadPickerEnvironmentSection[] = [];
  for (const environment of orderedEnvironments) {
    const projects = projectsByEnvironment.get(environment.environmentId);
    if (!projects || projects.length === 0) continue;
    environmentSections.push({
      environmentId: environment.environmentId,
      label: environment.label,
      projects,
    });
  }

  return {
    noProjectEnvironmentId: input.scratchEnvironmentId,
    currentProject,
    environmentSections,
  };
}

export function enumerateNewThreadPickerGroups(
  groups: ReadonlyArray<CommandPaletteGroup>,
  excludedValues: ReadonlySet<string> = new Set(),
): CommandPaletteGroup[] {
  const eligibleItems: CommandPaletteActionItem[] = [];
  for (const group of groups) {
    for (const item of group.items) {
      if (item.kind === "action" && !excludedValues.has(item.value)) {
        eligibleItems.push(item);
      }
    }
  }
  const jumpItems = new Map(
    enumerateCommandPaletteItems(eligibleItems).map((item) => [item.value, item] as const),
  );
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) => jumpItems.get(item.value) ?? item),
  }));
}
