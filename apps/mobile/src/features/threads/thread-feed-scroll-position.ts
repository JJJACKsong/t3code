import type { LegendListRef } from "@legendapp/list/react-native";

export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function resolveThreadWorkGroupInitialScroll(
  rows: ReadonlyArray<{ readonly id: string }>,
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? rows.findIndex((row) => row.id === position.rowId) : -1;
  return index >= 0 && position ? { index, viewOffset: -position.offsetWithinRow } : undefined;
}

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
  readonly deliveryDeferred: boolean;
}): AnchorId | null {
  // Keeping the first message's anchor holds a short thread in place; a follow-up never anchors.
  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  if (input.deliveryDeferred || input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}

export interface ThreadFeedReflowAnchor {
  readonly key: string;
  /** How far into the row the reading line falls, as a fraction of its height. */
  readonly ratio: number;
  readonly size: number;
}

export interface UserMessageToggleAnchor {
  readonly anchorKey: string;
  readonly pauseLiveFollow: true;
}

/**
 * Picks which row stays fixed when a long user message folds or opens.
 * Collapsing a message whose top is scrolled away keeps what follows it in place;
 * both directions pause live end-follow so streaming cannot yank the message away.
 */
export function resolveUserMessageToggleAnchor(input: {
  readonly expanded: boolean;
  readonly anchorKey: string;
  readonly anchorOffset: number | undefined;
  readonly nextKey: string | undefined;
}): UserMessageToggleAnchor {
  if (
    input.expanded &&
    input.anchorOffset !== undefined &&
    input.anchorOffset > 0 &&
    input.nextKey !== undefined
  ) {
    return { anchorKey: input.nextKey, pauseLiveFollow: true };
  }
  return { anchorKey: input.anchorKey, pauseLiveFollow: true };
}

/** Captures the manual scroll version at send start so drags during async work cancel auto-scroll. */
export function createSendScrollGuard(
  getUserScrollVersion: () => number,
  isAborted: () => boolean,
) {
  const versionAtSend = getUserScrollVersion();
  return () => !isAborted() && getUserScrollVersion() === versionAtSend;
}

/** The visible row under the reading line (in item positions) and the line's place in it. */
export function resolveThreadFeedReflowAnchor(
  rows: ReadonlyArray<{ readonly id: string }>,
  state: Pick<
    ReturnType<LegendListRef["getState"]>,
    "start" | "end" | "positionAtIndex" | "sizeAtIndex"
  >,
  readingLine: number,
): ThreadFeedReflowAnchor | undefined {
  for (let index = state.start; index <= state.end; index++) {
    const row = rows[index];
    const position = state.positionAtIndex(index);
    const size = state.sizeAtIndex(index);
    if (!row || position === undefined || !size) continue;
    if (readingLine >= position && readingLine < position + size) {
      return { key: row.id, ratio: (readingLine - position) / size, size };
    }
  }
  return undefined;
}
