import { CommandId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { readStalledTask, stallMessagePrefix, stallThresholdMs } from "./delegatedTaskStall.ts";

export const sweep = Effect.fn("DelegatedTaskStallReactor.sweep")(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const threshold = yield* stallThresholdMs;
  const cutoff = (yield* Clock.currentTimeMillis) - threshold;
  const watches = yield* store.listDelegatedStallWatches();
  for (const { threadId, runId, queuedMessage, requestedAt } of watches) {
    yield* Effect.gen(function* () {
      if (queuedMessage !== null) {
        const message = yield* store.getRunMessage(threadId, runId);
        const source = message?.notification?.source;
        if (
          source?.kind !== "delegated_task" ||
          !source.childThreadId ||
          message?.id !== queuedMessage
        )
          return;
        const childRunId = RunId.make(queuedMessage.slice(stallMessagePrefix.length));
        const task = yield* readStalledTask(
          store,
          source.childThreadId,
          childRunId,
          Date.parse(requestedAt),
        );
        if (task && source.taskIds.includes(task.id)) return;
        yield* engine.dispatch({
          type: "queued-run.cancel",
          threadId,
          runId,
          commandId: CommandId.make(`server:delegated-task-stall-cancel:${childRunId}`),
        });
        return;
      }
      if (Date.parse(requestedAt) >= cutoff) return;
      const task = yield* readStalledTask(store, threadId, runId, cutoff);
      if (task === undefined) return;
      // Dispatch rechecks the live child under the parent lock and again before a queued turn starts.
      yield* engine.dispatch({
        type: "message.dispatch",
        threadId: task.threadId,
        commandId: CommandId.make(`server:delegated-task-stall:${runId}`),
        messageId: MessageId.make(`${stallMessagePrefix}${runId}`),
        text: `Delegated task ${task.id} (child ${threadId}, run ${runId}) has had no provider activity for over ${threshold / 60000} minutes. Diagnose with task_status before intervening. Silence alone does not establish failure. Check recoveryCount (currently ${task.recoveryCount ?? 0}). Allow at most one recovery attempt and record recoveryCount 1 if reassigning. No automatic stop or reassignment occurred.`,
        notification: {
          source: { kind: "delegated_task", taskIds: [task.id], childThreadId: threadId },
          outcome: "updated",
          summary: "Delegated task may have stalled",
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Checking delegated task inactivity failed", { threadId, runId, cause }),
      ),
    );
  }
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* (yield* Scheduler.Scheduler).register("delegated-task-stall", sweep());
  }),
);
