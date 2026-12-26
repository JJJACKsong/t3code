import { isStalePullRequestReply } from "@t3tools/client-runtime/pull-request-reply";
import type { PullRequestDetail, PullRequestSummary } from "@t3tools/contracts/pullRequest";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";

export const MERGE_UNDO_MS = 4_000;
/** A phone put away in between stops the clock. What it wakes up to this late no longer counts. */
const STILL_MEANT_MS = 10_000;
const READ_LIMIT_MS = 30_000;
/** Waits between the looks at a merge nobody confirmed; the last one repeats. */
const LOOK_AGAIN_MS = [3_000, 6_000, 12_000, 24_000, 30_000];
/** A merge still under way on the machine shows by then. */
const NEVER_ARRIVED_MS = 60_000;

export type MergeReading = Pick<
  PullRequestSummary,
  "state" | "updatedAt" | "observedAt" | "mergeQueue" | "autoMergeEnabled"
>;

export type MergeHold =
  | { readonly phase: "holding" }
  | { readonly phase: "sending" }
  /** It went out and nobody said what came of it. */
  | { readonly phase: "checking" }
  /** What was read once it went out. A newer reading of the page wins over it. */
  | { readonly phase: "read"; readonly reading: MergeReading }
  /** Nothing went out. */
  | { readonly phase: "dropped"; readonly why: "moved" | "retargeted" | "left" | "unread" }
  /** Nothing was merged. Without words nobody confirmed it. */
  | { readonly phase: "failed"; readonly message: string | null };

export type MergeAnswer =
  | { readonly kind: "read"; readonly reading: MergeReading }
  | { readonly kind: "refused" | "unsent"; readonly message: string }
  | { readonly kind: "unknown" };

export interface HeldMerge {
  /** One pull request on one machine, whichever page it is merged from. */
  readonly key: string;
  /** What the user saw when pressing. */
  readonly shown: Pick<PullRequestDetail, "headSha" | "baseBranch">;
  /** Reads it past every cache; null when that did not work. */
  readonly read: () => Promise<PullRequestDetail | null>;
  /** What speaks against merging it the way the user saw. */
  readonly against: (now: PullRequestDetail) => string | null;
  readonly send: () => Promise<MergeAnswer>;
  readonly ended: (went: boolean) => void;
}

// These outlive the page, so leaving it neither stops the countdown nor allows a second merge.
export const mergeHoldsAtom = Atom.make<ReadonlyMap<string, MergeHold>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:merge-holds"),
);
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const setHold = (key: string, hold: MergeHold | null) =>
  appAtomRegistry.update(mergeHoldsAtom, (all) => {
    const next = new Map(all);
    if (hold === null) next.delete(key);
    else next.set(key, hold);
    return next;
  });

const underWay = (key: string) => {
  const phase = appAtomRegistry.get(mergeHoldsAtom).get(key)?.phase;
  return phase === "holding" || phase === "sending" || phase === "checking";
};

/** Merges after a moment to take it back. */
export function holdMerge(merge: HeldMerge): void {
  const { key } = merge;
  if (underWay(key)) return;
  const heldAt = Date.now();
  setHold(key, { phase: "holding" });
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      if (Date.now() - heldAt > STILL_MEANT_MS) setHold(key, { phase: "dropped", why: "left" });
      else void carryOut(merge);
    }, MERGE_UNDO_MS),
  );
}

/** Merges at once what the user has confirmed. */
export function mergeNow(merge: HeldMerge): void {
  if (!underWay(merge.key)) void carryOut(merge);
}

/** Takes a merge back that has not gone out. */
export function undoMerge(key: string): void {
  const timer = timers.get(key);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(key);
  setHold(key, null);
}

async function carryOut(merge: HeldMerge): Promise<void> {
  const { key, shown } = merge;
  const end = (hold: MergeHold) => {
    setHold(key, hold);
    merge.ended(hold.phase === "read" && hold.reading.state !== "closed");
  };
  setHold(key, { phase: "sending" });
  const askedAt = Date.now();
  const now = await merge.read();
  if (now === null || Date.now() - askedAt > READ_LIMIT_MS)
    return end({ phase: "dropped", why: "unread" });
  if (hasLeftTheUser(now)) return end({ phase: "read", reading: now });
  if (now.headSha === undefined || now.headSha !== shown.headSha)
    return end({ phase: "dropped", why: "moved" });
  if (now.baseBranch !== shown.baseBranch) return end({ phase: "dropped", why: "retargeted" });
  const against = merge.against(now);
  if (against !== null) return end({ phase: "failed", message: against });

  const answer = await merge.send();
  if (answer.kind === "unsent") return end({ phase: "failed", message: answer.message });
  if (answer.kind === "read" && hasLeftTheUser(answer.reading))
    return end({ phase: "read", reading: answer.reading });

  const refusal = answer.kind === "refused" ? answer.message : null;
  if (refusal === null) setHold(key, { phase: "checking" });
  const sentAt = Date.now();
  for (let looks = 0; ; looks += 1) {
    const seen = await merge.read();
    if (seen !== null && hasLeftTheUser(seen)) return end({ phase: "read", reading: seen });
    if (seen !== null && (refusal !== null || Date.now() - sentAt >= NEVER_ARRIVED_MS))
      return end({ phase: "failed", message: refusal });
    setHold(key, { phase: "checking" });
    await new Promise<void>((resolve) =>
      setTimeout(resolve, LOOK_AGAIN_MS[Math.min(looks, LOOK_AGAIN_MS.length - 1)]),
    );
  }
}

const isWaitingItsTurn = (reading: MergeReading) =>
  reading.mergeQueue !== undefined || reading.autoMergeEnabled === true;
/** Merged, closed or waiting for the host to merge it: nothing is left to press. */
const hasLeftTheUser = (reading: MergeReading) =>
  reading.state !== "open" || isWaitingItsTurn(reading);

export type MergeStage = "holding" | "sending" | "checking" | "merged" | "queued";

/** Where a merge stands: what was read last decides, and only a reading calls it merged. */
export function mergeStage(shown: MergeReading | null, hold: MergeHold | null): MergeStage | null {
  if (shown?.state === "merged") return "merged";
  if (hold?.phase === "holding" || hold?.phase === "sending" || hold?.phase === "checking")
    return hold.phase;
  const newest =
    hold?.phase === "read" && (shown === null || isStalePullRequestReply(hold.reading, shown))
      ? hold.reading
      : shown;
  if (newest?.state === "merged") return "merged";
  return newest?.state === "open" && isWaitingItsTurn(newest) ? "queued" : null;
}
