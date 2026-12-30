import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Store from "./TaskboardStore.ts";
import * as Service from "./TaskboardService.ts";

const layer = Service.layer.pipe(Layer.provide(Store.layerFromPath(":memory:")));
it.effect("replays a full initial snapshot and every write to independent subscribers", () =>
  Effect.gen(function* () {
    const service = yield* Service.TaskboardService;
    const first: number[] = [];
    const second: number[] = [];
    yield* service.subscribe().pipe(
      Stream.take(5),
      Stream.runForEach((snapshot) =>
        Effect.gen(function* () {
          first.push(snapshot.revision);
          expect(snapshot.tasks.length).toBe(
            snapshot.revision === 0 || snapshot.revision === 4 ? 0 : 1,
          );
          if (snapshot.revision === 0) yield* service.create({ title: "stream" });
          if (snapshot.revision === 1)
            yield* service.claim({ id: snapshot.tasks[0]!.id, threadId: "a" });
          if (snapshot.revision === 2)
            yield* service.close({ id: snapshot.tasks[0]!.id, summary: "done" });
          if (snapshot.revision === 3) yield* service.delete({ id: snapshot.tasks[0]!.id });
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
    const service = yield* Service.TaskboardService;
    yield* Effect.all([service.create({ title: "a" }), service.create({ title: "b" })], {
      concurrency: 2,
    });
    yield* Effect.flip(service.claim({ id: 999, threadId: "no" }));
    const snapshot = yield* service.subscribe().pipe(Stream.take(1), Stream.runCollect);
    expect(snapshot[0]?.revision).toBe(2);
    expect(snapshot[0]?.tasks).toHaveLength(2);
  }).pipe(Effect.provide(layer)),
);

it.effect("pushes the same ordered snapshots to two already connected clients", () =>
  Effect.gen(function* () {
    const service = yield* Service.TaskboardService;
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

it.effect("serializes linkAdd/linkRemove and publishes updated linkSummary snapshots", () =>
  Effect.gen(function* () {
    const service = yield* Service.TaskboardService;
    const t1 = (yield* service.create({ title: "one" })).task.id;
    const t2 = (yield* service.create({ title: "two" })).task.id;
    const detail = yield* service.linkAdd({ id: t1, targetId: t2, kind: "depends_on" });
    expect(detail.task.linkSummary.unresolvedBlockerIds).toEqual([t2]);
    const afterAdd = yield* service.subscribe().pipe(Stream.take(1), Stream.runCollect);
    expect(afterAdd[0]?.tasks.find((t) => t.id === t1)?.linkSummary.blockedByCount).toBe(1);
    expect(afterAdd[0]?.tasks.find((t) => t2 === t.id)?.linkSummary.blocksCount).toBe(1);
    yield* service.linkRemove({ id: t1, targetId: t2, kind: "depends_on" });
    const afterRemove = yield* service.subscribe().pipe(Stream.take(1), Stream.runCollect);
    expect(afterRemove[0]?.tasks.find((t) => t.id === t1)?.linkSummary.blockedByCount).toBe(0);
  }).pipe(Effect.provide(layer)),
);
it.effect(
  "replays accepted board writes before checking stale revisions and rejects key reuse",
  () =>
    Effect.gen(function* () {
      const service = yield* Service.TaskboardService;
      const create = { title: "retry", clientRequestId: "create" };
      const original = yield* service.create(create);
      const id = original.task.id;
      const note = { id, clientRequestId: "note", expectedRevision: 1, message: "once" };
      const first = yield* service.note(note);
      expect(yield* service.note(note)).toEqual(first);
      expect((yield* Effect.flip(service.note({ ...note, message: "changed" }))).reason).toBe(
        "invalid_input",
      );
      expect(
        (yield* Effect.flip(service.update({ id, title: "stale", expectedRevision: 1 }))).reason,
      ).toBe("revision_conflict");
      const close = { id, summary: "done", expectedRevision: 2, clientRequestId: "close" };
      const final = yield* service.close(close);
      expect(yield* service.close(close)).toEqual(final);
      expect(yield* service.create(create)).toEqual(original);
      expect(final.events.map((e) => e.kind)).toEqual(["created", "note", "close"]);
      expect((yield* service.list({ status: "all" })).revision).toBe(3);
    }).pipe(Effect.provide(layer)),
);
