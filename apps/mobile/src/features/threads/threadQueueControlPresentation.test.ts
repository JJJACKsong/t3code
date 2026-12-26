import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import { describe, expect, it } from "vite-plus/test";

import { queuedMessageWay, resolveThreadQueueRowControls } from "./threadQueueControlPresentation";

describe("threadQueueControlPresentation", () => {
  it.each([
    { busy: false, isEditing: false, expected: true },
    { busy: true, isEditing: false, expected: false },
  ])(
    "gates sending a stopped thread's queued message with $busy busy and $isEditing editing",
    ({ busy, isEditing, expected }) => {
      const controls = resolveThreadQueueRowControls({
        busy,
        isEditing,
        canPromoteToSteer: false,
        canSendNow: true,
        text: "Queued message",
      });

      expect(controls.canSend).toBe(expected);
    },
  );

  it("keeps the row already open in the composer from being reopened or steered", () => {
    const editing = resolveThreadQueueRowControls({
      busy: false,
      canPromoteToSteer: true,
      canSendNow: false,
      isEditing: true,
      text: "Being edited",
    });

    expect(editing.isEditing).toBe(true);
    expect(editing.canEdit).toBe(false);
    expect(editing.canSend).toBe(false);
    expect(editing.canDismiss).toBe(true);
  });

  it("lets the owner cancel a guest's queued message but not rewrite it", () => {
    const guest = resolveThreadQueueRowControls({
      busy: false,
      canPromoteToSteer: true,
      canSendNow: false,
      isGuestMessage: true,
      text: "Why?",
    });

    expect(guest.canEdit).toBe(false);
    expect(guest.canDismiss).toBe(true);
  });

  const listens = { supportsActiveSteering: true };
  it.each([
    ["Go on", "running", {}, "restart"],
    ["Go on", "running", listens, "live"],
    ["Go on", "starting", {}, "restart"],
    ["Go on", "starting", listens, "when-ready"],
    ["Go on", "preparing", listens, "when-ready"],
    ["Go on", "compacting", listens, "skip-compaction"],
    ["Go on", "over", listens, "start"],
    ["Go on", "another provider", listens, "restart"],
    ["/compact", "running", {}, "first"],
    ["/compact", "running", listens, "first"],
    ["Please $review this", "running", listens, "first"],
    ["Please $pay this", "running", listens, "live"],
    ["/goal Ship it", "running", listens, "restart"],
    ["/goal", "running", listens, "first"],
    ["/goal clear", "running", listens, "first"],
  ] as const)(
    "says what sending %j now does while the turn is %s, with %o",
    (text, turn, turns, way) => {
      const over = turn === "over";
      const status = turn === "preparing" || turn === "starting" ? turn : "running";
      const waysIn = (order: ReadonlyArray<string>) => {
        const workflow = deriveThreadQueueWorkflowState({
          thread: { id: "thread", activeProviderThreadId: "provider-thread" },
          runs: [
            {
              id: "run",
              ordinal: 1,
              status: over ? "completed" : status,
              userMessageId: "now",
              activeAttemptId: "attempt",
              providerInstanceId: "codex",
            },
            ...order.map((id, index) => ({
              id,
              ordinal: 2 + index,
              status: "queued",
              userMessageId: id,
            })),
          ],
          messages: [
            {
              id: "now",
              role: "user",
              text: turn === "compacting" ? "/compact" : "First",
              attachments: [],
            },
            { id: "it", text, attachments: [] },
            { id: "other", text: "Later", attachments: [] },
          ],
          providerThreads: [
            { id: "provider-thread", appThreadId: "thread", providerSessionId: "session" },
          ],
          providerSessions: [
            {
              id: "session",
              driver: "codex",
              status: "running",
              capabilities: {
                turns: {
                  supportsActiveSteering: false,
                  supportsInterrupt: true,
                  supportsSteeringByInterruptRestart: true,
                  supportsQueuedMessages: true,
                  ...turns,
                },
              },
            },
          ],
          providerTurns:
            status === "running" ? [{ runAttemptId: "attempt", status: "running" }] : [],
          turnItems: [],
        } as never);
        return queuedMessageWay(workflow, order.indexOf("it"), {
          instanceId: turn === "another provider" ? "claude" : "codex",
          skills: [{ name: "review" }],
        });
      };
      expect(waysIn(["other", "it"])).toBe(way);
      // What only changes its place has nothing left to do at the front.
      expect(waysIn(["it", "other"])).toBe(way === "first" ? "is-first" : way);
    },
  );
});
