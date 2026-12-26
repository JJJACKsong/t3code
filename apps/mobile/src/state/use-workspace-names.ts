import { useAtomValue } from "@effect/atom-react";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useCallback, useMemo } from "react";

import { threadWorkspaceKey, workspacesAtom, type WorkspaceNames } from "./workspaces";

/** What every page calls a workspace. */
export function useWorkspaceTitle(): WorkspaceNames["titleOf"] {
  const gt = useGT();
  const { byKey } = useAtomValue(workspacesAtom);
  const looseChats = gt({ context: "name for the chats that belong to no project" })`Loose chats`;
  return useCallback((key) => byKey.get(key)?.title ?? looseChats, [byKey, looseChats]);
}

export function useWorkspaceNames(
  selectedEnvironmentId: string | null,
  environments: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>,
): WorkspaceNames {
  const titleOf = useWorkspaceTitle();
  const { byKey } = useAtomValue(workspacesAtom);
  return useMemo(() => {
    const labels = new Map(
      environments.map((environment) => [environment.environmentId, environment.label]),
    );
    return {
      titleOf,
      machineOf: (workspaceKey, environmentId) =>
        selectedEnvironmentId === null && (byKey.get(workspaceKey)?.machineCount ?? 1) > 1
          ? (labels.get(environmentId) ?? null)
          : null,
    };
  }, [byKey, environments, selectedEnvironmentId, titleOf]);
}

interface ProjectPlace {
  /** Null for a project that is in no workspace here. */
  readonly workspaceKey: string | null;
  /** The workspace, led by the machine where that tells two of a kind apart. */
  readonly title: string;
}

/** Where something a project holds belongs; `fallback` names it when no workspace does. */
export function useProjectPlace(
  selectedEnvironmentId: string | null,
  environments: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>,
) {
  const workspaces = useAtomValue(workspacesAtom);
  const names = useWorkspaceNames(selectedEnvironmentId, environments);
  return (
    item: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
    fallback: string,
  ): ProjectPlace => {
    const key = threadWorkspaceKey(workspaces, item);
    if (key === SCRATCH_PROJECT_SCOPE_KEY) return { workspaceKey: null, title: fallback };
    const machine = names.machineOf(key, item.environmentId);
    const title = names.titleOf(key);
    return { workspaceKey: key, title: machine ? `${machine} · ${title}` : title };
  };
}
