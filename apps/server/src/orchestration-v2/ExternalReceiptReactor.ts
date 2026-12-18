import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ServerConfig } from "../config.ts";
import { Scheduler } from "../scheduling/Scheduler.ts";
import { OrchestratorV2 } from "./Orchestrator.ts";
import { ProjectionStoreV2 } from "./ProjectionStore.ts";
import { collect, reportCommand } from "./ExternalReceipts.ts";

export const sweep = Effect.fn("ExternalReceiptReactor.sweep")(function* (stateDir: string) {
  const engine = yield* OrchestratorV2;
  const store = yield* ProjectionStoreV2;
  yield* collect(stateDir, (taskId, id, key, eventId, data) =>
    Effect.gen(function* () {
      const binding = yield* store.externalReceiptOwner(taskId, id);
      if (!binding) return false;
      if (!binding.finished)
        yield* engine.dispatch(reportCommand(binding.threadId, taskId, key, eventId, data));
      return true;
    }),
  );
});
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    yield* (yield* Scheduler).register("external-receipts", sweep(config.stateDir));
  }),
);
