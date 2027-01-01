import type { NavigationState } from "@react-navigation/native";
import { androidWorkspaceNavigationState } from "../../../lib/android-workspace-navigation";
import {
  isSettingsRoute,
  settingsNavigationState,
  settingsOpenIn,
} from "../../settings/settings-navigation";
import type { PhoneHomeTab } from "../../home/phone/phoneHomeNavigation";
import type { WorkspaceTab } from "./workspace-tabs-state";
import { rememberedSettingsPage, workspaceSelectionsIn } from "./workspace-tab-navigation";

/** Settings joins the two list tabs as a top-level Android destination. */
export type AndroidWorkspaceNavigationTab = WorkspaceTab | "settings";

export interface WorkspaceSelection {
  readonly tab: WorkspaceTab;
  readonly phone?: PhoneHomeTab | "dismiss";
}

const WORKSPACE_ROUTES = new Set(["Home", "Thread", "RoomChat", "PullRequest", "Issue"]);

/** The Settings tab resets over Home alone so stale chat and PR history is dropped. */
export function androidWorkspaceTabNavigationState(
  state: NavigationState,
  destination: WorkspaceSelection | "settings",
  columns = false,
) {
  if (destination !== "settings") {
    return androidWorkspaceNavigationState(state, { workspaceSelection: destination });
  }
  const page = columns
    ? rememberedSettingsPage(workspaceSelectionsIn(state.routes, {}))
    : undefined;
  const current = state.routes.find((route) => route.name === page);
  return settingsNavigationState(state, page, current?.params);
}

/** Settings stays selected while one of its pages is the topmost workspace route. */
export function androidWorkspaceSettingsOpen(state: NavigationState): boolean {
  return settingsOpenIn(
    state.routes
      .slice(0, state.index + 1)
      .filter((route) => WORKSPACE_ROUTES.has(route.name) || isSettingsRoute(route.name)),
  );
}

/** True when SettingsArchive was pushed directly from Home/More without a Settings root route. */
export function androidStandaloneArchiveOpen(state: NavigationState): boolean {
  const routes = state.routes
    .slice(0, state.index + 1)
    .filter((route) => WORKSPACE_ROUTES.has(route.name) || isSettingsRoute(route.name));
  return !settingsOpenIn(routes) && routes.at(-1)?.name === "SettingsArchive";
}
