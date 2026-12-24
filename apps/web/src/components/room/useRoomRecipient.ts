import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSeatView, RoomSeatId } from "@t3tools/contracts/room";
import { roomDraftNeedsRecipient } from "@t3tools/client-runtime/room-inbox";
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
  readonly prompt: string;
}) {
  const { environmentId, activeThreadId, groupChat, draftKey, prompt } = input;
  const { roomId, seats } = input.room;
  const [selections, setSelections] = useState<ReadonlyMap<string, RoomSelection>>(new Map());
  const selection = selections.get(draftKey);
  const chosenSeatId =
    selection &&
    (selection.mention === null || promptContainsRoomMention(prompt, selection.mention))
      ? selection.seatId
      : null;
  const rememberedSeatId = useRememberedRoomRecipient(environmentId, groupChat ? roomId : null);
  const selectedSeatId = chosenSeatId ?? rememberedSeatId;

  const isActive = (seat: ProjectRoomSeatView) =>
    seat.threadId === activeThreadId && seat.environmentId === environmentId;
  const defaultSeatId = rememberedSeatId ?? seats.find(isActive)?.seatId ?? null;
  const target =
    activeThreadId !== null && (groupChat || selectedSeatId !== null)
      ? resolveRoomDirectSendTarget({
          activeThreadId,
          activeEnvironmentId: environmentId,
          seats,
          selectedSeatId,
        })
      : null;

  const remember = (seatId: RoomSeatId | null) => {
    if (groupChat && roomId !== null) rememberRoomRecipient(environmentId, roomId, seatId);
  };
  const currentSelection = useStableCallback(() => selection);

  return {
    selectedSeatId,
    target,
    /** The seat's name when the message goes somewhere other than the open thread. */
    redirectedTo: target?.isRedirected ? target.name || target.handle : null,
    /** Whether the draft opens with another seat's handle that nobody chose as the recipient. */
    needsRecipient: (text: string) =>
      chosenSeatId === null && roomDraftNeedsRecipient(text, seats, defaultSeatId),
    select: (seatId: RoomSeatId | null, mention: string | null = null) => {
      // A mention counts once it is sent; deleting it from the draft takes it back.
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
      isCurrent: () => currentSelection() === selection,
      settle: () => {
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
