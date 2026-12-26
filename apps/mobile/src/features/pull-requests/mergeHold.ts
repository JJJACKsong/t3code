import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";

export const MERGE_UNDO_MS = 4_000;
/** A phone put away in between stops the clock. What it wakes up to this late no longer counts. */
const STILL_MEANT_MS = 10_000;

export type MergeHold =
  | { readonly phase: "holding" }
  | { readonly phase: "sending" }
  | { readonly phase: "merged" }
  /** Nothing was merged, and the user has not been told yet. */
  | { readonly phase: "dropped"; readonly why: "moved" | "left" }
  | { readonly phase: "failed"; readonly message: string };

export interface HeldMerge {
  /** One pull request on one machine, whichever page it is merged from. */
  readonly key: string;
  /** The commit the user saw. */
  readonly headSha: string;
  readonly headNow: () => string | undefined;
  /** Merges that commit and no other. Answers with what went wrong, or null. */
  readonly send: () => Promise<string | null>;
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

const underWay = (hold: MergeHold | undefined) =>
  hold?.phase === "holding" || hold?.phase === "sending" || hold?.phase === "merged";

/** Merges after a moment to take it back. */
export function holdMerge(merge: HeldMerge): void {
  const { key } = merge;
  if (underWay(appAtomRegistry.get(mergeHoldsAtom).get(key))) return;
  const heldAt = Date.now();
  setHold(key, { phase: "holding" });
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      if (Date.now() - heldAt > STILL_MEANT_MS) {
        setHold(key, { phase: "dropped", why: "left" });
        return;
      }
      if (merge.headNow() !== merge.headSha) {
        setHold(key, { phase: "dropped", why: "moved" });
        return;
      }
      setHold(key, { phase: "sending" });
      void merge
        .send()
        .then((message) =>
          setHold(key, message === null ? { phase: "merged" } : { phase: "failed", message }),
        );
    }, MERGE_UNDO_MS),
  );
}

/** Takes a merge back that has not gone out. */
export function undoMerge(key: string): void {
  const timer = timers.get(key);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(key);
  setHold(key, null);
}
