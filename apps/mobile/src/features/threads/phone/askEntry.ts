import { homeRequest, type HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { homeRequestsOf } from "../../home/phone/homeRequests";

/** The open conversation as the entry its requests are answered under. */
export function threadAskEntry(thread: EnvironmentThreadShell): HomeWaitingEntry {
  return {
    key: scopedThreadKey(thread.environmentId, thread.id),
    environmentId: thread.environmentId,
    threadId: thread.id,
    room: null,
    thread,
    request: homeRequest(thread) ?? "approval",
    sinceMs: null,
  };
}

/** Everything the conversation asks but its plan, which asks where it is written. */
export const threadAsksAtom = ({ environmentId, threadId }: ScopedThreadRef) =>
  homeRequestsOf([{ environmentId, threadId, request: "approval" }]);
