import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";
import * as Semaphore from "effect/Semaphore";
import * as ProcessRunner from "../../processRunner.ts";

export type ProbeResult = { status: "ok"; output: string } | { status: "missing" | "failed" };

// ProcessRunner supplies forceKillAfter and retains this permit through child exit, even on cancellation.
export const commandProbe = Effect.fn("MachineMonitor.commandProbe")(function* (
  command: string,
  args: readonly string[],
  onStdoutChunk?: (chunk: Uint8Array) => void,
) {
  const runner = yield* ProcessRunner.make();
  const pollSemaphore = yield* Semaphore.make(1);
  return runner
    .run({
      command,
      args,
      pollSemaphore,
      onStdoutChunk,
      timeout: "2 seconds",
      maxOutputBytes: 32 * 1024,
      outputMode: "error",
    })
    .pipe(
      Effect.match({
        onSuccess: (result): ProbeResult =>
          result.code === 0 && !result.stdoutInvalidUtf8
            ? { status: "ok", output: result.stdout }
            : { status: "failed" },
        onFailure: (error): ProbeResult => ({
          status:
            error._tag === "ProcessSpawnError" &&
            error.cause instanceof PlatformError.PlatformError &&
            error.cause.reason._tag === "NotFound"
              ? "missing"
              : "failed",
        }),
      }),
    );
});
