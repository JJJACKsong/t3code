import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SidebarProjectGroupingMode } from "@t3tools/contracts/settings";
import { foldLatinDiacritics } from "@t3tools/shared/path";
import { mSource, type M } from "gt-i18n";

import { buildHomeProjectScopes, sortHomeProjectScopes } from "./homeProjectScopes.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import { isPickableProjectMember, selectGroupDefaultProject } from "./projectGrouping.ts";
import { isScratchProject } from "./projects.ts";

/** A project as one machine has it. */
export interface MachineProject {
  readonly key: string;
  readonly title: string;
  /** Its folders on that machine, the usual one first. */
  readonly folders: readonly [EnvironmentProject, ...ReadonlyArray<EnvironmentProject>];
}

/** What new work on one machine can go into, the last used first. "No project" is not among them. */
export function machineProjects(
  input: {
    readonly environmentId: EnvironmentId;
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
    readonly scratchWorkspaceRoot: string | null | undefined;
  },
  resolve: M = mSource,
): ReadonlyArray<MachineProject> {
  const scopes = buildHomeProjectScopes(
    {
      projects: input.projects.filter(
        (project) =>
          isPickableProjectMember(project) &&
          !isScratchProject(project, input.scratchWorkspaceRoot),
      ),
      environmentId: input.environmentId,
      projectGroupingMode: input.projectGroupingMode,
    },
    resolve,
  );
  return sortHomeProjectScopes({
    scopes,
    threads: input.threads,
    pendingTasks: [],
    projectSortOrder: "updated_at",
  }).map(({ key, title, projects, representative }) => {
    const usual = selectGroupDefaultProject(projects) ?? representative;
    return {
      key,
      title,
      folders: [usual, ...projects.filter((project) => project !== usual)],
    };
  });
}

/** Whether a project answers to what was typed, by its name or by where it is. */
export function machineProjectMatches(project: MachineProject, typed: string): boolean {
  const fold = (text: string) => foldLatinDiacritics(text).toLowerCase();
  const query = fold(typed.trim());
  return [
    project.title,
    ...project.folders.flatMap(({ title, workspaceRoot }) => [title, workspaceRoot]),
  ].some((text) => fold(text).includes(query));
}

/** The machine a choice of project opens on: the first of `wanted` there is, else one in reach. */
export function startingMachine(
  machines: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly offline: boolean }>,
  wanted: ReadonlyArray<string | null | undefined>,
): EnvironmentId | null {
  const known = wanted.flatMap((id) => machines.filter((machine) => machine.environmentId === id));
  return (
    (known[0] ?? machines.find(({ offline }) => !offline) ?? machines[0])?.environmentId ?? null
  );
}
