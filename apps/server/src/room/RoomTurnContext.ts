import { ROOM_DELTA_MAX_ITEMS } from "@t3tools/contracts/room";
import type { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { buildCompactRoomDelta } from "./RoomDeltaBuilder.ts";
import type * as RoomStore from "./RoomStore.ts";

export interface PreparedRoomDelta {
  readonly context: string;
  /** Must only be invoked AFTER the provider accepts the turn carrying `context`. */
  readonly commit: Effect.Effect<void>;
}

/**
 * Prepares a bounded incremental room delta WITHOUT advancing the seat cursor.
 * Call `commit` only after provider delivery is accepted; if skipped, refused, or
 * sent via a promptless native resume, the cursor remains untouched so zero context is lost.
 */
export const prepareRoomDeltaForProviderTurn = Effect.fn(
  "RoomTurnContext.prepareRoomDeltaForProviderTurn",
)(function* (input: {
  readonly roomStore: RoomStore.RoomStoreShape;
  readonly environmentId?: EnvironmentId | undefined;
  readonly threadId: ThreadId;
  readonly messageId?: MessageId | undefined;
  readonly runId?: RunId | undefined;
}) {
  const found = yield* input.roomStore.findActiveSeatByThread(input.threadId, input.environmentId);
  if (found === null) {
    return null;
  }

  const { room, seat } = found;
  if (input.messageId !== undefined || input.runId !== undefined) {
    const suppressForTurn = yield* input.roomStore.shouldSuppressDeltaForTurn({
      roomId: room.id,
      seatId: seat.seatId,
      messageId: input.messageId,
      runId: input.runId,
    });
    if (suppressForTurn) {
      return null;
    }
  }
  const latestSeq = yield* input.roomStore.getLatestSeq(room.id);
  const directoryChanged = room.directoryVersion > seat.directoryVersionSeen;
  const unreadWindow =
    latestSeq > seat.lastSeenSeq
      ? yield* input.roomStore.getUnreadWindowForSeat({
          roomId: room.id,
          seat,
          limit: ROOM_DELTA_MAX_ITEMS,
          directedOnly: seat.role !== "lead",
          throughSeq: latestSeq,
        })
      : { entries: [], totalVisibleCount: 0 };

  if (unreadWindow.entries.length === 0 && !directoryChanged) {
    if (latestSeq > seat.lastSeenSeq) {
      yield* input.roomStore.advanceSeatCursor({
        roomId: room.id,
        seatId: seat.seatId,
        seq: latestSeq,
        directoryVersionSeen: room.directoryVersion,
      });
    }
    return null;
  }

  const seats = directoryChanged ? yield* input.roomStore.listSeats(room.id) : [];
  const delta = buildCompactRoomDelta({
    room,
    seat,
    seats,
    unreadEntries: unreadWindow.entries,
    totalVisibleUnreadCount: unreadWindow.totalVisibleCount,
  });

  if (delta === null) {
    return null;
  }

  const commit = input.roomStore
    .advanceSeatCursor({
      roomId: room.id,
      seatId: seat.seatId,
      seq: latestSeq,
      directoryVersionSeen: room.directoryVersion,
    })
    .pipe(Effect.orDie);

  return { context: delta, commit };
});

/**
 * Convenience wrapper for tests/callers that immediately send the prepared prompt.
 * Prefer `prepareRoomDeltaForProviderTurn` inside `ProviderTurnStartService` so cursor
 * commits happen strictly after provider acceptance.
 */
export const appendRoomDeltaForProviderTurn = Effect.fn(
  "RoomTurnContext.appendRoomDeltaForProviderTurn",
)(function* (input: {
  readonly roomStore: RoomStore.RoomStoreShape;
  readonly environmentId?: EnvironmentId | undefined;
  readonly threadId: ThreadId;
  readonly messageId?: MessageId | undefined;
  readonly runId?: RunId | undefined;
  readonly text: string;
}) {
  if (input.text.includes("<t3_room_delta ")) {
    return input.text;
  }
  const prepared = yield* prepareRoomDeltaForProviderTurn({
    roomStore: input.roomStore,
    environmentId: input.environmentId,
    threadId: input.threadId,
    messageId: input.messageId,
    runId: input.runId,
  });
  if (prepared === null) {
    return input.text;
  }
  yield* prepared.commit;
  return input.text.length > 0 ? `${prepared.context}\n\n${input.text}` : prepared.context;
});
