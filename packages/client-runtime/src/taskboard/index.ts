import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";

export function createTaskboardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const snapshots = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "taskboard:snapshot",
    tag: WS_METHODS.taskboardSubscribe,
  });
  const snapshot = Atom.family((environmentId: EnvironmentId) =>
    snapshots({ environmentId, input: {} }),
  );
  const refreshTrigger = ({ environmentId }: { environmentId: EnvironmentId }) =>
    snapshot(environmentId);
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { environmentId: string }) => environmentId,
  };
  return {
    snapshot,
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "taskboard:list",
      tag: WS_METHODS.taskboardList,
      refreshTrigger,
    }),
    get: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "taskboard:get",
      tag: WS_METHODS.taskboardGet,
      refreshTrigger,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:create",
      tag: WS_METHODS.taskboardCreate,
      scheduler,
      concurrency,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:update",
      tag: WS_METHODS.taskboardUpdate,
      scheduler,
      concurrency,
    }),
    reorder: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:reorder",
      tag: WS_METHODS.taskboardReorder,
      scheduler,
      concurrency,
    }),
    claim: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:claim",
      tag: WS_METHODS.taskboardClaim,
      scheduler,
      concurrency,
    }),
    commit: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:commit",
      tag: WS_METHODS.taskboardCommit,
      scheduler,
      concurrency,
    }),
    note: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:note",
      tag: WS_METHODS.taskboardNote,
      scheduler,
      concurrency,
    }),
    park: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:park",
      tag: WS_METHODS.taskboardPark,
      scheduler,
      concurrency,
    }),
    close: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:close",
      tag: WS_METHODS.taskboardClose,
      scheduler,
      concurrency,
    }),
    reopen: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:reopen",
      tag: WS_METHODS.taskboardReopen,
      scheduler,
      concurrency,
    }),
    delete: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:delete",
      tag: WS_METHODS.taskboardDelete,
      scheduler,
      concurrency,
    }),
  };
}
