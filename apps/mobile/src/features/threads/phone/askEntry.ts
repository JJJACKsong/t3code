import {
  homeRequest,
  type HomeActiveRequest,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import type { RequestGateState } from "@t3tools/client-runtime/request-gate";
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

/** The one whose turn it is: the first that has no answer on its way. */
export const nextAsk = (
  requests: ReadonlyArray<HomeActiveRequest>,
  states: ReadonlyMap<string, RequestGateState>,
  passedOver: ReadonlyArray<string> = [],
): HomeActiveRequest | undefined =>
  requests.find(({ key }) => {
    const state = states.get(key);
    return state !== "sending" && state !== "sent" && !passedOver.includes(key);
  });
