import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { buildCompactRoomDelta, visibleDeltaEntriesForSeat } from "./RoomDeltaBuilder.ts";
import type * as RoomStore from "./RoomStore.ts";

/**
 * Fail-open incremental room delta injector called at provider turn start.
 * Never mutates the visible user message bubble, never touches `ownerLastReadSeq`,
 * and injects 0 bytes when there are no unseen entries or directory changes.
 */
export const appendRoomDeltaForProviderTurn = Effect.fn(
  "RoomTurnContext.appendRoomDeltaForProviderTurn",
)(function* (input: {
  readonly roomStore: RoomStore.RoomStoreShape;
  readonly threadId: ThreadId;
  readonly text: string;
}) {
  if (input.text.includes("<t3_room_delta ")) {
    return input.text;
  }

  const found = yield* input.roomStore.findActiveSeatByThread(input.threadId);
  if (found === null) {
    return input.text;
  }

  const { room, seat } = found;
  const latestSeq = yield* input.roomStore.getLatestSeq(room.id);
  const directoryChanged = room.directoryVersion > seat.directoryVersionSeen;
  const rawEntries =
    latestSeq > seat.lastSeenSeq
      ? yield* input.roomStore.listEntries({
          roomId: room.id,
          afterSeq: seat.lastSeenSeq,
          limit: 50,
        })
      : [];
  const unreadEntries = visibleDeltaEntriesForSeat({
    entries: rawEntries,
    seat,
    afterSeq: seat.lastSeenSeq,
  });

  if (unreadEntries.length === 0 && !directoryChanged) {
    if (latestSeq > seat.lastSeenSeq) {
      yield* input.roomStore.advanceSeatCursor({
        roomId: room.id,
        seatId: seat.seatId,
        seq: latestSeq,
        directoryVersionSeen: room.directoryVersion,
      });
    }
    return input.text;
  }

  const seats = directoryChanged ? yield* input.roomStore.listSeats(room.id) : [];
  const delta = buildCompactRoomDelta({
    room,
    seat,
    seats,
    unreadEntries,
  });

  // Only advance this seat's cursor; Owner's `ownerLastReadSeq` stays completely independent.
  yield* input.roomStore.advanceSeatCursor({
    roomId: room.id,
    seatId: seat.seatId,
    seq: latestSeq,
    directoryVersionSeen: room.directoryVersion,
  });

  if (delta === null) {
    return input.text;
  }
  return input.text.length > 0 ? `${delta}\n\n${input.text}` : delta;
});
