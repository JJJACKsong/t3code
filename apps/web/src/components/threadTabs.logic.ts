import * as Schema from "effect/Schema";
import { writeLocalStorageValue } from "../hooks/useLocalStorage";
import { homeRequest } from "@t3tools/client-runtime/home-overview";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";

export function tabSignal(
  thread: EnvironmentThreadShell | null,
  active: boolean,
  localVisit?: string,
) {
  if (!thread) return "idle";
  const request = homeRequest(thread);
  if (request && !(request === "plan" && thread.settledOverride === "settled")) return "attention";
  const status = resolveThreadListStatus(thread);
  if (status === "working" || status === "preparing" || status === "waiting") return "running";
  if (status === "failed" || status === "limited") return "failed";
  if (status !== "ready") return "offline";
  if (
    !active &&
    thread.latestRun?.status === "completed" &&
    thread.settledOverride !== "settled" &&
    hasUnseenCompletion({
      latestRun: thread.latestRun,
      source: thread.source,
      lastVisitedAt: thread.lastVisitedAt === undefined ? localVisit : thread.lastVisitedAt,
    })
  )
    return "finished";
  return "idle";
}

export const numberedTabCount = 9;

export function threadTabShortcut(
  event: Pick<
    KeyboardEvent,
    "altKey" | "ctrlKey" | "shiftKey" | "metaKey" | "key" | "code" | "isComposing" | "keyCode"
  >,
): number | "close" | null {
  if (event.isComposing || event.keyCode === 229 || event.metaKey || event.shiftKey) return null;
  if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === "w") return "close";
  if (!event.altKey || event.ctrlKey) return null;
  const digit =
    /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1] ??
    (/^[1-9]$/.test(event.key) ? event.key : null);
  return digit ? Number(digit) - 1 : null;
}

export function moveTab(keys: readonly string[], from: string, to: string) {
  const start = keys.indexOf(from);
  const end = keys.indexOf(to);
  if (start < 0 || end < 0 || start === end) return keys;
  const result = keys.slice();
  result.splice(start, 1);
  result.splice(end, 0, from);
  return result;
}

export function neighborTab(keys: readonly string[], key: string) {
  const index = keys.indexOf(key);
  return index < 0 ? undefined : (keys[index + 1] ?? keys[index - 1]);
}

export const tabStorageKey = "t3:thread-tabs:v1";
export const tabKeysSchema = Schema.Array(Schema.String);

export function forgetThreadTab(key: string) {
  writeLocalStorageValue(
    tabStorageKey,
    (keys) => keys.filter((item) => item !== key),
    [] as readonly string[],
    tabKeysSchema,
  );
}

export function becameArchived(previous: boolean | null, current: boolean | null) {
  return previous === false && current === true;
}
