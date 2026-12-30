import { useAtomValue } from "@effect/atom-react";
import { taskCompositeKey } from "@t3tools/client-runtime/taskboard";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSeatView } from "@t3tools/contracts/room";
import type { TaskboardSnapshot, TaskboardTask } from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { taskboardEnvironment } from "../../state/taskboard";
import { taskboardUnsupported } from "../taskboard/taskboard-mobile";

export interface RoomScopedTask {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string | undefined;
  readonly task: TaskboardTask;
}

const roomTaskboardSnapshotsAtom = Atom.family((idsKey: string) => {
  const ids = idsKey ? idsKey.split("\0").map((id) => EnvironmentId.make(id)) : [];
  return Atom.make(
    (get): ReadonlyMap<EnvironmentId, AsyncResult.AsyncResult<TaskboardSnapshot, unknown>> => {
      const results = new Map<EnvironmentId, AsyncResult.AsyncResult<TaskboardSnapshot, unknown>>();
      for (const environmentId of ids) {
        results.set(environmentId, get(taskboardEnvironment.snapshot(environmentId)));
      }
      return results;
    },
  ).pipe(Atom.withLabel("mobile-rooms:taskboard-snapshots"));
});

/**
 * Safely subscribes to taskboard snapshots for the room host and all unique seat environments.
 * Failures or unsupported older servers never block room chat rendering or sending.
 */
export function useRoomTaskboards(
  host: EnvironmentId,
  seats: ReadonlyArray<
    Pick<ProjectRoomSeatView, "environmentId" | "environmentLabel" | "threadId">
  >,
) {
  const { idsKey, labelsByEnv, seatThreadKeys } = useMemo(() => {
    const labels = new Map<EnvironmentId, string>();
    const threadKeys = new Set<string>();
    const ids = new Set<EnvironmentId>([host]);
    for (const seat of seats) {
      ids.add(seat.environmentId);
      threadKeys.add(`${seat.environmentId}:${seat.threadId}`);
      if (seat.environmentLabel && !labels.has(seat.environmentId)) {
        labels.set(seat.environmentId, seat.environmentLabel);
      }
    }
    return {
      idsKey: [...ids].sort().join("\0"),
      labelsByEnv: labels,
      seatThreadKeys: threadKeys,
    };
  }, [host, seats]);

  const snapshots = useAtomValue(roomTaskboardSnapshotsAtom(idsKey));

  return useMemo(() => {
    const tasks: Array<
      TaskboardTask & {
        readonly environmentId: EnvironmentId;
        readonly environmentLabel?: string | undefined;
      }
    > = [];
    const inFlight: RoomScopedTask[] = [];
    const unsupportedEnvs: EnvironmentId[] = [];
    const failedEnvs: EnvironmentId[] = [];
    const envsByTaskId = new Map<number, Set<EnvironmentId>>();

    for (const [envId, result] of snapshots) {
      if (result._tag === "Failure") {
        if (taskboardUnsupported(result.cause)) unsupportedEnvs.push(envId);
        else failedEnvs.push(envId);
        continue;
      }
      const snapshot = AsyncResult.getOrElse(result, () => null);
      if (!snapshot) continue;
      const envLabel = labelsByEnv.get(envId);
      for (const task of snapshot.tasks) {
        const set = envsByTaskId.get(task.id) ?? new Set<EnvironmentId>();
        set.add(envId);
        envsByTaskId.set(task.id, set);
        tasks.push({
          ...task,
          environmentId: envId,
          ...(envLabel ? { environmentLabel: envLabel } : {}),
        });
        if (task.status === "doing") {
          inFlight.push({
            key: taskCompositeKey(envId, task.id),
            environmentId: envId,
            environmentLabel: envLabel,
            task,
          });
        }
      }
    }

    inFlight.sort((a, b) => {
      const aInRoom = seatThreadKeys.has(`${a.environmentId}:${a.task.currentThreadId.trim()}`);
      const bInRoom = seatThreadKeys.has(`${b.environmentId}:${b.task.currentThreadId.trim()}`);
      if (aInRoom !== bInRoom) return Number(bInRoom) - Number(aInRoom);
      return b.task.updatedAt.localeCompare(a.task.updatedAt) || a.task.id - b.task.id;
    });

    return {
      tasks,
      inFlight,
      hasCrossEnvSameId: (taskId: number) => (envsByTaskId.get(taskId)?.size ?? 0) > 1,
      unsupportedEnvs,
      failedEnvs,
    };
  }, [snapshots, labelsByEnv, seatThreadKeys]);
}
