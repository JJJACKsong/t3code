// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { RegistryContext } from "@effect/atom-react";
import type { HomeActiveRequest, HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  startsPlans: false,
  flow: {} as Record<string, unknown>,
  confirm:
    vi.fn<
      (request: {
        readonly onConfirm: () => void;
        readonly onCancel: () => void;
        readonly onDismiss: () => void;
      }) => void
    >(),
  storeKey: vi.fn(async (_input: unknown) => ({
    _tag: "Success",
    value: { file: "/private/key" },
  })),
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
    View: (props: { readonly pointerEvents?: string; readonly children?: ReactNode }) =>
      createElement("div", { "data-touch": props.pointerEvents }, props.children),
    createAnimatedComponent: (component: unknown) => component,
  },
  interpolate: () => 0,
  useAnimatedStyle: () => ({}),
  useSharedValue: () => ({ get: () => 0, set: () => {} }),
  withSequence: () => 0,
  withSpring: () => 0,
  withTiming: () => 0,
}));
vi.mock("../../../lib/appState", () => ({ useReduceMotionEnabled: () => false }));
vi.mock("../../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../../components/phone/motion", () => ({
  collapse: undefined,
  usePhoneMotion: () => ({ reduceMotion: false }),
  REFLOW: undefined,
  useEntering: () => {},
}));
vi.mock("./homeReplies", () => ({
  homeReplyKey: () => "",
  readHomeReply: (key: string) => registry.get(typedAtom)[key]?.text ?? "",
}));
vi.mock("./homeRequests", () => ({
  answerDraftKey: () => "",
  homeChangedAtom: () => changedAtom,
  homeStandingAtom: () => standingAtom,
  questionStepAtom: () => stepAtom,
  typedHomeReply: (request: HomeActiveRequest) => ({
    key: request.key,
    store: (text: string) => store(request.key, text),
  }),
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  tapHaptic: () => {},
  useLabelWidth: () => 0,
  usePhoneColors: () => ({ onAccent: "#000000" }),
  usePhoneTextSize: () => (size: number) => ({ fontSize: size }),
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: ({ children }: { readonly children?: ReactNode }) =>
    createElement("p", null, children),
}));
vi.mock("../../../components/phone/PhoneTextArea", () => ({
  PhoneTextArea: (props: { readonly value: string; readonly onChangeText: (t: string) => void }) =>
    createElement("textarea", {
      value: props.value,
      onChange: (event: { readonly target: { readonly value: string } }) =>
        props.onChangeText(event.target.value),
    }),
}));
vi.mock("../../../components/phone/RoomMark", () => ({ RoomMark: () => null }));
vi.mock("../../../components/phone/PhoneSheet", () => ({
  PhoneSheet: ({ children }: { readonly children?: ReactNode }) =>
    createElement("section", null, children),
}));
vi.mock("../../../components/phone/SheetList", () => ({
  SheetList: () => null,
  SheetScroll: () => null,
}));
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
vi.mock("../../../state/projectClones", () => ({ useProjectClone: () => null }));
vi.mock("../../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({
    environment: { capabilities: { planImplement: mocks.startsPlans } },
  }),
}));
vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../../state/use-remote-environment-registry", () => ({
  useRemoteEnvironmentRuntime: () => ({ connectionState: "connected" }),
}));
vi.mock("../../../state/use-selected-thread-requests", () => ({
  userInputDraftsByRequestKeyAtom: Atom.make({}),
  useUserInputDrafts: () => ({}),
}));
vi.mock("../../../state/use-composer-drafts", () => ({
  get composerDraftsAtom() {
    return typedAtom;
  },
  get composerContextImportsAtom() {
    return importsAtom;
  },
  getComposerDraftSnapshot: (key: string) => registry.get(typedAtom)[key] ?? { text: "" },
  insertComposerDraftText: (
    key: string,
    value: string,
    at: { readonly text: string; readonly start: number; readonly end: number },
  ) => {
    // A caret follows what was typed after it in the meantime.
    const text = at.start === at.end ? (registry.get(typedAtom)[key]?.text ?? "") : at.text;
    store(key, text.slice(0, at.start) + value + text.slice(at.end));
  },
  setComposerContextImporting: (key: string, importing: boolean) =>
    registry.set(importsAtom, { [key]: importing }),
}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: vi.fn(), confirm: mocks.confirm }));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.storeKey }));
vi.mock("../../../state/server", async () => {
  const { make } = await import("effect/reactivity/Atom");
  return {
    serverEnvironment: {
      configValueAtom: () => make({ pastedSecretFiles: true }),
      storePastedSecret: { permissionAtom: () => make(true) },
    },
  };
});
vi.mock("../../projects/phone/MachinePages", () => ({}));
vi.mock("../../projects/phone/ProjectPicker", () => ({ ProjectPicker: () => null }));
vi.mock("../../threads/SecretRequestCard", () => ({ fillPendingSecretRequest: () => false }));
vi.mock("../../threads/new-task-flow-provider", () => ({
  NewTaskFlowProvider: ({ children }: { readonly children?: ReactNode }) => children,
  useNewTaskFlow: () => mocks.flow,
}));
vi.mock("../../threads/useNewTaskStart", () => ({
  useNewTaskStart: () => ({ attachmentBlockReason: null, worktreeBlockReason: null }),
}));
vi.mock("../../threads/useRememberThreadProject", () => ({ useRememberThreadProject: () => {} }));

