import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import type { OrchestrationV2ProviderCapabilities } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { RunId } from "@t3tools/contracts/baseSchemas";
import {
  DOUBLE_TAP_MS,
  nextTapGuardState,
  remainingDoubleTapMs,
  resolveComposerSendPresentation,
  voiceWay,
  type RunningTurnTakes,
} from "./composerSendPresentation";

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

  const file = [{}];
  /** The capabilities as the providers report them, and what the server does with each way. */
  const turnOf = (
    turns: Partial<OrchestrationV2ProviderCapabilities["turns"]>,
    status: "running" | "starting" = "running",
  ): RunningTurnTakes => {
    const { takesLive, liveMessageStopsTools, canRestart } = deriveThreadQueueWorkflowState({
      thread: { id: "thread", activeProviderThreadId: "provider-thread" },
      runs: [{ id: "run", ordinal: 1, status, userMessageId: "first", activeAttemptId: "attempt" }],
      messages: [{ id: "first", text: "First" }],
      providerThreads: [
        { id: "provider-thread", appThreadId: "thread", providerSessionId: "session" },
      ],
      providerSessions: [
        {
          id: "session",
          status: "running",
          capabilities: {
            turns: {
              supportsActiveSteering: false,
              supportsInterrupt: true,
              supportsSteeringByInterruptRestart: false,
              supportsQueuedMessages: true,
              ...turns,
            },
          },
        },
      ],
      providerTurns: [{ runAttemptId: "attempt", status: "running" }],
      turnItems: [],
    } as never);
    return {
      runId: RunId.make("run"),
      live: takesLive,
      liveStopsTools: liveMessageStopsTools,
      restart: canRestart,
    };
  };
  const live = { supportsActiveSteering: true };
  const restarts = { supportsSteeringByInterruptRestart: true };
  const wordsOnly = { activeSteeringAcceptsAttachments: false };

  it.each([
    ["it starts over for a message", restarts, "Go on", [], ["queue", "restart"]],
    ["it only takes turns", {}, "Go on", [], ["queue", "restart"]],
    ["it cannot be stopped", { supportsInterrupt: false }, "Go on", [], ["queue"]],
    ["it listens", live, "Go on", [], ["steer", "queue", "restart"]],
    ["it listens, to a file", live, "Go on", file, ["steer", "queue", "restart"]],
    ["it takes words", { ...live, ...wordsOnly }, "Go on", [], ["steer", "queue", "restart"]],
    [
      "it takes words, not a file",
      { ...live, ...wordsOnly, ...restarts },
      "Go on",
      file,
      ["queue", "restart"],
    ],
    [
      "words cancel its tools",
      { ...live, activeSteeringInterruptsTools: true },
      "Go on",
      [],
      ["queue", "steer", "restart"],
    ],
    ["the message is a command", live, "/context all", [], ["queue", "restart"]],
  ] as const)(
    "on a phone tells an agent at work only when %s",
    (_name, turns, text, attachments, choices) => {
      const presentation = resolveComposerSendPresentation({
        ...idle,
        running: true,
        // Elsewhere starting over counts as steering.
        canSteer: true,
        followUpBehavior: "steer",
        into: { turn: turnOf(turns), message: { text, attachments } },
      });
      expect(presentation).toMatchObject({ choices, action: choices[0] });
    },
  );

  it.each(["preparing", "gone"])("on a phone only queues while the turn is %s", (phase) => {
    expect(
      resolveComposerSendPresentation({
        ...idle,
        running: true,
        canSteer: true,
        followUpBehavior: "steer",
        chosen: "steer",
        into: {
          turn: phase === "gone" ? null : turnOf(live, "starting"),
          message: { text: "Go on", attachments: [] },
        },
      }),
    ).toMatchObject({ choices: ["queue"], action: "queue", alternate: null });
  });

  it("holds the pick for one message only while the turn still takes it", () => {
    const send = (turns: Parameters<typeof turnOf>[0]) =>
      resolveComposerSendPresentation({
        ...idle,
        running: true,
        canSteer: true,
        followUpBehavior: "steer",
        chosen: "restart",
        into: { turn: turnOf(turns), message: { text: "Go on", attachments: [] } },
      }).action;
    expect(send(live)).toBe("restart");
    expect(send({ ...live, supportsInterrupt: false })).toBe("steer");
  });
});

describe("voiceWay", () => {
  it.each([
    [{ wordsOnly: false, transcribes: true }, true, "audio"],
    [{ wordsOnly: true, transcribes: true }, true, "words"],
    [{ wordsOnly: true, transcribes: false }, true, "none"],
    [{ wordsOnly: true, transcribes: true }, undefined, "words"],
    [{ wordsOnly: false, transcribes: true }, undefined, "ask"],
    [{ wordsOnly: true, transcribes: false }, false, "words"],
  ] as const)("with %o and recordings on: %s, speaking adds %s", (box, rawAudio, way) => {
    expect(voiceWay({ ...box, rawAudio, acceptsAudio: true })).toBe(way);
  });
});

describe("nextTapGuardState", () => {
  it("arms on target or stop switches and disarms immediately when disabled on unfold", () => {
    const idleStop = { token: false, armed: false, expired: true };
    const armedStop = nextTapGuardState(idleStop, {
      enabled: true,
      token: true,
      resetWhenFalse: true,
    });
    expect(armedStop).toEqual({ token: true, armed: true, expired: false });

    // Turning Stop back off clears the guard.
    expect(
      nextTapGuardState(armedStop, { enabled: true, token: false, resetWhenFalse: true }),
    ).toEqual({ token: false, armed: false, expired: true });

    // Saving a queued edit switches back to the normal draft and arms the guard.
    const armedDraft = nextTapGuardState(
      { token: "queued-1", armed: false, expired: true },
      { enabled: true, token: "normal", resetWhenFalse: false },
    );
    expect(armedDraft).toEqual({ token: "normal", armed: true, expired: false });

    // Unfolding disables the guard; folding back with the same token never re-arms 600ms.
    const unfolded = nextTapGuardState(armedDraft, {
      enabled: false,
      token: "normal",
      resetWhenFalse: false,
    });
    expect(unfolded).toEqual({ token: "normal", armed: false, expired: true });
    expect(
      nextTapGuardState(unfolded, { enabled: true, token: "normal", resetWhenFalse: false }),
    ).toEqual({ token: "normal", armed: false, expired: true });

    // Switching drafts while unfolded also stays disarmed on refold.
    const switchedWhileUnfolded = nextTapGuardState(unfolded, {
      enabled: false,
      token: "other",
      resetWhenFalse: false,
    });
    expect(
      nextTapGuardState(switchedWhileUnfolded, {
        enabled: true,
        token: "other",
        resetWhenFalse: false,
      }),
    ).toEqual({ token: "other", armed: false, expired: true });
  });
});

describe("remainingDoubleTapMs", () => {
  it("keeps the guard active until the full window elapses", () => {
    expect(remainingDoubleTapMs(0, 1000)).toBe(0);
    expect(remainingDoubleTapMs(1000, 1000)).toBe(DOUBLE_TAP_MS);
    expect(remainingDoubleTapMs(1000, 1599)).toBe(1);
    expect(remainingDoubleTapMs(1000, 1600)).toBe(0);
    expect(remainingDoubleTapMs(1000, 2000)).toBe(0);
  });
});
