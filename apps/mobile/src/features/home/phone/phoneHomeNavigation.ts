import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { appAtomRegistry } from "../../../state/atom-registry";

export type PhoneHomeTab = "now" | "chats";
export type PhoneHomePage = PhoneHomeTab | "tasks" | "folders";

export type PhoneHomeCommand =
  | { readonly seq: number; readonly kind: "selectTab"; readonly tab: PhoneHomeTab }
  | { readonly seq: number; readonly kind: "dismissSheet" };

/** Tracks the active PhoneHome sub-page so the native bottom bar highlights the right tab. */
export const phoneHomePageAtom = Atom.make<PhoneHomePage>("now").pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:phone-home-page"),
);

/** Monotonic command channel so bottom-bar actions do not depend on mounted callbacks. */
export const phoneHomeCommandAtom = Atom.make<PhoneHomeCommand | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:phone-home-command"),
);

let nextCommandSeq = 0;
const handledSeqByRegistry = new WeakMap<AtomRegistry.AtomRegistry, number>();

export function getHandledPhoneHomeCommandSeq(
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): number {
  return handledSeqByRegistry.get(registry) ?? 0;
}

export function markPhoneHomeCommandHandled(
  seq: number,
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): void {
  const current = handledSeqByRegistry.get(registry) ?? 0;
  if (seq > current) handledSeqByRegistry.set(registry, seq);
}

/** Pure read of an unconsumed selectTab command emitted before PhoneHome mounted. */
export function peekPendingPhoneHomeTab(
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): { readonly seq: number; readonly tab: PhoneHomeTab } | null {
  const command = registry.get(phoneHomeCommandAtom);
  if (command === null || command.kind !== "selectTab") return null;
  return command.seq > getHandledPhoneHomeCommandSeq(registry)
    ? { seq: command.seq, tab: command.tab }
    : null;
}

function writeCommand(
  command:
    | { readonly kind: "selectTab"; readonly tab: PhoneHomeTab }
    | { readonly kind: "dismissSheet" },
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): void {
  nextCommandSeq += 1;
  registry.set(phoneHomeCommandAtom, { ...command, seq: nextCommandSeq });
}

export function requestPhoneHomeTab(
  tab: PhoneHomeTab,
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): void {
  writeCommand({ kind: "selectTab", tab }, registry);
}

export function dismissPhoneHomeSheet(registry: AtomRegistry.AtomRegistry = appAtomRegistry): void {
  writeCommand({ kind: "dismissSheet" }, registry);
}

let activeNewTask: (() => void) | null = null;

export function registerPhoneHomeNewTask(handler: () => void): () => void {
  activeNewTask = handler;
  return () => {
    if (activeNewTask === handler) activeNewTask = null;
  };
}

export function startPhoneHomeNewTask(
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): boolean {
  const page = registry.get(phoneHomePageAtom);
  if (page !== "now" && page !== "chats") return false;
  if (!activeNewTask) return false;
  activeNewTask();
  return true;
}