import { makeThreadShellFixture } from "../../../test-fixtures";
import type { FullText } from "../../../components/phone/FullTextSheet";
import { Answer, AskCard, type ReplyTarget } from "./AskCard";
import { QuickTaskSheet } from "./QuickTaskSheet";
import { ReplySheet } from "./ReplySheet";
import type { HomeRequests } from "./useHomeRequests";

const registry = AtomRegistry.make();
const typedAtom = Atom.make<Record<string, { readonly text: string }>>({}).pipe(Atom.keepAlive);
const importsAtom = Atom.make<Record<string, boolean>>({}).pipe(Atom.keepAlive);
const standingAtom = Atom.make<"live" | "resolved">("live").pipe(Atom.keepAlive);
const changedAtom = Atom.make(false).pipe(Atom.keepAlive);
const stepAtom = Atom.make(0).pipe(Atom.keepAlive);
const store = (key: string, text: string) =>
  registry.update(typedAtom, (all) => ({ ...all, [key]: { text } }));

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
    render: (node: ReactNode) =>
      act(async () =>
        root.render(<RegistryContext.Provider value={registry}>{node}</RegistryContext.Provider>),
      ),
    button: (label: string) =>
      [...container.querySelectorAll("button")].find((item) => item.textContent === label)!,
    press: (target: HTMLElement) => act(async () => target.click()),
    /** A finger that goes down now, which a card that takes no touches does not feel. */
    tap: (target: HTMLElement) =>
      act(async () => {
        if (target.closest('[data-touch="none"]') === null) target.click();
      }),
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

