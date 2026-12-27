// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Atom from "effect/reactivity/Atom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type * as Dialog from "../../../components/ui/Dialog";
import { makeThreadShellFixture } from "../../../test-fixtures";

const state = vi.hoisted(() => ({
  commands: [] as string[],
  asked: [] as Array<Parameters<typeof Dialog.confirm>[0]>,
  queued: vi.fn(async (_input: { text: string; afterRun?: boolean }) => "message"),
  goBack: vi.fn(),
}));
const thread = makeThreadShellFixture({
  environmentId: EnvironmentId.make("env"),
  id: ThreadId.make("thread"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
});

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ canGoBack: () => true, goBack: state.goBack }),
}));
vi.mock("../../../components/phone/PhoneButton", () => ({
  PhoneButton: (props: { label: string; onPress: () => void }) =>
    createElement("button", { onClick: props.onPress }, props.label),
}));
vi.mock("../../../components/ui/Dialog", () => ({
  alert: vi.fn(),
  confirm: (request: Parameters<typeof Dialog.confirm>[0]) => state.asked.push(request),
}));
vi.mock("../../../state/entities", () => ({ useThreadShell: () => thread }));
vi.mock("../../../state/presentation", () => ({
  environmentPresentations: { connectionPhaseAtom: () => Atom.make("connected") },
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: {
    configValueAtom: () =>
      Atom.make(() => ({
        providers: [
          {
            instanceId: thread.modelSelection.instanceId,
            slashCommands: state.commands.map((name) => ({ name })),
          },
          { instanceId: ProviderInstanceId.make("other"), slashCommands: [{ name: "compact" }] },
        ],
      })),
  },
}));
vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../../state/queue-thread-command", () => ({ queueThreadCommand: state.queued }));

import { CompactContext } from "./CompactContext";

function render() {
  const host = document.createElement("div");
  const threadRef = { environmentId: thread.environmentId, threadId: thread.id };
  act(() => createRoot(host).render(createElement(CompactContext, { threadRef })));
  return host.querySelector("button");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.asked = [];
  vi.clearAllMocks();
});

it("compacts only once the user confirms, and goes back to the conversation", async () => {
  state.commands = ["compact"];
  render()!.click();
  expect(state.queued).not.toHaveBeenCalled();
  await act(async () => state.asked[0]!.onConfirm());
  expect(state.queued).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ text: "/compact", afterRun: true }),
  );
  expect(state.goBack).toHaveBeenCalledOnce();
});

it("is not there where the thread's own provider cannot compact", () => {
  state.commands = ["review"];
  expect(render()).toBeNull();
});
