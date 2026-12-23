import { minuteTick } from "@t3tools/client-runtime/clock";
import { useSyncExternalStore } from "react";

export function useNowMinute(): string {
  return useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot, minuteTick.getSnapshot);
}

/** The current minute as a timestamp. Call it in the leaf that shows a time, not its page. */
export function useNowMinuteMs(): number {
  const parsed = Date.parse(useNowMinute());
  return Number.isFinite(parsed) ? parsed : 0;
}
