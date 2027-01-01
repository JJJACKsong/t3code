import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { threadStreamHaptics } from "./threadStreamHaptics";

const tick = vi.hoisted(() => vi.fn());
// oxlint-disable t3code/no-mock-soup-in-tests -- Node has no Expo haptics or device storage. The atom registry and subscription lifecycle are real.
vi.mock("expo-haptics", () => ({ selectionAsync: tick }));
vi.mock("../../state/preferences", () => ({
  get mobilePreferencesAtom() {
    return preferences;
  },
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { messagesAtom: () => messages },
}));

// oxlint-enable t3code/no-mock-soup-in-tests

const setting = (streamingHapticsEnabled: boolean) =>
  AsyncResult.success({ streamingHapticsEnabled });
const preferences = Atom.make(setting(false));
const reply = (text: string) => [{ id: "reply", role: "assistant", streaming: true, text }];
const source = Atom.make(reply("one")).pipe(Atom.keepAlive);
const read = vi.fn();
const messages = Atom.make((get) => {
  read();
  return get(source);
}).pipe(Atom.setIdleTTL(0));

it("subscribes only while enabled and silently seeds every time it is enabled", () => {
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  registry.mount(
    threadStreamHaptics({
      environmentId: EnvironmentId.make("env"),
      threadId: ThreadId.make("thread"),
    }),
  );
  registry.set(source, reply("one two"));
  expect(read).not.toHaveBeenCalled();
  registry.set(preferences, setting(true));
  expect(tick).not.toHaveBeenCalled();
  registry.set(source, reply("one two three"));
  expect(tick).toHaveBeenCalledTimes(1);
  registry.set(preferences, setting(false));
  read.mockClear();
  registry.set(source, reply("one two three four"));
  expect(read).not.toHaveBeenCalled();
  registry.set(preferences, setting(true));
  expect(tick).toHaveBeenCalledTimes(1);
  registry.set(source, reply("one two three four five"));
  expect(tick).toHaveBeenCalledTimes(2);
});
