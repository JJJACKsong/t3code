import type * as Effect from "effect/Effect";

/** Local configuration owns the probe. Only the health result may leave this machine. */
export interface StudioProbe {
  readonly id: string;
  readonly read: Effect.Effect<"healthy" | "unhealthy" | "unknown">;
}
