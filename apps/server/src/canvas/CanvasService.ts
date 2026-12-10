import * as C from "@t3tools/contracts";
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
    readonly subscribe: () => Stream.Stream<C.CanvasSnapshot>;
    readonly list: () => Effect.Effect<C.CanvasSnapshot, C.CanvasError>;
    readonly get: (input: C.CanvasRef) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly create: (input: C.CanvasCreateInput) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly update: (input: C.CanvasUpdateInput) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly delete: (input: C.CanvasRef) => Effect.Effect<void, C.CanvasError>;
    readonly upsertNode: (
      input: C.CanvasUpsertNodeInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly moveNodes: (
      input: C.CanvasMoveNodesInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly deleteNodes: (
      input: C.CanvasDeleteElementsInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly upsertEdge: (
      input: C.CanvasUpsertEdgeInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly deleteEdges: (
      input: C.CanvasDeleteElementsInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly layout: (input: C.CanvasLayoutInput) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
    readonly batchMutate: (
      input: C.CanvasBatchMutateInput,
    ) => Effect.Effect<C.CanvasDetail, C.CanvasError>;
  }
>()("t3/canvas/CanvasService") {}
const decodeCreateInput = Schema.decodeEffect(C.CanvasCreateInput);
const decodeUpdateInput = Schema.decodeEffect(C.CanvasUpdateInput);
const decodeRef = Schema.decodeEffect(C.CanvasRef);
const decodeUpsertNodeInput = Schema.decodeEffect(C.CanvasUpsertNodeInput);
const decodeMoveNodesInput = Schema.decodeEffect(C.CanvasMoveNodesInput);
const decodeDeleteElementsInput = Schema.decodeEffect(C.CanvasDeleteElementsInput);
const decodeUpsertEdgeInput = Schema.decodeEffect(C.CanvasUpsertEdgeInput);
const decodeLayoutInput = Schema.decodeEffect(C.CanvasLayoutInput);
const decodeBatchMutateInput = Schema.decodeEffect(C.CanvasBatchMutateInput);
const make = Effect.gen(function* () {
  const store = yield* Store.CanvasStore;
  const state = yield* SubscriptionRef.make(yield* store.list());
  const semaphore = yield* Semaphore.make(1);
  // Keep the transaction and its published snapshot ordered across WS and MCP writers.
  const publish = <A>(effect: Effect.Effect<A, C.CanvasError>) =>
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
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap((input) => publish(store.create(input))),
      ),
    ),
    update: Effect.fn("CanvasService.update")((input) =>
      decodeUpdateInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap((input) => publish(store.update(input))),
      ),
    ),
    delete: Effect.fn("CanvasService.delete")((input) =>
      decodeRef(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap((input) => publish(store.delete(input))),
      ),
    ),
    upsertNode: Effect.fn("CanvasService.upsertNode")((input) =>
      decodeUpsertNodeInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap(() =>
          publish(
            store.batchMutate({ id: input.canvasId, nodes: [input.node], actor: input.actor }),
          ),
        ),
      ),
    ),
    moveNodes: Effect.fn("CanvasService.moveNodes")((input) =>
      decodeMoveNodesInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap((input) => publish(store.moveNodes(input))),
      ),
    ),
    deleteNodes: Effect.fn("CanvasService.deleteNodes")((input) =>
      decodeDeleteElementsInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap(() =>
          publish(store.batchMutate({ id: input.id, deleteNodeIds: input.ids })),
        ),
      ),
    ),
    upsertEdge: Effect.fn("CanvasService.upsertEdge")((input) =>
      decodeUpsertEdgeInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap(() =>
          publish(
            store.batchMutate({ id: input.canvasId, edges: [input.edge], actor: input.actor }),
          ),
        ),
      ),
    ),
    deleteEdges: Effect.fn("CanvasService.deleteEdges")((input) =>
      decodeDeleteElementsInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap(() =>
          publish(store.batchMutate({ id: input.id, deleteEdgeIds: input.ids })),
        ),
      ),
    ),
    layout: Effect.fn("CanvasService.layout")((input) =>
      decodeLayoutInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap((input) => publish(store.batchMutate({ ...input, autoLayout: true }))),
      ),
    ),
    batchMutate: Effect.fn("CanvasService.batchMutate")((input) =>
      decodeBatchMutateInput(input).pipe(
        Effect.mapError(() => new C.CanvasError({ reason: "invalid_input" })),
        Effect.flatMap((input) => publish(store.batchMutate(input))),
      ),
    ),
  });
});
export const createCanvasWsHandlers = (canvas: CanvasService["Service"]) => ({
  [C.WS_METHODS.canvasSubscribe]: () => canvas.subscribe(),
  [C.WS_METHODS.canvasList]: () => canvas.list(),
  [C.WS_METHODS.canvasGet]: (input: C.CanvasRef) => canvas.get(input),
  [C.WS_METHODS.canvasCreate]: (input: C.CanvasCreateInput) => canvas.create(input),
  [C.WS_METHODS.canvasUpdate]: (input: C.CanvasUpdateInput) => canvas.update(input),
  [C.WS_METHODS.canvasDelete]: (input: C.CanvasRef) => canvas.delete(input),
  [C.WS_METHODS.canvasUpsertNode]: (input: C.CanvasUpsertNodeInput) => canvas.upsertNode(input),
  [C.WS_METHODS.canvasMoveNodes]: (input: C.CanvasMoveNodesInput) => canvas.moveNodes(input),
  [C.WS_METHODS.canvasDeleteNodes]: (input: C.CanvasDeleteElementsInput) =>
    canvas.deleteNodes(input),
  [C.WS_METHODS.canvasUpsertEdge]: (input: C.CanvasUpsertEdgeInput) => canvas.upsertEdge(input),
  [C.WS_METHODS.canvasDeleteEdges]: (input: C.CanvasDeleteElementsInput) =>
    canvas.deleteEdges(input),
  [C.WS_METHODS.canvasLayout]: (input: C.CanvasLayoutInput) => canvas.layout(input),
  [C.WS_METHODS.canvasBatchMutate]: (input: C.CanvasBatchMutateInput) => canvas.batchMutate(input),
});
export const layer = Layer.effect(CanvasService, make);
export const layerLive = layer.pipe(Layer.provide(Store.layer));
