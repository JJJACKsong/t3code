import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { watchHomeReplies } from "../../home/phone/homeReplySettlement";
import { useGlobalVoiceInput } from "../../voice-input/VoiceInputProvider";
import { messageTargetAtom, type MessageTarget } from "./messageTarget";

const NO_TARGET = Atom.make<MessageTarget>({
  ask: null,
  waits: false,
  pressed: false,
  several: false,
});

/** What the message box of a conversation speaks to. Never a request where `thread` is null. */
export function useMessageTarget(thread: ScopedThreadRef | null): MessageTarget {
  const target = useAtomValue(thread ? messageTargetAtom(thread) : NO_TARGET);
  const answers = thread !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stored replies follow their machines for as long as a page that takes them is there
  useEffect(() => (answers ? watchHomeReplies() : undefined), [answers]);
  const voice = useGlobalVoiceInput();
  // What is being dictated was begun as an ordinary message, although no word of it is there yet.
  const dictates =
    thread !== null &&
    voice.isBusy &&
    voice.ownerKey === scopedThreadKey(thread.environmentId, thread.threadId);
  return dictates && target.ask !== null ? { ...target, ask: null, pressed: false } : target;
}
