// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { RegistryContext } from "@effect/atom-react";
import type { HomeActiveRequest, HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  flow: {} as Record<string, unknown>,
  setAnswer: vi.fn(),
  setComposerDraftText: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly disabled?: boolean;
    readonly onPress?: () => void;
  }) =>
    createElement(
      "button",
      { "aria-label": props.accessibilityLabel, disabled: props.disabled, onClick: props.onPress },
      props.children,
    ),
  View: ({ children }: { readonly children?: ReactNode }) => createElement("div", null, children),
  useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { readonly children?: ReactNode }) => createElement("div", null, children),
  },
  interpolate: () => 0,
  useAnimatedStyle: () => ({}),
  useSharedValue: () => ({ get: () => 0, set: () => {} }),
  withSequence: () => 0,
  withSpring: () => 0,
  withTiming: () => 0,
}));
vi.mock("./motion", () => ({ APPEAR: undefined, collapse: undefined, REFLOW: undefined }));
vi.mock("./phoneTheme", () => ({
  tapHaptic: () => {},
  usePhoneColors: () => ({ onAccent: "#000000" }),
  usePhoneTextSize: () => (size: number) => ({ fontSize: size }),
}));
vi.mock("./PhoneText", () => ({
  PhoneText: ({ children }: { readonly children?: ReactNode }) =>
    createElement("p", null, children),
}));
vi.mock("./PhoneTextArea", () => ({
  PhoneTextArea: (props: { readonly value: string; readonly onChangeText: (t: string) => void }) =>
    createElement("textarea", {
      value: props.value,
      onChange: (event: { readonly target: { readonly value: string } }) =>
        props.onChangeText(event.target.value),
    }),
}));
vi.mock("./PhoneSheet", () => ({
  PhoneSheet: ({ children }: { readonly children?: ReactNode }) =>
    createElement("section", null, children),
}));
vi.mock("./QuestionSteps", () => ({ QuestionSteps: () => null }));
vi.mock("./SheetList", () => ({ SheetList: () => null, SheetScroll: () => null }));
vi.mock("./quickTask", () => ({ pointQuickTask: () => null }));
vi.mock("../../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: (props: {
    readonly attachments: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    readonly onRemove: (id: string) => void;
  }) =>
    props.attachments.map((item) =>
      createElement("button", { key: item.id, onClick: () => props.onRemove(item.id) }, item.name),
    ),
}));
vi.mock("../../../lib/scopedEntities", () => ({
  scopedThreadKey: (environmentId: string, threadId: string) => `${environmentId}:${threadId}`,
}));
vi.mock("../../../state/projectClones", () => ({ useProjectClone: () => null }));
vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../../state/use-remote-environment-registry", () => ({
  useRemoteEnvironmentRuntime: () => ({ connectionState: "connected" }),
}));
vi.mock("../../../state/use-selected-thread-requests", async () => {
  const { make } = await import("effect/reactivity/Atom");
  return {
    setUserInputDraftCustomAnswer: mocks.setAnswer,
    userInputDraftsByRequestKeyAtom: make({}),
  };
});
vi.mock("../../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: () => ({ text: "Written before" }),
  setComposerDraftText: mocks.setComposerDraftText,
}));
vi.mock("../../threads/new-task-flow-provider", () => ({
  NewTaskFlowProvider: ({ children }: { readonly children?: ReactNode }) => children,
  useNewTaskFlow: () => mocks.flow,
}));
vi.mock("../../threads/useNewTaskStart", () => ({
  useNewTaskStart: () => ({ attachmentBlockReason: null, worktreeBlockReason: null }),
}));
vi.mock("../../threads/useRememberThreadProject", () => ({ useRememberThreadProject: () => {} }));

import { makeThreadShellFixture } from "../../../test-fixtures";
import { userInputDraftsByRequestKeyAtom } from "../../../state/use-selected-thread-requests";
import { AskCard } from "./AskCard";
import { QuickTaskSheet } from "./QuickTaskSheet";
import { ReplySheet } from "./ReplySheet";
import type { HomeRequests } from "./useHomeRequests";

