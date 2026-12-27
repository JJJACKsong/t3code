import { describe, expect, it } from "vite-plus/test";
import {
  createSendScrollGuard,
  resolveThreadFeedReflowAnchor,
  resolveThreadFeedSubmissionAnchor,
  resolveUserMessageToggleAnchor,
} from "./thread-feed-scroll-position";

describe("resolveThreadFeedSubmissionAnchor", () => {
  it("anchors the first user message in a thread", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "first-message",
        hasStartedTurn: false,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBe("first-message");
  });

  // regression: #7897 stop pushing follow-up messages to the top
  it("does not anchor a thread that has already started a turn", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "second-message",
        hasStartedTurn: true,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBeNull();
  });
});

describe("resolveThreadFeedReflowAnchor", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const positions = [0, 100, 2100];
  const sizes = [100, 2000, 50];
  const state = {
    start: 0,
    end: 2,
    positionAtIndex: (index: number) => positions[index]!,
    sizeAtIndex: (index: number) => sizes[index]!,
  };

  // regression: #45206 width changes anchor the passage under the reading line, not a row's top
  it("anchors the reading line's place inside a long row whose top is off screen", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 1600)).toEqual({
      key: "b",
      ratio: 0.75,
      size: 2000,
    });
  });

  it("finds no anchor when the reading line is past the visible rows", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 2150)).toBeUndefined();
  });
});

describe("createSendScrollGuard", () => {
  it("cancels both enqueue follow and post-dismiss scroll when the user drags during async send", async () => {
    let userScrollVersion = 1;
    let aborted = false;
    let dismissingKeyboard = false;
    const scrollToEndCalls: number[] = [];

    const runSend = async (onAsyncWork: () => Promise<void>) => {
      const shouldFollowSend = createSendScrollGuard(
        () => userScrollVersion,
        () => aborted,
      );
      const onWillEnqueue = () => {
        if (!shouldFollowSend()) return;
        dismissingKeyboard = true;
      };
      await onAsyncWork();
      onWillEnqueue();
      if (shouldFollowSend()) scrollToEndCalls.push(userScrollVersion);
    };

    // Normal send with no user drag enqueues keyboard follow and scrolls to end.
    await runSend(async () => {});
    expect(dismissingKeyboard).toBe(true);
    expect(scrollToEndCalls).toEqual([1]);

    // Drag during async work before onWillEnqueue cancels both.
    dismissingKeyboard = false;
    scrollToEndCalls.length = 0;
    await runSend(async () => {
      userScrollVersion += 1;
    });
    expect(dismissingKeyboard).toBe(false);
    expect(scrollToEndCalls).toEqual([]);

    // Abort cancels follow even without a scroll.
    aborted = true;
    await runSend(async () => {});
    expect(dismissingKeyboard).toBe(false);
    expect(scrollToEndCalls).toEqual([]);
  });
});

describe("resolveUserMessageToggleAnchor", () => {
  it("always pauses live end-follow when expanding or collapsing", () => {
    expect(
      resolveUserMessageToggleAnchor({
        expanded: false,
        anchorKey: "msg-1",
        anchorOffset: 120,
        nextKey: "msg-2",
      }),
    ).toEqual({ anchorKey: "msg-1", pauseLiveFollow: true });

    expect(
      resolveUserMessageToggleAnchor({
        expanded: true,
        anchorKey: "msg-1",
        anchorOffset: 120,
        nextKey: "msg-2",
      }),
    ).toEqual({ anchorKey: "msg-2", pauseLiveFollow: true });

    expect(
      resolveUserMessageToggleAnchor({
        expanded: true,
        anchorKey: "msg-1",
        anchorOffset: 0,
        nextKey: "msg-2",
      }),
    ).toEqual({ anchorKey: "msg-1", pauseLiveFollow: true });

    expect(
      resolveUserMessageToggleAnchor({
        expanded: true,
        anchorKey: "msg-1",
        anchorOffset: 120,
        nextKey: undefined,
      }),
    ).toEqual({ anchorKey: "msg-1", pauseLiveFollow: true });
  });
});
