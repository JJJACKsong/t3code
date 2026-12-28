import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "./atom-registry";

/** By thread, the message that was to go into a turn already over and queued behind the next. */
export const lateFollowUpsAtom = Atom.make<Readonly<Record<string, string>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:late-follow-ups"),
);

export function markLateFollowUp(threadKey: string, messageId: string): void {
  appAtomRegistry.update(lateFollowUpsAtom, (late) => ({ ...late, [threadKey]: messageId }));
}

export function clearLateFollowUp(threadKey: string): void {
  appAtomRegistry.update(lateFollowUpsAtom, ({ [threadKey]: _shown, ...late }) => late);
}
