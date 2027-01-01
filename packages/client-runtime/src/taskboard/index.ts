import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";
export {
  buildSidebarTodayTimeline,
  formatLocalDayKey,
  groupTaskboardActivityByDay,
  summarizeActivityItem,
  type SidebarTodayTimelineEntry,
  type TaskboardActivityDaySection,
  type TaskboardActivityGroup,
} from "./activity.ts";
export {
  indexTaskThreads,
  taskCompositeKey,
  parseTaskCompositeKey,
  isTaskboardUnsupportedError,
  isTaskboardRevisionConflictError,
  type RemoteWorkAttemptsSummary,
  summarizeRemoteWorkAttempts,
  taskMoveGroups,
  computeColumnReorder,
  taskWaitingForUser,
  compareTaskAttention,
  type QuickEntryParseResult,
  parseMobileQuickEntry,
  parseQuickEntryInput,
  resolveTargetProjectForTask,
  type TaskThreadRelaySummary,
  type TaskTimelineProjection,
  projectTaskTimeline,
  isSafeHttpUrl,
  isStaleDoingTask,
  formatTaskRelativeTime,
  remoteWorkLabel,
  buildTaskThreadTitle,
  buildTaskRelayPrompt,
  type TaskboardSummaryMetrics,
  computeTaskboardSummary,
  type ClosePrOption,
  type ClosePrTargetRepository,
  type ClosePrUrlDefaults,
  resolveClosePrUrlDefaults,
  type CloseCommitDefault,
  resolveCloseCommitDefault,
  type TaskboardEnvironmentOption,
  mergeTaskboardEnvironmentOptions,
  type ActiveTaskboardEnvironmentResolution,
  resolveActiveTaskboardEnvironment,
  formatTaskboardLinksSummary,
  isTaskMatchingThreadRepository,
  matchTaskForThread,
  matchTasksForThread,
} from "./logic.ts";
export {
  buildSessionTaskTree,
  type BuildSessionTaskTreeInput,
  type SessionTaskTree,
  type SessionTaskTreeAgentNode,
  type SessionTaskTreeCompleted,
  type SessionTaskTreeProject,
  type SessionTaskTreeTaskAvailability,
  type SessionTaskTreeTaskGroup,
} from "./sessionTaskTree.ts";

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
  const remoteRevision = Atom.family((_key: string) => Atom.make(0));
  const remoteKey = (environmentId: EnvironmentId, targetEnvironmentId: EnvironmentId) =>
    JSON.stringify([environmentId, targetEnvironmentId]);
  const refreshTrigger = ({
    environmentId,
    input,
  }: {
    environmentId: EnvironmentId;
    input: { targetEnvironmentId?: EnvironmentId | undefined };
  }) =>
    input.targetEnvironmentId === undefined || input.targetEnvironmentId === environmentId
      ? snapshot(environmentId)
      : remoteRevision(remoteKey(environmentId, input.targetEnvironmentId));
  const onSuccess = (
    {
      environmentId,
      input,
    }: { environmentId: EnvironmentId; input: { targetEnvironmentId?: EnvironmentId | undefined } },
    registry: AtomRegistry.AtomRegistry,
  ) =>
    Effect.sync(() => {
      if (input.targetEnvironmentId !== undefined && input.targetEnvironmentId !== environmentId)
        registry.update(
          remoteRevision(remoteKey(environmentId, input.targetEnvironmentId)),
          (revision) => revision + 1,
        );
    });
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
    activity: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "taskboard:activity",
      tag: WS_METHODS.taskboardActivity,
      refreshTrigger,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:create",
      tag: WS_METHODS.taskboardCreate,
      scheduler,
      concurrency,
      onSuccess,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:update",
      tag: WS_METHODS.taskboardUpdate,
      scheduler,
      concurrency,
      onSuccess,
    }),
    reorder: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:reorder",
      tag: WS_METHODS.taskboardReorder,
      scheduler,
      concurrency,
      onSuccess,
    }),
    claim: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:claim",
      tag: WS_METHODS.taskboardClaim,
      scheduler,
      concurrency,
      onSuccess,
    }),
    commit: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:commit",
      tag: WS_METHODS.taskboardCommit,
      scheduler,
      concurrency,
      onSuccess,
    }),
    note: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:note",
      tag: WS_METHODS.taskboardNote,
      scheduler,
      concurrency,
      onSuccess,
    }),
    park: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:park",
      tag: WS_METHODS.taskboardPark,
      scheduler,
      concurrency,
      onSuccess,
    }),
    close: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:close",
      tag: WS_METHODS.taskboardClose,
      scheduler,
      concurrency,
      onSuccess,
    }),
    reopen: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:reopen",
      tag: WS_METHODS.taskboardReopen,
      scheduler,
      concurrency,
      onSuccess,
    }),
    delete: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:delete",
      tag: WS_METHODS.taskboardDelete,
      scheduler,
      concurrency,
      onSuccess,
    }),
    linkAdd: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:linkAdd",
      tag: WS_METHODS.taskboardLinkAdd,
      scheduler,
      concurrency,
      onSuccess,
    }),
    linkRemove: createEnvironmentRpcCommand(runtime, {
      label: "taskboard:linkRemove",
      tag: WS_METHODS.taskboardLinkRemove,
      scheduler,
      concurrency,
      onSuccess,
    }),
  };
}
