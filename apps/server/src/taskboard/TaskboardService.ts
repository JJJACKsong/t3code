import * as C from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Store from "./TaskboardStore.ts";

export class TaskboardService extends Context.Service<
  TaskboardService,
  {
    readonly subscribe: () => Stream.Stream<C.TaskboardSnapshot>;
    readonly list: (
      input: C.TaskboardListInput,
    ) => Effect.Effect<C.TaskboardSnapshot, C.TaskboardError>;
    readonly get: (input: C.TaskboardRef) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly delete: (input: C.TaskboardRef) => Effect.Effect<void, C.TaskboardError>;
    readonly create: (
      input: C.TaskboardCreateInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly update: (
      input: C.TaskboardUpdateInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly reorder: (
      input: C.TaskboardReorderInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly claim: (
      input: C.TaskboardClaimInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly commit: (
      input: C.TaskboardCommitInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly note: (
      input: C.TaskboardNoteInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly park: (
      input: C.TaskboardParkInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly close: (
      input: C.TaskboardCloseInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly reopen: (
      input: C.TaskboardReopenInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly linkAdd: (
      input: C.TaskboardLinkMutationInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
    readonly linkRemove: (
      input: C.TaskboardLinkMutationInput,
    ) => Effect.Effect<C.TaskboardDetail, C.TaskboardError>;
  }
>()("t3/taskboard/TaskboardService") {}

const make = Effect.gen(function* () {
  const store = yield* Store.TaskboardStore;
  const state = yield* SubscriptionRef.make(yield* store.list({ status: "all" }));
  const semaphore = yield* Semaphore.make(1);
  // A write and its published snapshot stay ordered even when WS and MCP write together.
  const publish = <A>(effect: Effect.Effect<A, C.TaskboardError>) =>
    effect.pipe(
      Effect.tap(() =>
        store
          .list({ status: "all" })
          .pipe(Effect.flatMap((snapshot) => SubscriptionRef.set(state, snapshot))),
      ),
      semaphore.withPermits(1),
      Effect.uninterruptible,
    );
  return TaskboardService.of({
    subscribe: () => SubscriptionRef.changes(state),
    list: store.list,
    get: store.get,
    delete: Effect.fn("TaskboardService.delete")((input) => publish(store.delete(input))),
    create: Effect.fn("TaskboardService.create")((input) =>
      publish(store.mutate({ kind: "create", input })),
    ),
    update: Effect.fn("TaskboardService.update")((input) =>
      publish(store.mutate({ kind: "update", input })),
    ),
    reorder: Effect.fn("TaskboardService.reorder")((input) =>
      publish(store.mutate({ kind: "reorder", input })),
    ),
    claim: Effect.fn("TaskboardService.claim")((input) =>
      publish(store.mutate({ kind: "claim", input })),
    ),
    commit: Effect.fn("TaskboardService.commit")((input) =>
      publish(store.mutate({ kind: "commit", input })),
    ),
    note: Effect.fn("TaskboardService.note")((input) =>
      publish(store.mutate({ kind: "note", input })),
    ),
    park: Effect.fn("TaskboardService.park")((input) =>
      publish(store.mutate({ kind: "park", input })),
    ),
    close: Effect.fn("TaskboardService.close")((input) =>
      publish(store.mutate({ kind: "close", input })),
    ),
    reopen: Effect.fn("TaskboardService.reopen")((input) =>
      publish(store.mutate({ kind: "reopen", input })),
    ),
    linkAdd: Effect.fn("TaskboardService.linkAdd")((input) =>
      publish(store.mutate({ kind: "linkAdd", input })),
    ),
    linkRemove: Effect.fn("TaskboardService.linkRemove")((input) =>
      publish(store.mutate({ kind: "linkRemove", input })),
    ),
  });
});
export const createTaskboardWsHandlers = (taskboard: TaskboardService["Service"]) => ({
  [C.WS_METHODS.taskboardList]: (input: C.TaskboardListInput) => taskboard.list(input),
  [C.WS_METHODS.taskboardGet]: (input: C.TaskboardRef) => taskboard.get(input),
  [C.WS_METHODS.taskboardCreate]: (input: C.TaskboardCreateInput) => taskboard.create(input),
  [C.WS_METHODS.taskboardUpdate]: (input: C.TaskboardUpdateInput) => taskboard.update(input),
  [C.WS_METHODS.taskboardReorder]: (input: C.TaskboardReorderInput) => taskboard.reorder(input),
  [C.WS_METHODS.taskboardClaim]: (input: C.TaskboardClaimInput) => taskboard.claim(input),
  [C.WS_METHODS.taskboardCommit]: (input: C.TaskboardCommitInput) => taskboard.commit(input),
  [C.WS_METHODS.taskboardNote]: (input: C.TaskboardNoteInput) => taskboard.note(input),
  [C.WS_METHODS.taskboardPark]: (input: C.TaskboardParkInput) => taskboard.park(input),
  [C.WS_METHODS.taskboardClose]: (input: C.TaskboardCloseInput) => taskboard.close(input),
  [C.WS_METHODS.taskboardReopen]: (input: C.TaskboardReopenInput) => taskboard.reopen(input),
  [C.WS_METHODS.taskboardDelete]: (input: C.TaskboardRef) => taskboard.delete(input),
  [C.WS_METHODS.taskboardLinkAdd]: (input: C.TaskboardLinkMutationInput) =>
    taskboard.linkAdd(input),
  [C.WS_METHODS.taskboardLinkRemove]: (input: C.TaskboardLinkMutationInput) =>
    taskboard.linkRemove(input),
  [C.WS_METHODS.taskboardSubscribe]: () => taskboard.subscribe(),
});

export const layer = Layer.effect(TaskboardService, make);
export const layerLive = layer.pipe(Layer.provide(Store.layer));
