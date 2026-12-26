import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom } from "./preferences";
import {
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  resolveMobileProjectGroupingSettings,
} from "./project-grouping.logic";

export * from "./project-grouping.logic";

const settingsOf = (preferences: Atom.Type<typeof mobilePreferencesAtom>) =>
  AsyncResult.isSuccess(preferences)
    ? resolveMobileProjectGroupingSettings(preferences.value)
    : DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS;

export const projectGroupingModeAtom = Atom.make(
  (get) => settingsOf(get(mobilePreferencesAtom)).sidebarProjectGroupingMode,
).pipe(Atom.withLabel("mobile-project-grouping-mode"));

export function useMobileProjectGroupingSettings() {
  return settingsOf(useAtomValue(mobilePreferencesAtom));
}

export function readMobileProjectGroupingSettings() {
  return settingsOf(appAtomRegistry.get(mobilePreferencesAtom));
}
