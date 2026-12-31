import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Semaphore from "effect/Semaphore";

// Shared scans and provisional warmups may overlap. A writer clears dirty before it yields,
// so only discard a clean snapshot under the same permit as the atomic rename.
export const makeIdleCacheLease = Effect.fn("Usage.makeIdleCacheLease")(function* (
  writer: Semaphore.Semaphore,
  releaseClean: () => void,
) {
  const scope = yield* Effect.scope;
  let readers = 0;
  let timer: Fiber.Fiber<void> | undefined;
  const acquire = Effect.suspend(() => {
    readers++;
    const previous = timer;
    timer = undefined;
    return previous ? Fiber.interrupt(previous) : Effect.void;
  });
  const release = Effect.suspend(() => {
    if (--readers !== 0) return Effect.void;
    return Effect.sleep("2 minutes").pipe(
      Effect.andThen(
        writer.withPermit(
          Effect.sync(() => {
            if (!readers) releaseClean();
          }),
        ),
      ),
      Effect.interruptible,
      Effect.forkIn(scope),
      Effect.tap((fiber) =>
        Effect.sync(() => {
          timer = fiber;
        }),
      ),
      Effect.asVoid,
    );
  });
  return <A, E, R>(scan: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      acquire,
      () => scan,
      () => release,
    );
});
