import { RegistryContext } from "@effect/atom-react";
import { isAtomCommandInterrupted, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardTask } from "@t3tools/contracts/taskboard";
import { useGT } from "gt-react";
import { useContext } from "react";

import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { showUndoToast } from "~/lib/undoToast";
import { taskboardEnvironment } from "./taskboardAtoms";

export type TaskQuickStatus = "done" | "parked" | "todo";

/** One-click status changes from a card. Each takes effect at once and offers Undo. */
export function useTaskQuickAction(
  environmentId: EnvironmentId | null,
  tasks: ReadonlyArray<TaskboardTask>,
) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const options = { label: "taskboard:quick-action", reportFailure: false, reportDefect: true };

  const undo = useStableCallback(async (previous: TaskboardTask, applied: TaskQuickStatus) => {
    if (environmentId === null) return;
    if (tasks.find((task) => task.id === previous.id)?.status !== applied) {
      toastManager.add({
        type: "info",
        title: gt`Task #${{ id: previous.id }} has changed since, so it was left as it is`,
      });
      return;
    }
    const result = await runAtomCommand(
      registry,
      taskboardEnvironment.update,
      {
        environmentId,
        input: {
          id: previous.id,
          status: previous.status,
          closeSummary: previous.closeSummary,
          ...(previous.status === "parked" ? { parkReason: previous.parkReason } : {}),
          actor: "user",
          envId: environmentId,
        },
      },
      options,
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({ type: "error", title: gt`Task update failed` });
    }
  });

  return async (id: number, status: TaskQuickStatus) => {
    const previous = tasks.find((task) => task.id === id);
    if (environmentId === null || !previous) return;
    const input = { id, actor: "user" as const, envId: environmentId };
    const result =
      status === "parked"
        ? await runAtomCommand(
            registry,
            taskboardEnvironment.park,
            { environmentId, input },
            options,
          )
        : await runAtomCommand(
            registry,
            taskboardEnvironment.update,
            { environmentId, input: { ...input, status } },
            options,
          );
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result))
        toastManager.add({ type: "error", title: gt`Task update failed` });
      return;
    }
    showUndoToast({
      title:
        status === "done"
          ? gt`Task marked done`
          : status === "parked"
            ? gt`Task parked`
            : gt`Task resumed`,
      description: `#${previous.id} ${previous.title}`,
      undoLabel: gt`Undo`,
      onUndo: () => void undo(previous, status),
    });
  };
}
