import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useCallback, useMemo } from "react";

import { workspacesAtom, type WorkspaceNames } from "./workspaces";

/** What every page calls a workspace. */
export function useWorkspaceTitle(): WorkspaceNames["titleOf"] {
  const gt = useGT();
  const { byKey } = useAtomValue(workspacesAtom);
  const looseChats = gt({ context: "name for the chats that belong to no project" })`Loose chats`;
  return useCallback((key) => byKey.get(key)?.title ?? looseChats, [byKey, looseChats]);
}

export function useWorkspaceNames(
  selectedEnvironmentId: EnvironmentId | null,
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
