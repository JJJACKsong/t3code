import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";

import { useServerConfigs } from "../../../state/entities";
import { readNewThreadProject } from "../../../state/new-thread-project";
import { threadRowPermissionsAtom } from "../../../state/thread-row-permissions-atom";
import { workspacesAtom } from "../../../state/workspaces";
import { useSettingsEnvironmentFilter } from "../../settings/settings-environment-filter";
import { openSettings } from "../../settings/settings-navigation";
import { useOrganizeProject } from "../../settings/useOrganizeProject";
import type { HomeListSource } from "../useHomeListSource";

/** What holding a workspace's heading offers. Each is also reached from a page of its own. */
export function useWorkspaceActions(
  list: HomeListSource,
  onNewTaskIn: (project: EnvironmentProject) => void,
) {
  const gt = useGT();
  const navigation = useNavigation();
  const { byKey } = useAtomValue(workspacesAtom);
  const permissions = useAtomValue(threadRowPermissionsAtom);
  const configs = useServerConfigs();
  const { isOrganizing, organize } = useOrganizeProject();
  const { selectProject } = useSettingsEnvironmentFilter();
  const connected = new Set(
    list.environments.flatMap(({ connectionState, environmentId }) =>
      connectionState === "connected" ? [environmentId] : [],
    ),
  );
  const actionsOf = (workspaceKey: string): ReadonlyArray<MenuAction> => {
    const scope = byKey.get(workspaceKey)?.scope;
    if (!scope) return [];
    const loose = workspaceKey === SCRATCH_PROJECT_SCOPE_KEY;
    const offline = scope.projects.some((project) => !connected.has(project.environmentId));
    // Older servers drop the pin, so their projects do not offer it.
    const pinnable =
      !loose &&
      scope.projects.every(
        ({ environmentId }) =>
          !connected.has(environmentId) ||
          (permissions.get(environmentId)?.canOperateThread === true &&
            configs.get(environmentId)?.environment.capabilities.projectOrganization === true),
      );
    return [
      {
        id: "new",
        title: gt({ context: "menu on a workspace: hand the agents something new" })`New task here`,
        image: "square.and.pencil",
      },
      ...(scope.archived
        ? []
        : [
            {
              id: "only",
              title: gt({ context: "menu on a workspace: hide the others" })`Show only this`,
              image: "line.3.horizontal.decrease",
            },
          ]),
      ...(pinnable
        ? [
            {
              id: "pin",
              title: scope.pinned
                ? gt({ context: "verb, keep the project at the top" })`Unpin`
                : gt({ context: "verb, keep the project at the top" })`Pin`,
              image: scope.pinned ? "pin.slash" : "pin",
              ...(offline
                ? {
                    subtitle: gt`Connect every machine with this project to change this.`,
                    attributes: { disabled: true },
                  }
                : { attributes: { disabled: isOrganizing } }),
            },
          ]
        : []),
      ...(loose
        ? []
        : [
            {
              id: "settings",
              title: gt({ context: "menu on a workspace" })`Project settings`,
              image: "gearshape",
            },
          ]),
    ];
  };
  const act = (workspaceKey: string, action: string) => {
    const scope = byKey.get(workspaceKey)?.scope;
    if (!scope) return;
    if (action === "new") {
      const here = scope.projects.find(
        (project) => project.environmentId === list.selectedEnvironmentId,
      );
      onNewTaskIn(readNewThreadProject(here ?? scope.representative));
    } else if (action === "only") {
      list.onProjectChange(workspaceKey);
    } else if (action === "pin") {
      void organize(scope.projects, { pinned: !scope.pinned });
    } else if (action === "settings") {
      openSettings(navigation, "SettingsProjectOverview");
      // The choice only holds while Settings is open.
      selectProject(workspaceKey);
    }
  };
  return { actionsOf, act };
}
