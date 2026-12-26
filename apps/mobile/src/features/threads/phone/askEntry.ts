import {
  homeRequest,
  type HomeActiveRequest,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ApprovalResponder } from "@t3tools/client-runtime/state/thread-requests";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import { decideHomeRequest, homeRequestsOf } from "../../home/phone/homeRequests";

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
export const threadAsksAtom = (entry: HomeWaitingEntry) =>
  homeRequestsOf([{ ...entry, request: "approval" }]);

const openAsks = (entry: HomeWaitingEntry): ReadonlyArray<HomeActiveRequest> =>
  appAtomRegistry.get(threadAsksAtom(entry)).get(entry.key)?.requests ?? [];

/** Answers through the one path its card uses, so a tap and a typed reply never both go out. */
export const respondThroughCard =
  (entry: HomeWaitingEntry): ApprovalResponder =>
  async (requestId, decision, feedback) => {
    const request = openAsks(entry).find(
      (item) =>
        item.kind === "approval" && item.child === null && item.approval.requestId === requestId,
    );
    if (request?.kind !== "approval") return undefined;
    const outcome = await decideHomeRequest(entry, request, decision, feedback);
    return outcome === "sent" ? AsyncResult.success(undefined) : undefined;
  };

/** The question the message box answers: the first one that waits, once no approval does. */
export function questionForMessageBox(entry: HomeWaitingEntry) {
  const [first] = openAsks(entry).filter((request) => request.child === null);
  return first?.kind === "question" ? first : null;
}
