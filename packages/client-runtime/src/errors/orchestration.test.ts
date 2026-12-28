import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2ThreadLaunchError } from "@t3tools/contracts/orchestrationV2";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { threadChangeFailureText, wasLaunchThreadIdTaken } from "./orchestration.ts";

const launchError = (fields: { readonly threadIdTaken?: true } = {}) =>
  new OrchestrationV2ThreadLaunchError({
    commandId: CommandId.make("command-1"),
    projectId: ProjectId.make("project-1"),
    message: "Failed to launch thread",
    ...fields,
  });

describe("wasLaunchThreadIdTaken", () => {
  it("recognizes a launch refused because its thread id is taken, after a wire round trip", () => {
    const codec = Schema.toCodecJson(OrchestrationV2ThreadLaunchError);
    const decode = (error: OrchestrationV2ThreadLaunchError) =>
      Schema.decodeSync(codec)(Schema.encodeSync(codec)(error));

    expect(wasLaunchThreadIdTaken(decode(launchError({ threadIdTaken: true })))).toBe(true);
    expect(wasLaunchThreadIdTaken(decode(launchError()))).toBe(false);
    expect(wasLaunchThreadIdTaken(new Error("Failed to launch thread"))).toBe(false);
  });
});

describe("threadChangeFailureText", () => {
  const text = (message: string) => threadChangeFailureText(new Error(message), "Not settled.");

  it("never shows the thread id the server names", () => {
    expect(
      text("Thread e974-1 is waiting on an approval or question. Answer it before settling."),
    ).toBe("This thread is waiting for your answer. Answer it first, then settle it.");
    expect(text("Thread e974-1 does something new.")).toBe("Not settled.");
    expect(text("The disk is full.")).toBe("The disk is full.");
  });
});
