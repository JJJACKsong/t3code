import * as CanvasContract from "@t3tools/contracts/canvas";
import * as RpcContract from "@t3tools/contracts/rpc";
import * as AuthContract from "@t3tools/contracts/auth";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Authorization from "../auth/RpcAuthorization.ts";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Store from "./CanvasStore.ts";
import * as Service from "./CanvasService.ts";

const encodeCanvasError = Schema.encodeEffect(CanvasContract.CanvasError);
const layer = Service.layer.pipe(Layer.provide(Store.layerFromPath(":memory:")));
it.effect("keeps validation diagnostics without sending canvas content back in errors", () =>
  Effect.gen(function* () {
    const service = yield* Service.CanvasService;
    const description = "private-canvas-content";
    const error = yield* Effect.flip(service.create({ title: " ", description }));
    expect(error.reason).toBe("invalid_input");
    expect(error.cause).toEqual({ _tag: "SchemaError", issue: expect.any(String) });
    expect(JSON.stringify(yield* encodeCanvasError(error))).not.toContain(description);
  }).pipe(Effect.provide(layer)),
);

it.effect("replays a full initial snapshot and every write to independent subscribers", () =>
  Effect.gen(function* () {
    const service = yield* Service.CanvasService;
    const first: number[] = [];
    const second: number[] = [];
    yield* service.subscribe().pipe(
      Stream.take(5),
      Stream.runForEach((snapshot) =>
        Effect.gen(function* () {
          first.push(snapshot.revision);
          expect(snapshot.canvases.length).toBe(
            snapshot.revision === 0 || snapshot.revision === 4 ? 0 : 1,
          );
          if (snapshot.revision === 0) yield* service.create({ title: "stream" });
          if (snapshot.revision === 1)
            yield* service.batchMutate({
              id: snapshot.canvases[0]!.id,
              nodes: [{ title: "idea" }, { title: "second" }],
              autoLayout: true,
            });
          if (snapshot.revision === 2)
            yield* service.update({ id: snapshot.canvases[0]!.id, title: "updated" });
          if (snapshot.revision === 3) yield* service.delete({ id: snapshot.canvases[0]!.id });
        }),
      ),
    );
    // A later subscriber receives the current persisted revision immediately.
    yield* service.subscribe().pipe(
      Stream.take(1),
      Stream.runForEach((snapshot) => Effect.sync(() => second.push(snapshot.revision))),
    );
    expect(first).toEqual([0, 1, 2, 3, 4]);
    expect(second).toEqual([4]);
  }).pipe(Effect.provide(layer)),
);
it.effect("serializes concurrent mutations and never publishes a failed write", () =>
  Effect.gen(function* () {
    const service = yield* Service.CanvasService;
    yield* Effect.all([service.create({ title: "a" }), service.create({ title: "b" })], {
      concurrency: 2,
    });
    yield* Effect.flip(service.batchMutate({ id: 999, nodes: [{ title: "invalid" }] }));
    const snapshot = yield* service.subscribe().pipe(Stream.take(1), Stream.runCollect);
    expect(snapshot[0]?.revision).toBe(2);
    expect(snapshot[0]?.canvases).toHaveLength(2);
  }).pipe(Effect.provide(layer)),
);

it.effect("pushes the same ordered snapshots to two already connected clients", () =>
  Effect.gen(function* () {
    const service = yield* Service.CanvasService;
    const readyA = yield* Deferred.make<void>();
    const readyB = yield* Deferred.make<void>();
    const collect = (ready: Deferred.Deferred<void>) =>
      service.subscribe().pipe(
        Stream.tap((snapshot) =>
          snapshot.revision === 0 ? Deferred.succeed(ready, undefined) : Effect.void,
        ),
        Stream.take(3),
        Stream.runCollect,
        Effect.forkChild,
      );
    const a = yield* collect(readyA);
    const b = yield* collect(readyB);
    yield* Deferred.await(readyA);
    yield* Deferred.await(readyB);
    yield* service.create({ title: "a" });
    yield* service.create({ title: "b" });
    const snapshots = yield* Fiber.join(a);
    expect(snapshots).toEqual(yield* Fiber.join(b));
    expect(snapshots.map((s) => s.revision)).toEqual([0, 1, 2]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "routes every canvas RPC through the live service and rejects read-only writes before mutation",
  () =>
    Effect.gen(function* () {
      const service = yield* Service.CanvasService;
      const group = RpcGroup.make(...CanvasContract.canvasRpcs).middleware(
        RpcContract.RpcScopeAuthorization,
      );
      const handlers = group.toLayer(Service.createCanvasWsHandlers(service));
      const writer = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            handlers,
            Authorization.layer([
              AuthContract.AuthOrchestrationReadScope,
              AuthContract.AuthOrchestrationOperateScope,
            ]),
          ),
        ),
      );
      const reader = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(handlers, Authorization.layer([AuthContract.AuthOrchestrationReadScope])),
        ),
      );
      const {
        canvas: { id },
      } = yield* writer["canvas.create"]({ title: "RPC graph" });
      expect((yield* reader["canvas.get"]({ id })).canvas.title).toBe("RPC graph");
      expect((yield* reader["canvas.list"]({})).canvases).toHaveLength(1);
      expect(
        (yield* reader["canvas.subscribe"]({}).pipe(Stream.take(1), Stream.runCollect))[0]
          ?.revision,
      ).toBe(1);
      const writes = (client: typeof writer) => [
        client["canvas.create"]({ title: "Secondary" }).pipe(Effect.asVoid),
        client["canvas.update"]({ id, description: "updated" }).pipe(Effect.asVoid),
        client["canvas.upsertNode"]({ canvasId: id, node: { id: "n1", title: "A" } }).pipe(
          Effect.asVoid,
        ),
        client["canvas.upsertNode"]({ canvasId: id, node: { id: "n2", title: "B" } }).pipe(
          Effect.asVoid,
        ),
        client["canvas.moveNodes"]({ id, moves: [{ id: "n1", x: 100, y: 200 }] }).pipe(
          Effect.asVoid,
        ),
        client["canvas.upsertEdge"]({
          canvasId: id,
          edge: { id: "e1", sourceId: "n1", targetId: "n2" },
        }).pipe(Effect.asVoid),
        client["canvas.layout"]({ id, direction: "LR" }).pipe(Effect.asVoid),
        client["canvas.batchMutate"]({
          id,
          nodes: [{ id: "n1", body: "evidence" }],
          autoLayout: true,
        }).pipe(Effect.asVoid),
        client["canvas.deleteEdges"]({ id, ids: ["e1"] }).pipe(Effect.asVoid),
        client["canvas.deleteNodes"]({ id, ids: ["n1"] }).pipe(Effect.asVoid),
        client["canvas.delete"]({ id }),
      ];
      for (const effect of writes(reader))
        expect(yield* Effect.flip(effect)).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthContract.AuthOrchestrationOperateScope,
        });
      expect((yield* service.list()).revision).toBe(1);
      for (const effect of writes(writer)) yield* effect;
      expect((yield* service.list()).revision).toBe(12);
      expect((yield* reader["canvas.list"]({})).canvases.map((c) => c.title)).toEqual([
        "Secondary",
      ]);
    }).pipe(Effect.provide(layer), Effect.scoped),
);
