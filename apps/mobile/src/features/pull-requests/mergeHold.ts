import { isStalePullRequestReply } from "@t3tools/client-runtime/pull-request-reply";
import type { PullRequestDetail, PullRequestSummary } from "@t3tools/contracts/pullRequest";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";

export const MERGE_UNDO_MS = 4_000;
/** A phone put away stops the clock. After it stood still for this long a merge no longer counts. */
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
  /** Nothing was merged. Without words nobody confirmed it; `detail` is as in `MergeAnswer`. */
  | {
      readonly phase: "failed";
      readonly message: string | null;
      readonly detail?: string | undefined;
    };

export type MergeAnswer =
  | { readonly kind: "read"; readonly reading: MergeReading }
  /** `detail` is what was answered word for word, where the message only sums it up. */
  | { readonly kind: "refused" | "unsent"; readonly message: string; readonly detail?: string }
  /** The last look before it went out ended it. */
  | { readonly kind: "stopped"; readonly hold: MergeHold }
  | { readonly kind: "unknown" };

export interface HeldMerge {
  /** One pull request on its host, whichever page or machine it is merged from. */
  readonly key: string;
  /** What the user saw when pressing. */
  readonly shown: Pick<PullRequestDetail, "headSha" | "baseBranch">;
  /** Reads it past every cache; null when that did not work. */
  readonly read: () => Promise<PullRequestDetail | null>;
  /** What speaks against merging it the way the user saw. */
  readonly against: (now: PullRequestDetail) => string | null;
  /** `stops` judges what is read of it at the very last. Nothing goes out unless it gives null. */
  readonly send: (stops: (now: PullRequestDetail) => MergeHold | null) => Promise<MergeAnswer>;
  readonly ended: (went: boolean) => void;
}

// These outlive the page, so leaving it neither stops the countdown nor allows a second merge.
export const mergeHoldsAtom = Atom.make<ReadonlyMap<string, MergeHold>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:merge-holds"),
);
const taken = new Map<string, () => void>();

/** Notices when the phone was put away and nothing here ran for a while. */
function watchClock() {
  let seen = Date.now();
  let stood = false;
  const look = () => {
    const now = Date.now();
    stood ||= now - seen > STILL_MEANT_MS;
    seen = now;
    return stood;
  };
  const ticks = setInterval(look, 1_000);
  return { stoodStill: look, stop: () => clearInterval(ticks) };
}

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
  setHold(key, { phase: "holding" });
  const clock = watchClock();
  const timer = setTimeout(() => {
    taken.delete(key);
    void carryOut(merge, clock);
  }, MERGE_UNDO_MS);
  taken.set(key, () => {
    clearTimeout(timer);
    clock.stop();
  });
}

/** Merges at once what the user has confirmed. */
export function mergeNow(merge: HeldMerge): void {
  if (!underWay(merge.key)) void carryOut(merge, watchClock());
}

/** Takes a merge back that has not gone out. */
export function undoMerge(key: string): void {
  const takeBack = taken.get(key);
  if (takeBack === undefined) return;
  takeBack();
  taken.delete(key);
  setHold(key, null);
}

async function carryOut(merge: HeldMerge, clock: ReturnType<typeof watchClock>): Promise<void> {
  const { key, shown } = merge;
  const end = (hold: MergeHold) => {
    clock.stop();
    setHold(key, hold);
    merge.ended(hold.phase === "read" && hold.reading.state !== "closed");
  };
  const stops = (now: PullRequestDetail): MergeHold | null => {
    if (clock.stoodStill()) return { phase: "dropped", why: "left" };
    if (hasLeftTheUser(now)) return { phase: "read", reading: now };
    if (now.headSha === undefined || now.headSha !== shown.headSha)
      return { phase: "dropped", why: "moved" };
    if (now.baseBranch !== shown.baseBranch) return { phase: "dropped", why: "retargeted" };
    const against = merge.against(now);
    return against === null ? null : { phase: "failed", message: against };
  };
  if (clock.stoodStill()) return end({ phase: "dropped", why: "left" });
  setHold(key, { phase: "sending" });
  const askedAt = Date.now();
  const now = await merge.read();
  if (clock.stoodStill()) return end({ phase: "dropped", why: "left" });
  if (now === null || Date.now() - askedAt > READ_LIMIT_MS)
    return end({ phase: "dropped", why: "unread" });
  const stopped = stops(now);
  if (stopped !== null) return end(stopped);

  const answer = await merge.send(stops);
  clock.stop();
  if (answer.kind === "stopped") return end(answer.hold);
  const failed = (): MergeHold =>
    answer.kind === "refused" || answer.kind === "unsent"
      ? { phase: "failed", message: answer.message, detail: answer.detail }
      : { phase: "failed", message: null };
  if (answer.kind === "unsent") return end(failed());
  if (answer.kind === "read" && hasLeftTheUser(answer.reading))
    return end({ phase: "read", reading: answer.reading });

  const refused = answer.kind === "refused";
  if (!refused) setHold(key, { phase: "checking" });
  const sentAt = Date.now();
  for (let looks = 0; ; looks += 1) {
    const seen = await merge.read();
    if (seen !== null && hasLeftTheUser(seen)) return end({ phase: "read", reading: seen });
    if (seen !== null && (refused || Date.now() - sentAt >= NEVER_ARRIVED_MS)) return end(failed());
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
