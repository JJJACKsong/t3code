import * as TaskboardContract from "@t3tools/contracts/taskboard";
import * as RpcContract from "@t3tools/contracts/rpc";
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
    readonly refresh?: () => Effect.Effect<void, TaskboardContract.TaskboardError>;
    readonly subscribe: () => Stream.Stream<TaskboardContract.TaskboardSnapshot>;
    readonly list: (
      input: TaskboardContract.TaskboardListInput,
    ) => Effect.Effect<TaskboardContract.TaskboardSnapshot, TaskboardContract.TaskboardError>;
    readonly activity: (
      input: TaskboardContract.TaskboardActivityInput,
    ) => Effect.Effect<TaskboardContract.TaskboardActivityPage, TaskboardContract.TaskboardError>;
    readonly get: (
      input: TaskboardContract.TaskboardRef,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly delete: (
      input: TaskboardContract.TaskboardRef,
    ) => Effect.Effect<void, TaskboardContract.TaskboardError>;
    readonly create: (
      input: TaskboardContract.TaskboardCreateInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly update: (
      input: TaskboardContract.TaskboardUpdateInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly reorder: (
      input: TaskboardContract.TaskboardReorderInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly claim: (
      input: TaskboardContract.TaskboardClaimInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly commit: (
      input: TaskboardContract.TaskboardCommitInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly note: (
      input: TaskboardContract.TaskboardNoteInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly park: (
      input: TaskboardContract.TaskboardParkInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly close: (
      input: TaskboardContract.TaskboardCloseInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly reopen: (
      input: TaskboardContract.TaskboardReopenInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly linkAdd: (
      input: TaskboardContract.TaskboardLinkMutationInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
    readonly linkRemove: (
      input: TaskboardContract.TaskboardLinkMutationInput,
    ) => Effect.Effect<TaskboardContract.TaskboardDetail, TaskboardContract.TaskboardError>;
  }
>()("t3/taskboard/TaskboardService") {}

const make = Effect.gen(function* () {
  const store = yield* Store.TaskboardStore;
  const state = yield* SubscriptionRef.make(yield* store.list({ status: "all" }));
  const semaphore = yield* Semaphore.make(1);
  // A write and its published snapshot stay ordered even when WS and MCP write together.
  const publish = <A>(effect: Effect.Effect<A, TaskboardContract.TaskboardError>) =>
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
    refresh: Effect.fn("TaskboardService.refresh")(() => publish(Effect.void)),
    subscribe: () => SubscriptionRef.changes(state),
    list: store.list,
    activity: store.activity,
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
  [RpcContract.WS_METHODS.taskboardList]: (input: TaskboardContract.TaskboardListInput) =>
    taskboard.list(input),
  [RpcContract.WS_METHODS.taskboardActivity]: (input: TaskboardContract.TaskboardActivityInput) =>
    taskboard.activity(input),
  [RpcContract.WS_METHODS.taskboardGet]: (input: TaskboardContract.TaskboardRef) =>
    taskboard.get(input),
  [RpcContract.WS_METHODS.taskboardCreate]: (input: TaskboardContract.TaskboardCreateInput) =>
    taskboard.create(input),
  [RpcContract.WS_METHODS.taskboardUpdate]: (input: TaskboardContract.TaskboardUpdateInput) =>
    taskboard.update(input),
  [RpcContract.WS_METHODS.taskboardReorder]: (input: TaskboardContract.TaskboardReorderInput) =>
    taskboard.reorder(input),
  [RpcContract.WS_METHODS.taskboardClaim]: (input: TaskboardContract.TaskboardClaimInput) =>
    taskboard.claim(input),
  [RpcContract.WS_METHODS.taskboardCommit]: (input: TaskboardContract.TaskboardCommitInput) =>
    taskboard.commit(input),
  [RpcContract.WS_METHODS.taskboardNote]: (input: TaskboardContract.TaskboardNoteInput) =>
    taskboard.note(input),
  [RpcContract.WS_METHODS.taskboardPark]: (input: TaskboardContract.TaskboardParkInput) =>
    taskboard.park(input),
  [RpcContract.WS_METHODS.taskboardClose]: (input: TaskboardContract.TaskboardCloseInput) =>
    taskboard.close(input),
  [RpcContract.WS_METHODS.taskboardReopen]: (input: TaskboardContract.TaskboardReopenInput) =>
    taskboard.reopen(input),
  [RpcContract.WS_METHODS.taskboardDelete]: (input: TaskboardContract.TaskboardRef) =>
    taskboard.delete(input),
  [RpcContract.WS_METHODS.taskboardLinkAdd]: (
    input: TaskboardContract.TaskboardLinkMutationInput,
  ) => taskboard.linkAdd(input),
  [RpcContract.WS_METHODS.taskboardLinkRemove]: (
    input: TaskboardContract.TaskboardLinkMutationInput,
  ) => taskboard.linkRemove(input),
  [RpcContract.WS_METHODS.taskboardSubscribe]: () => taskboard.subscribe(),
});

export const layer = Layer.effect(TaskboardService, make);
export const layerLive = layer.pipe(Layer.provide(Store.layer));
