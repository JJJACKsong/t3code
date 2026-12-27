import { OrchestrationDispatchCommandError } from "@t3tools/contracts/orchestrationDispatch";
import { OrchestrationV2ThreadLaunchError } from "@t3tools/contracts/orchestrationV2";
import { mSource, msg, type M } from "gt-i18n";
import * as Schema from "effect/Schema";

import { errorDisplayMessage, errorI18nMessage } from "./translatable.ts";

const isOrchestrationDispatchCommandError = Schema.is(OrchestrationDispatchCommandError);
const isOrchestrationV2ThreadLaunchError = Schema.is(OrchestrationV2ThreadLaunchError);

export function wasBootstrapThreadDeleted(error: unknown): boolean {
  return (
    isOrchestrationDispatchCommandError(error) && error.bootstrapThreadDisposition === "deleted"
  );
}

export function wasBootstrapThreadNotCreated(error: unknown): boolean {
  return (
    isOrchestrationDispatchCommandError(error) && error.bootstrapThreadDisposition === "not-created"
  );
}

/** The server's own words for what holds a thread back, which it puts behind the thread's id. */
const THREAD_BLOCKERS: Readonly<Record<string, string>> = {
  "is waiting on an approval or question. Answer it before settling.": msg(
    "This thread is waiting for your answer. Answer it first, then settle it.",
  ),
  "is still running. Stop it before settling.": msg(
    "This thread is still running. Stop it first, then settle it.",
  ),
  "has a queued message. Send it or remove it from the queue before settling.": msg(
    "This thread has a queued message. Send it or remove it first, then settle the thread.",
  ),
  "is still running background agents or commands, and settling would end them. Wait for them to finish, or press Stop, then settle.":
    msg(
      "This thread still has work running in the background. Wait for it or stop it, then settle the thread.",
    ),
  "has running delegated tasks. Wait for them or cancel them before archiving.": msg(
    "This thread has running delegated tasks. Wait for them or cancel them, then archive it.",
  ),
};

/** Why a change to a thread was refused, without the id the server names the thread by. */
export function threadChangeFailureText(error: unknown, fallback: string, resolve: M = mSource) {
  const text = errorDisplayMessage(error, resolve);
  if (text === null || errorI18nMessage(error) !== undefined) return text ?? fallback;
  const refusal = /^Thread \S+ (.+)$/s.exec(text)?.[1];
  if (refusal === undefined) return text;
  const blocker = THREAD_BLOCKERS[refusal];
  return blocker === undefined ? fallback : resolve(blocker);
}

export function wasLaunchThreadIdTaken(error: unknown): boolean {
  return isOrchestrationV2ThreadLaunchError(error) && error.threadIdTaken === true;
}
