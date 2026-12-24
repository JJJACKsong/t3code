import * as CanvasContract from "@t3tools/contracts/canvas";
import * as RpcContract from "@t3tools/contracts/rpc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Schema from "effect/Schema";
import * as Store from "./CanvasStore.ts";

export class CanvasService extends Context.Service<
  CanvasService,
  {
    readonly subscribe: () => Stream.Stream<CanvasContract.CanvasSnapshot>;
    readonly list: () => Effect.Effect<CanvasContract.CanvasSnapshot, CanvasContract.CanvasError>;
    readonly get: (
      input: CanvasContract.CanvasRef,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly create: (
      input: CanvasContract.CanvasCreateInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly update: (
      input: CanvasContract.CanvasUpdateInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly delete: (
      input: CanvasContract.CanvasRef,
    ) => Effect.Effect<void, CanvasContract.CanvasError>;
    readonly upsertNode: (
      input: CanvasContract.CanvasUpsertNodeInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly moveNodes: (
      input: CanvasContract.CanvasMoveNodesInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly deleteNodes: (
      input: CanvasContract.CanvasDeleteElementsInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly upsertEdge: (
      input: CanvasContract.CanvasUpsertEdgeInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly deleteEdges: (
      input: CanvasContract.CanvasDeleteElementsInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly layout: (
      input: CanvasContract.CanvasLayoutInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
    readonly batchMutate: (
      input: CanvasContract.CanvasBatchMutateInput,
    ) => Effect.Effect<CanvasContract.CanvasDetail, CanvasContract.CanvasError>;
  }
>()("t3/canvas/CanvasService") {}
// RPC clients need the failure category, not the rejected input or full schema.
const invalidInput = (cause: Schema.SchemaError) =>
  new CanvasContract.CanvasError({
    reason: "invalid_input",
    cause: { _tag: cause._tag, issue: cause.issue._tag },
  });
const decodeCreateInput = Schema.decodeEffect(CanvasContract.CanvasCreateInput);
const decodeUpdateInput = Schema.decodeEffect(CanvasContract.CanvasUpdateInput);
const decodeRef = Schema.decodeEffect(CanvasContract.CanvasRef);
const decodeUpsertNodeInput = Schema.decodeEffect(CanvasContract.CanvasUpsertNodeInput);
const decodeMoveNodesInput = Schema.decodeEffect(CanvasContract.CanvasMoveNodesInput);
const decodeDeleteElementsInput = Schema.decodeEffect(CanvasContract.CanvasDeleteElementsInput);
const decodeUpsertEdgeInput = Schema.decodeEffect(CanvasContract.CanvasUpsertEdgeInput);
const decodeLayoutInput = Schema.decodeEffect(CanvasContract.CanvasLayoutInput);
const decodeBatchMutateInput = Schema.decodeEffect(CanvasContract.CanvasBatchMutateInput);
const make = Effect.gen(function* () {
  const store = yield* Store.CanvasStore;
  const state = yield* SubscriptionRef.make(yield* store.list());
  const semaphore = yield* Semaphore.make(1);
  // Keep the transaction and its published snapshot ordered across WS and MCP writers.
  const publish = <A>(effect: Effect.Effect<A, CanvasContract.CanvasError>) =>
    effect.pipe(
      Effect.tap(() =>
        store.list().pipe(Effect.flatMap((snapshot) => SubscriptionRef.set(state, snapshot))),
      ),
      semaphore.withPermits(1),
      Effect.uninterruptible,
    );
  return CanvasService.of({
    subscribe: () => SubscriptionRef.changes(state),
    list: store.list,
    get: store.get,
    create: Effect.fn("CanvasService.create")((input) =>
      decodeCreateInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap((input) => publish(store.create(input))),
      ),
    ),
    update: Effect.fn("CanvasService.update")((input) =>
      decodeUpdateInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap((input) => publish(store.update(input))),
      ),
    ),
    delete: Effect.fn("CanvasService.delete")((input) =>
      decodeRef(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap((input) => publish(store.delete(input))),
      ),
    ),
    upsertNode: Effect.fn("CanvasService.upsertNode")((input) =>
      decodeUpsertNodeInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap(() =>
          publish(
            store.batchMutate({ id: input.canvasId, nodes: [input.node], actor: input.actor }),
          ),
        ),
      ),
    ),
    moveNodes: Effect.fn("CanvasService.moveNodes")((input) =>
      decodeMoveNodesInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap((input) => publish(store.moveNodes(input))),
      ),
    ),
    deleteNodes: Effect.fn("CanvasService.deleteNodes")((input) =>
      decodeDeleteElementsInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap(() =>
          publish(store.batchMutate({ id: input.id, deleteNodeIds: input.ids })),
        ),
      ),
    ),
    upsertEdge: Effect.fn("CanvasService.upsertEdge")((input) =>
      decodeUpsertEdgeInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap(() =>
          publish(
            store.batchMutate({ id: input.canvasId, edges: [input.edge], actor: input.actor }),
          ),
        ),
      ),
    ),
    deleteEdges: Effect.fn("CanvasService.deleteEdges")((input) =>
      decodeDeleteElementsInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap(() =>
          publish(store.batchMutate({ id: input.id, deleteEdgeIds: input.ids })),
        ),
      ),
    ),
    layout: Effect.fn("CanvasService.layout")((input) =>
      decodeLayoutInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap((input) => publish(store.batchMutate({ ...input, autoLayout: true }))),
      ),
    ),
    batchMutate: Effect.fn("CanvasService.batchMutate")((input) =>
      decodeBatchMutateInput(input).pipe(
        Effect.mapError(invalidInput),
        Effect.flatMap((input) => publish(store.batchMutate(input))),
      ),
    ),
  });
});
export const createCanvasWsHandlers = (canvas: CanvasService["Service"]) => ({
  [RpcContract.WS_METHODS.canvasSubscribe]: () => canvas.subscribe(),
  [RpcContract.WS_METHODS.canvasList]: () => canvas.list(),
  [RpcContract.WS_METHODS.canvasGet]: (input: CanvasContract.CanvasRef) => canvas.get(input),
  [RpcContract.WS_METHODS.canvasCreate]: (input: CanvasContract.CanvasCreateInput) =>
    canvas.create(input),
  [RpcContract.WS_METHODS.canvasUpdate]: (input: CanvasContract.CanvasUpdateInput) =>
    canvas.update(input),
  [RpcContract.WS_METHODS.canvasDelete]: (input: CanvasContract.CanvasRef) => canvas.delete(input),
  [RpcContract.WS_METHODS.canvasUpsertNode]: (input: CanvasContract.CanvasUpsertNodeInput) =>
    canvas.upsertNode(input),
  [RpcContract.WS_METHODS.canvasMoveNodes]: (input: CanvasContract.CanvasMoveNodesInput) =>
    canvas.moveNodes(input),
  [RpcContract.WS_METHODS.canvasDeleteNodes]: (input: CanvasContract.CanvasDeleteElementsInput) =>
    canvas.deleteNodes(input),
  [RpcContract.WS_METHODS.canvasUpsertEdge]: (input: CanvasContract.CanvasUpsertEdgeInput) =>
    canvas.upsertEdge(input),
  [RpcContract.WS_METHODS.canvasDeleteEdges]: (input: CanvasContract.CanvasDeleteElementsInput) =>
    canvas.deleteEdges(input),
  [RpcContract.WS_METHODS.canvasLayout]: (input: CanvasContract.CanvasLayoutInput) =>
    canvas.layout(input),
  [RpcContract.WS_METHODS.canvasBatchMutate]: (input: CanvasContract.CanvasBatchMutateInput) =>
    canvas.batchMutate(input),
});
export const layer = Layer.effect(CanvasService, make);
export const layerLive = layer.pipe(Layer.provide(Store.layer));
