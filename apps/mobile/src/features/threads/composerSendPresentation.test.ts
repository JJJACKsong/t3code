import { describe, expect, it } from "vite-plus/test";

import { resolveComposerSendPresentation } from "./composerSendPresentation";

const idle = {
  editingQueuedMessage: false,
  running: false,
  canSteer: false,
  followUpBehavior: "queue",
  deliveryDeferred: false,
} as const;

describe("resolveComposerSendPresentation", () => {
  it("never promises steering the provider cannot do", () => {
    const presentation = resolveComposerSendPresentation({
      ...idle,
      running: true,
      canSteer: false,
      followUpBehavior: "steer",
    });

    expect(presentation.label).toBe("Queue");
    expect(presentation.action).toBe("queue");
    expect(presentation.alternate).toBeNull();
    expect(presentation.choices).toEqual(["queue"]);
  });

  it("holds the pick for one message only while the turn still takes it", () => {
    const steering = {
      ...idle,
      running: true,
      canSteer: true,
      followUpBehavior: "steer",
      chosen: "restart",
    } as const;

    expect(resolveComposerSendPresentation({ ...steering, canRestart: true })).toMatchObject({
      action: "restart",
      choices: ["steer", "queue", "restart"],
    });
    expect(resolveComposerSendPresentation(steering)).toMatchObject({
      action: "steer",
      choices: ["steer", "queue"],
    });
    expect(
      resolveComposerSendPresentation({ ...steering, canRestart: true, canSteer: false }).action,
    ).toBe("queue");
  });
});
