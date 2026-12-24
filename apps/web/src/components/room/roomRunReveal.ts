import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { waitForSettledValue } from "../chat/citationProcedure";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";

const MAX_RUN_PAGES = 20;

type ThreadDetail<K extends keyof typeof environmentThreadDetails> = Atom.Type<
  ReturnType<(typeof environmentThreadDetails)[K]>
>;

export type RunResponse =
  | { readonly _tag: "found"; readonly messageId: MessageId }
  /** The run is loaded but has said nothing yet, so the open thread already shows it. */
  | { readonly _tag: "silent" }
  | { readonly _tag: "missing" };

type RunLookup =
  | RunResponse
  /** Older history, or the folded part of the run behind `workAnchorId`, has yet to load. */
  | { readonly _tag: "unloaded"; readonly workAnchorId?: string };

/** Where a run's last response is in the loaded thread, or null while the thread is loading. */
function lookUpRunResponse(input: {
  readonly thread: ThreadDetail<"quietThreadAtom">;
  readonly history: Pick<ThreadDetail<"historyAtom">, "loading" | "hasMoreHistory">;
  readonly status: ThreadDetail<"statusAtom">;
  readonly error: ThreadDetail<"errorAtom">;
  readonly runId: RunId;
}): RunLookup | null {
  if (input.history.loading) return null;
  if (input.thread === null) {
    return input.status === "deleted" || input.error !== null ? { _tag: "missing" } : null;
  }
  const ofRun = input.thread.projection.visibleTurnItems.filter(
    ({ item }) => item.runId === input.runId,
  );
  const response = ofRun.findLast(({ item }) => item.type === "assistant_message")?.item;
  if (response?.type === "assistant_message") {
    return { _tag: "found", messageId: response.messageId };
  }
  const fold = ofRun.find(({ item }) => item.deferredWork?.deferredTurn === true);
  if (fold) return { _tag: "unloaded", workAnchorId: fold.sourceItemId };
  if (ofRun.length > 0) return { _tag: "silent" };
  return { _tag: input.history.hasMoreHistory ? "unloaded" : "missing" };
}

/** Pages the thread back to the run and returns its last response, or null once aborted. */
export async function findRunResponse(
  registry: AtomRegistry.AtomRegistry,
  ref: ScopedThreadRef,
  runId: RunId,
  signal: AbortSignal,
): Promise<RunResponse | null> {
  const lookupAtom = Atom.make((get) =>
    lookUpRunResponse({
      thread: get(environmentThreadDetails.quietThreadAtom(ref)),
      history: get(environmentThreadDetails.historyAtom(ref)),
      status: get(environmentThreadDetails.statusAtom(ref)),
      error: get(environmentThreadDetails.errorAtom(ref)),
      runId,
    }),
  ).pipe(Atom.withLabel(`room-run-response:${scopedThreadKey(ref)}`));
  for (let page = 0; page <= MAX_RUN_PAGES; page += 1) {
    const lookup = await waitForSettledValue(registry, lookupAtom, signal);
    if (lookup === null || signal.aborted) return null;
    if (lookup._tag !== "unloaded") return lookup;
    const loaded = await runAtomCommand(
      registry,
      threadEnvironment.loadEarlierHistory,
      {
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          ...(lookup.workAnchorId === undefined ? {} : { workAnchorId: lookup.workAnchorId }),
        },
      },
      { label: "load a room run's history", reportFailure: false },
    );
    if (signal.aborted) return null;
    if (loaded._tag !== "Success" || loaded.value._tag === "error" || loaded.value._tag === "noop")
      break;
  }
  return { _tag: "missing" };
}
