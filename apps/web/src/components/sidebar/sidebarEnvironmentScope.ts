import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

import { readLocalStorageValue } from "../../hooks/useLocalStorage";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentSummaries } from "../../state/presentation";
import { localEnvironmentIdAtom, primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import {
  resolveSidebarEnvironmentScope,
  SIDEBAR_ENVIRONMENT_SCOPE_DEFAULT,
  SIDEBAR_ENVIRONMENT_SCOPE_STORAGE_KEY,
  sidebarScopeExcludedEnvironmentIds,
} from "./sidebarFilters.logic";

/** The machines the sidebar hides right now, for commands that act outside it. */
export function readSidebarExcludedEnvironmentIds(): ReadonlySet<EnvironmentId> {
  const environments = appAtomRegistry.get(environmentSummaries.identitiesAtom);
  // With one machine the sidebar shows no switcher and filters nothing.
  if (environments.length < 2) return new Set();
  const { environmentId } = resolveSidebarEnvironmentScope({
    storedValue: readLocalStorageValue(
      SIDEBAR_ENVIRONMENT_SCOPE_STORAGE_KEY,
      SIDEBAR_ENVIRONMENT_SCOPE_DEFAULT,
      Schema.String,
    ),
    environments,
    localEnvironmentId: appAtomRegistry.get(localEnvironmentIdAtom),
    primaryEnvironmentId: appAtomRegistry.get(primaryEnvironmentIdAtom),
  });
  return sidebarScopeExcludedEnvironmentIds(environmentId, environments);
}