function card(requests: HomeRequests, showsMachine = false) {
  return (
    <AskCard
      entry={entry}
      requests={requests}
      machineName={machineName}
      machineLink={() => "live"}
      showsMachine={showsMachine}
      arrangement={[...requests.requests.values()].map(({ request }) => request?.key).join()}
      last
      nowMs={Date.parse("2026-01-02T12:00:00.000Z")}
      onOpen={() => {}}
      workspace="App"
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

it("does not take the second of two quick taps for an answer to the next request", async () => {
  vi.useFakeTimers();
  try {
    using page = mount();
    const decide = vi.fn();
    await page.render(card(requestsOf(approval("one"), { decide })));
    await act(async () => vi.advanceTimersByTime(300));
    await page.tap(page.button("Go ahead"));
    await page.render(card(requestsOf(approval("two"), { decide })));
    await act(async () => vi.advanceTimersByTime(299));
    await page.tap(page.button("Go ahead"));
    expect(decide.mock.calls.map(([, request]) => request.key)).toEqual(["mac:lead:one"]);
    await act(async () => vi.advanceTimersByTime(1));
    await page.tap(page.button("Go ahead"));
    expect(decide).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("never lets a press that began on one command approve another of the same request", async () => {
  using page = mount();
  const decide = vi.fn();
  for (const inThread of [false, true]) {
    const draw = (detail: string) => {
      const request = running("one", detail);
      return page.render(answer(request, inThread, { answers: requestsOf(request, { decide }) }));
    };
    await draw("run this");
    const held = page.button("Go ahead");
    await draw("run this");
    expect(page.button("Go ahead")).toBe(held);
    await draw("delete everything");
    await page.press(held);
    expect(decide).not.toHaveBeenCalled();
  }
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
    /^App · Run the tests, waiting .*Handed over by Ship the release on MacBook/,
  );
  // A line of its own, so a long title never pushes the machine out of sight.
  const lines = () => [...page.container.querySelectorAll("p")].map((line) => line.textContent);
  expect(lines()).toContain("Runs on Mac mini");
  await page.render(card(requestsOf(approval("one")), true));
  expect(lines()).toContain("Runs on MacBook");
});

function answer(request: HomeActiveRequest, inThread: boolean, more = {}) {
  return (
    <Answer
      entry={entry}
      request={request}
      answers={requestsOf(request)}
      disabled={false}
      onOpen={() => {}}
      onReply={() => {}}
      onShowText={() => {}}
      {...(inThread ? { renderMarkdown: (markdown: string) => <i>{markdown}</i> } : {})}
      {...more}
    />
  );
}
const running = (id: string, detail: string) => {
  const request = approval(id);
  return { ...request, approval: { ...request.approval, detail } };
};
const labelsIn = (page: ReturnType<typeof mount>) =>
  [...page.container.querySelectorAll("button")].map((item) => item.textContent);

it("keeps the ways to allow more apart from yes, and shows the whole command in its conversation", async () => {
  using page = mount();
  const command = `run ${"long ".repeat(200)}end`;
  const onMoreChoices = vi.fn();
  const asking = running("long", command);
  await page.render(answer(asking, true, { onMoreChoices }));
  expect(labelsIn(page)).toEqual([
    command,
    "Go ahead",
    "Not now",
    "Not this one, and tell it",
    "More choices",
  ]);
  await page.press(page.button("More choices"));
  expect(onMoreChoices).toHaveBeenCalledOnce();

  // The message box of this conversation does not reach its subagent.
  const onOpen = vi.fn();
  const onReply = vi.fn();
  const child = approval("one", { child: { title: "Run the tests" } });
  await page.render(answer(child, true, { onOpen, onReply }));
  await page.press(page.button("Reply"));
  expect(onOpen).toHaveBeenCalledOnce();
  expect(onReply).not.toHaveBeenCalled();
});

it.each([true, false])(
  "says where a request takes no words that telling it something refuses it, in chat: %s",
  async (inThread) => {
    using page = mount();
    const onReply = vi.fn();
    const asking = approval("one");
    const wordless = { ...asking, approval: { ...asking.approval, supportsFeedback: false } };
    await page.render(answer(wordless, inThread, { onReply }));
    await page.press(page.button("Not this one, and tell it"));
    expect(onReply).toHaveBeenCalledOnce();
    await page.render(answer(asking, inThread, { onReply }));
    expect(labelsIn(page)).toContain("Not this one, and tell it");
  },
);

it.each([
  ["Home", false, `echo start && ${"x".repeat(400)} && rm -rf end`],
  ["Home", false, `echo start\n${"\n".repeat(20)}rm -rf end`],
  ["its conversation", true, `echo start && ${"x".repeat(5_000)} && rm -rf end`],
])(
  "lets a command %s shows in part run only after all of it was opened",
  async (_, inThread, command) => {
    using page = mount();
    const id = `cut-${command.length}`;
    let shown: FullText | null = null;
    const more = {
      onMoreChoices: () => {},
      onShowText: (content: FullText) => {
        shown = content;
      },
    };
    await page.render(answer(running(id, command), inThread, more));
    const [preview, ...buttons] = labelsIn(page);
    const [, left] = /^echo start[^]*?(\d+) characters left out[^]*rm -rf end$/.exec(preview!)!;
    const words = preview!.replace(`${left} characters left out`, "");
    expect(words.length + Number(left)).toBe(command.length);
    expect(buttons).toEqual(["See the full command", "Not now", "Not this one, and tell it"]);

    await page.press(page.button("See the full command"));
    expect(shown).toMatchObject({ text: command });
    // Two quick taps must not open it and allow it: that waits until the sheet is gone.
    expect(labelsIn(page).slice(1)).toEqual(buttons);
    await act(async () => shown!.onRead!());
    expect(labelsIn(page).slice(1)).toEqual([
      "Go ahead",
      "Not now",
      "Not this one, and tell it",
      "More choices",
    ]);

    // Read in one place is read in the other, but another command is not.
    await page.render(answer(running(id, command), !inThread, more));
    expect(labelsIn(page)).toContain("Go ahead");
    await page.render(answer(running(id, `${command}!`), inThread, more));
    expect(labelsIn(page)).not.toContain("Go ahead");
  },
);

it("still shows what a stopped agent asked, and lets it be put away", async () => {
  using page = mount();
  const asked = (id: string, choices: ReadonlyArray<string>) => ({
    id,
    header: "Branch",
    question: `Which ${id}?`,
    multiSelect: false,
    options: choices.map((label) => ({ label, description: label, preview: `about ${label}` })),
  });
  const stopped = {
    ...question,
    key: "mac:lead:stopped",
    question: {
      requestId: RuntimeRequestId.make("stopped"),
      questions: [asked("branch", ["main", "next"]), asked("name", [])],
      responseCapability: "not_resumable",
      dismissible: true,
    },
  } as unknown as HomeActiveRequest;
  const dismiss = vi.fn();
  const answers = requestsOf(stopped, { dismiss });
  await page.render(answer(stopped, true, { answers }));
  expect(page.container.textContent).toContain("about next");
  expect(page.container.textContent).toContain("The agent stopped before you answered.");
  expect(page.button("main").disabled).toBe(true);
  expect(labelsIn(page)).toEqual(["main", "next", "Next", "Not now"]);
  await page.press(page.button("Next"));
  expect(page.container.textContent).toContain("Which name?");
  await page.press(page.button("Not now"));
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(entry, stopped);
  await page.press(page.button("Back"));
  await page.render(answer(stopped, false, { answers }));
  expect(labelsIn(page)).toEqual(["main", "next", "Take a look", "Next", "Not now"]);
});

it("starts a plan only on a machine that takes it as one step", async () => {
  using page = mount();
  const plan = {
    kind: "plan",
    key: "mac:lead:p",
    thread: { environmentId: MAC, threadId: ThreadId.make("lead") },
    child: null,
    plan: { planId: "p", markdown: "# Ship it\n\nFirst the tests." },
  } as unknown as HomeActiveRequest;
  const confirmPlan = vi.fn();
  const labels = () =>
    [...page.container.querySelectorAll("button")].map((item) => item.textContent).slice(1);
  await page.render(card(requestsOf(plan, { confirmPlan })));
  expect(labels()).toEqual(["Ship itFirst the tests.", "Take a look"]);
  mocks.startsPlans = true;
  await page.render(card(requestsOf(plan, { confirmPlan })));
  expect(labels()).toEqual(["Ship itFirst the tests.", "Do it", "Take a look"]);
  await page.press(page.button("Do it"));
  expect(confirmPlan).toHaveBeenCalledExactlyOnceWith(entry, plan);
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
} as unknown as Extract<HomeActiveRequest, { kind: "question" }>;

/** The sheet for a reply that is on its way until `land`. */
function replySheet(request: HomeActiveRequest) {
  let land = (_result: "sent" | "failed") => {};
  const send = () =>
    new Promise<"sent" | "failed">((resolve) => {
      land = resolve;
    });
  registry.set(typedAtom, {});
  registry.set(standingAtom, "live");
  registry.set(changedAtom, false);
  const onClose = vi.fn();
  const onOpenThread = vi.fn();
  const requests = requestsOf(request, { say: send });
  let shown: ReplyTarget | null = null;
  const sheet = (target: ReplyTarget) => {
    shown = target;
    return (
      <ReplySheet
        open
        target={target}
        requests={requests}
        onClose={onClose}
        isShown={(asked) => asked === shown}
        onOpenThread={onOpenThread}
      />
    );
  };
  return {
    onClose,
    onOpenThread,
    sheet,
    /** The machine took `sent`, so the store keeps the rest. */
    land: (result: "sent" | "failed", rest = "") =>
      act(async () => {
        if (result === "sent") store(request.key, rest);
        land(result);
      }),
  };
}

it("leaves the next reply alone when the one before it arrives", async () => {
  using page = mount();
  const targets = [approval("one"), approval("two")].map((request) => ({ entry, request }));
  const { land, onClose, sheet } = replySheet(targets[0]!.request);
  await page.render(sheet(targets[0]!));
  expect(page.container.textContent).toContain(
    "Sending declines this request and passes your note to the agent.",
  );
  await page.type("use the other branch");
  await page.press(page.button("Not this one, and tell it"));
  await page.render(sheet(targets[1]!));
  await page.type("not this one either");
  await land("sent");
  expect(page.container.querySelector("textarea")!.value).toBe("not this one either");
  expect(onClose).not.toHaveBeenCalled();
});

it.each([
  ["an approval", approval("one"), "Not this one, and tell it"],
  ["a question", question, "Send"],
] as const)(
  "keeps what is added to the reply to %s while it goes out",
  async (_name, request, buttonLabel) => {
    using page = mount();
    const { land, onClose, onOpenThread, sheet } = replySheet(request);
    await page.render(
      sheet({ entry, request, ...(request.kind === "question" ? { questionId: "q" } : {}) }),
    );
    await page.type("use the other branch");
    await page.press(page.button(buttonLabel));
    await page.type("use the other branch and run the tests");
    await land("sent", "and run the tests");
    expect(page.container.querySelector("textarea")!.value).toBe("and run the tests");
    expect(page.container.textContent).toContain("added after the answer went out");
    expect(onClose).not.toHaveBeenCalled();
    await page.press(page.button("Take a look"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(request.thread);
  },
);

it("keeps the text on screen and says why when the request is dealt with elsewhere", async () => {
  using page = mount();
  const { land, onClose, sheet } = replySheet(question);
  await page.render(sheet({ entry, request: question, questionId: "q" }));
  await page.type("use the other branch");
  await page.press(page.button("Send"));
  await land("failed");
  expect(page.container.textContent).toContain("Your text is kept, try again.");
  await act(async () => registry.set(standingAtom, "resolved"));
  expect(page.container.querySelector("textarea")!.value).toBe("use the other branch");
  expect(page.container.textContent).toContain("so your text was not sent");
  expect(page.button("Send")).toBeUndefined();
  expect(onClose).not.toHaveBeenCalled();
});

it("sends nothing written for a command that has changed since, and says so", async () => {
  using page = mount();
  const request = approval("one");
  const { onClose, sheet } = replySheet(request);
  await page.render(sheet({ entry, request }));
  await page.type("only in the test folder");
  await act(async () => registry.set(changedAtom, true));
  expect(page.container.querySelector("textarea")!.value).toBe("only in the test folder");
  expect(page.container.textContent).toContain("nothing was sent. Your text is kept");
  expect(page.button("Send")).toBeUndefined();
  await page.press(page.button("See what it asks now"));
  expect(onClose).toHaveBeenCalledOnce();
});

it("asks about a pasted key before the reply holds it", async () => {
  using page = mount();
  const { sheet } = replySheet(question);
  const written: string[] = [];
  using _watch = {
    [Symbol.dispose]: registry.subscribe(typedAtom, (all) => written.push(all[question.key]!.text)),
  };
  await page.render(sheet({ entry, request: question, questionId: "q" }));
  const key = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
  await page.type("log in with ");
  await page.type(`log in with ${key}`);
  expect(page.container.querySelector("textarea")!.value).toBe("log in with ");
  await act(async () => mocks.confirm.mock.lastCall![0].onConfirm());
  expect(mocks.storeKey.mock.calls).toMatchObject([[{ input: { threadId: "lead", value: key } }]]);
  expect(page.container.querySelector("textarea")!.value).toMatch(/^log in with GITHUB_TOKEN \(/);
  expect(written.join()).not.toContain(key);
  await page.type("");
  await page.type(key);
  await act(async () => mocks.confirm.mock.lastCall![0].onDismiss());
  expect(page.container.querySelector("textarea")!.value).toBe("");
  expect(written.join()).not.toContain(key);
  // The user may still want it in the text.
  await page.type(key);
  expect(page.container.querySelector("textarea")!.value).toBe("");
  await act(async () => mocks.confirm.mock.lastCall![0].onCancel());
  expect(page.container.querySelector("textarea")!.value).toBe(key);
});

it("keeps a pasted key out however often the editor reports it", async () => {
  using page = mount();
  const { sheet } = replySheet(question);
  store(question.key, "");
  mocks.confirm.mockClear();
  const written: string[] = [];
  using _watch = {
    [Symbol.dispose]: registry.subscribe(typedAtom, (all) => written.push(all[question.key]!.text)),
  };
  await page.render(sheet({ entry, request: question, questionId: "q" }));
  const key = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
  const text = () => page.container.querySelector("textarea")!.value;
  await page.type("TOKEN=");
  await page.type(`TOKEN=${key}`);
  // What was typed on before the editor took the paste back; the second no longer ends the key.
  await page.type(`TOKEN=${key}x`);
  await page.type(`TOKEN=${key}xy`);
  expect(text()).toBe("TOKEN=xy");
  expect(mocks.confirm).toHaveBeenCalledOnce();
  await act(async () => mocks.confirm.mock.lastCall![0].onDismiss());
  await page.type(`TOKEN=${key}xyz`);
  expect(text()).toBe("TOKEN=xyz");
  expect(mocks.confirm).toHaveBeenCalledOnce();
  expect(written.join()).not.toContain(key);
  // Shown without it once, the editor has let go; a new paste is asked about again.
  await page.type("TOKEN=");
  await page.type(`TOKEN=${key}`);
  expect(mocks.confirm).toHaveBeenCalledTimes(2);
});

it("keeps out a second key that comes while the first is asked about or saved", async () => {
  using page = mount();
  const { sheet } = replySheet(question);
  store(question.key, "");
  mocks.confirm.mockClear();
  mocks.storeKey.mockClear();
  const written: string[] = [];
  using _watch = {
    [Symbol.dispose]: registry.subscribe(typedAtom, (all) => written.push(all[question.key]!.text)),
  };
  await page.render(sheet({ entry, request: question, questionId: "q" }));
  const body = "aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2);
  const [first, second, third] = [0, 1, 2].map((from) => `ghp_${body.slice(from, from + 36)}`);
  const text = () => page.container.querySelector("textarea")!.value;
  await page.type(first!);
  await page.type(`${first} and ${second}`);
  expect(text()).toBe(" and ");
  let saved = () => {};
  mocks.storeKey.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => (saved = resolve));
    return { _tag: "Success", value: { file: "/private/key" } };
  });
  await act(async () => mocks.confirm.mock.lastCall![0].onConfirm());
  await page.type(`${first} and ${second} then TOKEN=${third}`);
  expect(text()).toBe(" and  then TOKEN=");
  await act(async () => saved());
  expect(text()).toMatch(/^GITHUB_TOKEN \(.* and {2}then TOKEN=$/u);
  expect(mocks.storeKey).toHaveBeenCalledOnce();
  for (const key of [first, second, third]) expect(written.join()).not.toContain(key);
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
      environmentId={null}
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
