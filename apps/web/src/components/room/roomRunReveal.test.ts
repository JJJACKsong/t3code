import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { findRunResponse } from "./roomRunReveal";

const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread:api") };
const say = (runId: string, messageId: string) => ({
  item: { type: "assistant_message", runId, messageId },
});

/** A thread whose pages load one at a time, newest first. */
function pagedThread(pages: ReadonlyArray<ReadonlyArray<unknown>>) {
  const loaded = Atom.keepAlive(Atom.make(1));
  const spies = [
    vi.spyOn(environmentThreadDetails, "quietThreadAtom").mockReturnValue(
      Atom.make((get) => ({
        projection: { visibleTurnItems: pages.slice(0, get(loaded)).toReversed().flat() },
      })) as never,
    ),
    vi.spyOn(environmentThreadDetails, "historyAtom").mockReturnValue(
      Atom.make((get) => ({
        loading: false,
        hasMoreHistory: get(loaded) < pages.length,
      })) as never,
    ),
    vi.spyOn(environmentThreadDetails, "statusAtom").mockReturnValue(Atom.make("live") as never),
    vi.spyOn(environmentThreadDetails, "errorAtom").mockReturnValue(Atom.make(null) as never),
  ];
  const load = vi
    .spyOn(threadEnvironment.loadEarlierHistory, "run")
    .mockImplementation((registry) =>
      Effect.sync(() => {
        registry.update(loaded, (count) => count + 1);
        return { _tag: "loaded" } as never;
      }),
    );
  const registry = AtomRegistry.make();
  return {
    load,
    find: (runId: string) =>
      findRunResponse(registry, ref, RunId.make(runId), new AbortController().signal),
    [Symbol.dispose]() {
      registry.dispose();
      load.mockRestore();
      for (const spy of spies) spy.mockRestore();
    },
  };
}

it("pages back to the run's last response and stops there", async () => {
  using thread = pagedThread([
    [say("run:3", "m5")],
    [say("run:2", "m3"), say("run:2", "m4")],
    [say("run:1", "m1")],
  ]);
  await expect(thread.find("run:2")).resolves.toEqual({
    _tag: "found",
    messageId: MessageId.make("m4"),
  });
  expect(thread.load).toHaveBeenCalledOnce();
});

it("tells a run without a response from one the thread no longer has", async () => {
  using thread = pagedThread([[{ item: { type: "command_execution", runId: "run:2" } }]]);
  await expect(thread.find("run:2")).resolves.toEqual({ _tag: "silent" });
  await expect(thread.find("run:1")).resolves.toEqual({ _tag: "missing" });
  expect(thread.load).not.toHaveBeenCalled();
});
