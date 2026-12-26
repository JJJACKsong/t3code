import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  TaskboardActiveStatus,
  TaskboardSnapshot,
  TaskboardTask,
} from "@t3tools/contracts/taskboard";
import { msg, useMessages } from "gt-react";
import { useContext, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { applyOptimisticColumnMove, computeColumnReorder } from "./taskboard.logic";
import { taskboardEnvironment } from "./taskboardAtoms";

type ActiveStatus = typeof TaskboardActiveStatus.Type;

/**
 * Moves a card to a column or a place in it, for drag and for the card menu alike. The board
 * shows the move at once and holds it until its next revision, which already contains it; a
 * move that fails puts the card back.
 */
export function useTaskMove(
  environmentId: EnvironmentId | null,
  snapshot: Pick<TaskboardSnapshot, "tasks" | "revision"> | null,
  waitingIds: ReadonlySet<number> = new Set(),
): {
  readonly tasks: ReadonlyArray<TaskboardTask>;
  readonly moveTask: (
    taskId: number,
    status: ActiveStatus,
    beforeTaskId: number | null,
    dropColumn?: readonly number[],
  ) => Promise<void>;
} {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [pendingMove, setPendingMove] = useState<{
    readonly revision: number;
    readonly taskId: number;
    readonly status: ActiveStatus;
    readonly orderedIds: ReadonlyArray<number>;
  } | null>(null);

  const snapshotTasks = snapshot?.tasks ?? [];
  const tasks =
    pendingMove !== null && snapshot?.revision === pendingMove.revision
      ? applyOptimisticColumnMove(snapshotTasks, pendingMove)
      : snapshotTasks;

  const moveTask = async (
    taskId: number,
    status: ActiveStatus,
    beforeTaskId: number | null,
    dropColumn?: readonly number[],
  ) => {
    if (environmentId === null || snapshot === null) return;
    const { orderedIds, changed } = computeColumnReorder({
      tasks,
      movingTaskId: taskId,
      waitingIds,
      dropColumn,
      targetStatus: status,
      beforeTaskId,
    });
    if (!changed) return;

    const move = { revision: snapshot.revision, taskId, status, orderedIds };
    setPendingMove(move);
    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.reorder,
      {
        environmentId,
        input: { id: taskId, status, orderedIds, actor: "user", envId: environmentId },
      },
      { label: "taskboard:reorder", reportFailure: false, reportDefect: true },
    );
    if (result._tag !== "Failure") return;
    setPendingMove((current) => (current === move ? null : current));
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg`Failed to reorder task`),
      });
    }
  };

  return { tasks, moveTask };
}
