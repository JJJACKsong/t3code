import { createTaskboardEnvironmentAtoms } from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { connectionAtomRuntime } from "../connection/runtime";
import {
  SIDEBAR_ENVIRONMENT_SCOPE_LOCAL,
  SIDEBAR_ENVIRONMENT_SCOPE_STORAGE_KEY,
  resolveSidebarEnvironmentScope,
} from "../components/sidebar/sidebarFilters.logic";
import { useLocalStorage } from "../hooks/useLocalStorage";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useQuietThreadShells } from "../state/entities";
import { countTasksWaitingOnUser, resolveDefaultTaskboardEnvironmentId } from "./taskboard.logic";

export const taskboardEnvironment = createTaskboardEnvironmentAtoms(connectionAtomRuntime);

const EMPTY_TASKBOARD_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial()).pipe(
  Atom.withLabel("web-taskboard:empty-snapshot"),
);

export function useDefaultTaskboardEnvironmentId(): EnvironmentId | null {
  const localId = useAtomValue(localEnvironmentIdAtom);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentIdentities = useEnvironmentIdentities();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const [storedEnvironmentScope] = useLocalStorage(
    SIDEBAR_ENVIRONMENT_SCOPE_STORAGE_KEY,
    SIDEBAR_ENVIRONMENT_SCOPE_LOCAL,
    Schema.String,
  );
  const scope = resolveSidebarEnvironmentScope({
    storedValue: storedEnvironmentScope,
    environments: environmentIdentities,
    localEnvironmentId: localId,
    primaryEnvironmentId,
  });
  return resolveDefaultTaskboardEnvironmentId({
    sidebarScopeEnvironmentId: scope.environmentId,
    localEnvironmentId: localId,
    primaryEnvironmentId,
    connectedEnvironmentIds,
  });
}

/** How many of the environment's in-progress tasks have stopped to wait for the user. */
export function useTaskboardWaitingOnUserCount(environmentId: EnvironmentId | null): number {
  const result = useAtomValue(
    environmentId === null
      ? EMPTY_TASKBOARD_SNAPSHOT_ATOM
      : taskboardEnvironment.snapshot(environmentId),
  );
  const threads = useQuietThreadShells();
  const tasks = AsyncResult.getOrElse(result, () => null)?.tasks ?? [];
  return countTasksWaitingOnUser(
    tasks,
    threads.filter((thread) => thread.environmentId === environmentId),
  );
}