const MAC = EnvironmentId.make("mac");
const MINI = EnvironmentId.make("mini");
const machineName = (id: EnvironmentId) => (id === MAC ? "MacBook" : "Mac mini");

const entry: HomeWaitingEntry = {
  key: "mac:lead",
  environmentId: MAC,
  threadId: ThreadId.make("lead"),
  room: null,
  thread: makeThreadShellFixture({
    environmentId: MAC,
    id: ThreadId.make("lead"),
    title: "Ship the release",
  }),
  request: "approval",
  sinceMs: null,
};

function approval(id: string, overrides: Partial<HomeActiveRequest> = {}) {
  return {
    kind: "approval",
    key: `mac:lead:${id}`,
    thread: { environmentId: MAC, threadId: ThreadId.make("lead") },
    child: null,
    approval: {
      requestId: RuntimeRequestId.make(id),
      requestKind: "command",
      createdAt: "2026-01-02T11:00:00.000Z",
      detail: `run ${id}`,
      responseCapability: "live",
      supportsFeedback: true,
    },
    ...overrides,
  } as Extract<HomeActiveRequest, { kind: "approval" }>;
}

function requestsOf(request: HomeActiveRequest, overrides: Partial<HomeRequests> = {}) {
  return {
    states: new Map(),
    requests: new Map([[entry.key, { loaded: true, request }]]),
    ...overrides,
  } as HomeRequests;
}

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  return {
    container,
    render: (node: ReactNode) => act(async () => root.render(node)),
    button: (label: string) =>
      [...container.querySelectorAll("button")].find((item) => item.textContent === label)!,
    press: (target: HTMLElement) => act(async () => target.click()),
    type: (text: string) =>
      act(async () => {
        const area = container.querySelector("textarea")!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
          area,
          text,
        );
        area.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

function card(requests: HomeRequests) {
  return (
    <AskCard
      entry={entry}
      requests={requests}
      machineName={machineName}
      machineLink={() => "live"}
      showsMachine={false}
      last
      nowMs={Date.parse("2026-01-02T12:00:00.000Z")}
      onOpen={() => {}}
      onOpenThread={() => {}}
      onReply={() => {}}
      onShowText={() => {}}
    />
  );
}

it("never lets a press that began on one request approve the next", async () => {
  using page = mount();
  const decide = vi.fn();
  await page.render(card(requestsOf(approval("one"), { decide })));
  const held = page.button("Go ahead");
  await page.render(card(requestsOf(approval("two"), { decide })));
  // The finger comes up on the button it went down on.
  await page.press(held);
  expect(decide).not.toHaveBeenCalled();
  expect(page.container.textContent).toContain("The last one was already dealt with.");
  await page.press(page.button("Go ahead"));
  expect(decide.mock.calls[0]?.[1]).toMatchObject({ key: "mac:lead:two" });
});

it("names the machine and thread that run the command, and who handed it over", async () => {
  using page = mount();
  const asking = approval("one", {
    key: "mini:child:one",
    thread: { environmentId: MINI, threadId: ThreadId.make("child") },
    child: { title: "Run the tests" },
  });
  await page.render(card(requestsOf(asking)));
  expect(page.container.textContent).toMatch(
    /^Run the tests, waiting .*Handed over by Ship the release on MacBook/,
  );
  // A line of its own, so a long title never pushes the machine out of sight.
  expect([...page.container.querySelectorAll("p")].map((line) => line.textContent)).toContain(
    "Runs on Mac mini",
  );
});

it("leaves the next reply alone when the one before it arrives", async () => {
  using page = mount();
  let land = (_result: "sent") => {};
  const requests = requestsOf(approval("one"), {
    decide: () =>
      new Promise<"sent">((resolve) => {
        land = resolve;
      }),
  });
  const onClose = vi.fn();
  const isShown = vi.fn(() => false);
  const targets = [approval("one"), approval("two")].map((request) => ({ entry, request }));
  const sheet = (index: number) => (
    <ReplySheet
      open
      target={targets[index]!}
      requests={requests}
      onClose={onClose}
      isShown={isShown}
      onOpenThread={() => {}}
    />
  );
  await page.render(sheet(0));
  await page.type("use the other branch");
  await page.press(page.button("Send"));
  await page.render(sheet(1));
  await page.type("not this one either");
  await act(async () => land("sent"));
  expect(page.container.querySelector("textarea")!.value).toBe("not this one either");
  expect(isShown).toHaveBeenCalledExactlyOnceWith(targets[0]);
  expect(onClose).not.toHaveBeenCalled();
  await page.render(sheet(0));
  expect(page.container.querySelector("textarea")!.value).toBe("");
});

const question = {
  kind: "question",
  key: "mac:lead:ask",
  thread: { environmentId: MAC, threadId: ThreadId.make("lead") },
  child: null,
  question: {
    requestId: RuntimeRequestId.make("ask"),
    questions: [{ id: "q", question: "Which branch?", options: [] }],
  },
} as unknown as HomeActiveRequest;

it.each([
  ["an approval", approval("one")],
  ["a question", question],
])("keeps what is added to the reply to %s while it goes out", async (_name, request) => {
  using page = mount();
  mocks.setComposerDraftText.mockClear();
  let land = (_result: "sent") => {};
  const send = () =>
    new Promise<"sent">((resolve) => {
      land = resolve;
    });
  const onClose = vi.fn();
  const onOpenThread = vi.fn();
  const registry = AtomRegistry.make();
  let shown = true;
  const sheet = (
    <RegistryContext.Provider value={registry}>
      <ReplySheet
        open
        target={{ entry, request }}
        requests={requestsOf(request, { decide: send, answer: send })}
        onClose={onClose}
        isShown={() => shown}
        onOpenThread={onOpenThread}
      />
    </RegistryContext.Provider>
  );
  const reply = async () => {
    await page.type("use the other branch");
    await page.press(page.button("Send"));
    await page.type("use the other branch and run the tests");
    await act(async () => {
      registry.set(userInputDraftsByRequestKeyAtom, {});
      land("sent");
    });
  };
  await page.render(sheet);
  mocks.setAnswer.mockImplementation((key, { id }, customAnswer) =>
    registry.set(userInputDraftsByRequestKeyAtom, { [key]: { [id]: { customAnswer } } }),
  );
  await reply();
  expect(page.container.querySelector("textarea")!.value).toBe("and run the tests");
  expect(onClose).not.toHaveBeenCalled();

  // The request takes nothing more, so the rest goes on in its conversation.
  await page.press(page.button("Take a look"));
  const kept = ["mac:lead", "Written before\n\nand run the tests"];
  expect(mocks.setComposerDraftText.mock.calls).toEqual([kept]);
  expect(onClose).toHaveBeenCalledOnce();
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request.thread);

  // Closed before it landed: there is no sheet left to keep the rest in.
  shown = false;
  await reply();
  expect(mocks.setComposerDraftText.mock.calls).toEqual([kept, kept]);
  expect(onClose).toHaveBeenCalledOnce();
});

it("shows what is attached to a new task and lets it go", async () => {
  using page = mount();
  const removeAttachment = vi.fn();
  mocks.flow = {
    attachments: [{ id: "a", name: "secrets.pdf" }],
    draftKey: "new-task:1",
    projectScopes: [],
    prompt: "Look at this",
    removeAttachment,
    selectedProject: { environmentId: MAC, id: ProjectId.make("app"), title: "app" },
    submitting: false,
  };
  await page.render(
    <QuickTaskSheet
      open
      task={{ flowKey: "one", draftId: "new-task:1" }}
      machineName={machineName}
      machineCount={2}
      onClose={() => {}}
      onTaskChange={() => {}}
      onSent={() => {}}
      onMoreOptions={() => {}}
    />,
  );
  await page.press(page.button("secrets.pdf"));
  expect(removeAttachment).toHaveBeenCalledWith("a");
});
