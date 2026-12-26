import {
  useComposerThreadDraft,
  saveRoomSend,
  useComposerDraftStore,
  type ComposerThreadTarget,
} from "~/composerDraftStore";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSeatView, RoomSeatId } from "@t3tools/contracts/room";
import {
  canReplyToRoomSeat,
  type RoomReply,
  roomDraftNeedsRecipient,
} from "@t3tools/client-runtime/room-inbox";
import { useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import type { useActiveRoomContext } from "./RoomRecipientSwitcher";
import { promptContainsRoomMention, resolveRoomDirectSendTarget } from "./roomInbox.logic";
import { rememberRoomRecipient, useRememberedRoomRecipient } from "./roomRecipientStore";

type RoomSelection = {
  readonly seatId: RoomSeatId;
  /** The handle whose `@mention` made the choice, which holds while the draft contains it. */
  readonly mention: string | null;
};

/**
 * Which seat a composer in a room writes to. The group chat keeps its last recipient, chosen
 * from the menu or by a sent mention; a seat's own thread writes to that seat.
 */
export function useRoomRecipient(input: {
  readonly environmentId: EnvironmentId;
  readonly room: ReturnType<typeof useActiveRoomContext>;
  readonly activeThreadId: ThreadId | null;
  readonly groupChat: boolean;
  readonly draftKey: string;
  readonly draftTarget: ComposerThreadTarget;
  readonly prompt: string;
}) {
  const { environmentId, activeThreadId, groupChat, draftKey, prompt } = input;
  const { roomId, seats } = input.room;
  const [selections, setSelections] = useState<ReadonlyMap<string, RoomSelection>>(new Map());
  const draft = useComposerThreadDraft(input.draftTarget);
  const reply = draft.roomReply ?? null;
  const setReply = useComposerDraftStore((store) => store.setReplyTo);
  const cancelReply = () => setReply(input.draftTarget, null);
  const selection = selections.get(draftKey);
  const chosenSeatId =
    selection &&
    (selection.mention === null || promptContainsRoomMention(prompt, selection.mention))
      ? selection.seatId
      : null;
  const rememberedSeatId = useRememberedRoomRecipient(environmentId, groupChat ? roomId : null);
  const retrySeatId = draft.roomSend?.seatId ?? null;
  const selectedSeatId = draft.replyTo
    ? null
    : (reply?.seatId ?? chosenSeatId ?? retrySeatId ?? rememberedSeatId);

  const isActive = (seat: ProjectRoomSeatView) =>
    seat.threadId === activeThreadId && seat.environmentId === environmentId;
  const defaultSeatId = rememberedSeatId ?? seats.find(isActive)?.seatId ?? null;
  const resolved =
    activeThreadId !== null && (groupChat || selectedSeatId !== null)
      ? resolveRoomDirectSendTarget({
          activeThreadId,
          activeEnvironmentId: environmentId,
          seats,
          selectedSeatId,
        })
      : null;

  const target =
    (draft.roomSend && draft.roomSend.roomId !== roomId) ||
    (reply &&
      resolved &&
      (reply.roomId !== roomId ||
        input.room.paused ||
        !canReplyToRoomSeat(resolved, draft.images.length + draft.files.length > 0)))
      ? null
      : resolved;
  const remember = (seatId: RoomSeatId | null) => {
    if (groupChat && roomId !== null) rememberRoomRecipient(environmentId, roomId, seatId);
  };
  const currentSelection = useStableCallback(() => reply ?? selection);

  return {
    reply,
    startReply: (value: RoomReply) => roomId && setReply(input.draftTarget, { ...value, roomId }),
    cancelReply,
    selectedSeatId,
    target,
    /** The seat's name when the message goes somewhere other than the open thread. */
    redirectedTo: target?.isRedirected ? target.name || target.handle : null,
    /** Whether the draft opens with another seat's handle that nobody chose as the recipient. */
    needsRecipient: (text: string) =>
      !draft.replyTo &&
      !reply &&
      chosenSeatId === null &&
      retrySeatId === null &&
      roomDraftNeedsRecipient(text, seats, defaultSeatId),
    select: (seatId: RoomSeatId | null, mention: string | null = null) => {
      if (reply) {
        if (mention !== null) return;
        cancelReply();
      }
      // A mention counts once it is sent; deleting it from the draft takes it back.
      if (retrySeatId !== null && retrySeatId !== seatId)
        saveRoomSend(input.draftTarget, undefined);
      if (mention === null) remember(seatId);
      setSelections((prev) => {
        const next = new Map(prev);
        if (seatId === null) next.delete(draftKey);
        else next.set(draftKey, { seatId, mention });
        return next;
      });
    },
    /** Called when a send starts; the result settles the choice unless the user made another. */
    beginSend: () => ({
      isCurrent: () => currentSelection() === (reply ?? selection),
      settle: () => {
        if (reply) {
          if (currentSelection() === reply) cancelReply();
          return;
        }
        if (!selection || (!groupChat && selection.mention === null)) return;
        remember(selection.seatId);
        setSelections((prev) => {
          if (prev.get(draftKey) !== selection) return prev;
          const next = new Map(prev);
          next.delete(draftKey);
          return next;
        });
      },
    }),
  };
}
