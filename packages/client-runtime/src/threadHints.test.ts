import { describe, expect, it } from "vite-plus/test";

import { rankThreadHints, type ThreadHintSource } from "./threadHints.ts";

const hints = (...sources: ReadonlyArray<ThreadHintSource>) =>
  sources.map((source, index) => ({ source, index }));

describe("rankThreadHints", () => {
  it("gives the line to what matters most, whatever order the hints come in", () => {
    const order: ReadonlyArray<ThreadHintSource> = [
      "connection",
      "editing-queued",
      "send-failed",
      "asks",
      "usage-limit",
      "stopping",
      "working",
      "queued",
      "goal",
      "room",
    ];
    for (const turn of order.keys()) {
      const mixed = [...order.slice(turn), ...order.slice(0, turn)];
      expect(rankThreadHints(hints(...mixed)).all.map(({ source }) => source)).toEqual(order);
    }
    for (const [index, source] of order.slice(0, -1).entries()) {
      expect(rankThreadHints(hints(...order.slice(index).toReversed())).shown?.source).toBe(source);
    }
  });

  it.each(["usage-limit-failed", "feedback-failed"] as const)(
    "tells of %s as of any error: after a lost machine, before what waits",
    (source) => {
      const { all } = rankThreadHints(hints("working", "asks", source, "connection"));
      expect(all.map((hint) => hint.source)).toEqual(["connection", source, "asks", "working"]);
    },
  );

  it("keeps every hint, two of one kind included, in the order they came", () => {
    const given = hints("feedback", "guest", "working", "feedback", "side-chats", "goal");
    const { all } = rankThreadHints(given);
    expect(all).toHaveLength(given.length);
    expect(all.map(({ index }) => index)).toEqual([2, 0, 1, 3, 5, 4]);
  });

  it("shows no line for what can only keep others company", () => {
    const quiet = hints("room", "context-window", "agents");
    expect(rankThreadHints(quiet)).toEqual({ shown: null, all: quiet });
    expect(rankThreadHints([]).shown).toBeNull();
  });
});
