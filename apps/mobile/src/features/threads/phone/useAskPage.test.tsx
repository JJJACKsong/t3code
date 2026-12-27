// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { RegistryContext } from "@effect/atom-react";
import type { HomeActiveRequest, HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, createElement, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => {
  const Box = (props: {
    readonly pointerEvents?: string;
    readonly style?: CSSProperties;
    readonly children?: ReactNode;
  }) =>
    createElement("div", { style: props.style, "data-touch": props.pointerEvents }, props.children);
  return { Keyboard: { dismiss: () => {} }, Pressable: Box, View: Box };
});
const nothing = vi.hoisted(() => () => null);
vi.mock("../../../components/phone/PhoneButton", () => ({ PhoneButton: nothing }));
vi.mock("../../../components/phone/PhoneRow", () => ({ ProgressWave: nothing }));
vi.mock("../../../components/phone/PhoneSheetWindow", () => ({ PhoneSheetWindow: nothing }));
vi.mock("../../../components/phone/PhoneSmallButton", () => ({
  PhoneSmallButton: (props: { readonly label: string; readonly onPress: () => void }) =>
    createElement("button", { onClick: props.onPress }, props.label),
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: (props: { readonly children?: ReactNode }) => createElement("p", null, props.children),
}));
vi.mock("../../../components/phone/SheetAction", () => ({ SheetTitle: nothing }));
vi.mock("../../../components/phone/SheetList", () => ({
  SheetList: nothing,
  SheetScroll: nothing,
}));
vi.mock("../../../components/phone/FullTextSheet", () => ({ FullTextSheet: nothing }));
vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../PendingUserInputCard", () => ({ QuestionText: nothing }));
vi.mock("./useMachine", () => ({ useMachine: () => ({ machine: "Mac", link: "live" }) }));
vi.mock("../../home/phone/AskCard", () => ({
  Answer: (props: { readonly request: HomeActiveRequest }) =>
    createElement("i", { id: props.request.key }),
  AnsweringNote: nothing,
  ASK_CARD: {},
  useAnswering: () => ({ disabled: false }),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: nothing }));
vi.mock("../../../components/phone/phoneTheme", () => ({
  ROW_GAP: 2,
  rowCorners: () => ({}),
  textEms: () => 0,
  usePhoneColors: () => ({}),
}));
vi.mock("../../home/phone/homeRequests", () => ({
  homeAnswers: {},
  homeSends: { subscribe: () => () => {}, snapshot: () => NO_STATES },
  get homeSendingAtom() {
    return sendingAtom;
  },
  get homeSendStatesAtom() {
    return statesAtom;
  },
}));
vi.mock("./askEntry", () => ({ threadAsksAtom: () => asksAtom }));

import { ThreadHints } from "./ThreadHints";
import { UnderBarHost } from "./UnderBar";
import { ThreadAsks } from "./ThreadAsks";
import { useAskPage } from "./useAskPage";

const ENTRY = { key: "chat" } as HomeWaitingEntry;
const asksAtom = Atom.make(new Map<string, unknown>()).pipe(Atom.keepAlive);
const sendingAtom = Atom.make(new Map<string, HomeActiveRequest>()).pipe(Atom.keepAlive);
const statesAtom = Atom.make(new Map<string, string>()).pipe(Atom.keepAlive);
const NO_STATES = new Map();
const CARD_HEIGHT = 200;

/** The end of a conversation: its cards, and under them what the message box says. */
function End() {
  const { held, show, shown } = useAskPage(ENTRY, true);
  return (
    <UnderBarHost>
      <ThreadAsks
        entry={ENTRY}
        requests={shown}
        workspaceRoot={null}
        onReply={() => {}}
        onOpenThread={() => {}}
      />
      <ThreadHints
        floats={shown.length > 0}
        hints={
          held
            ? [
                {
                  source: "asks",
                  text: "Something new",
                  actions: [{ label: "Go there", onPress: () => show(held.key) }],
                },
              ]
            : []
        }
      />
    </UnderBarHost>
  );
}

let registry: AtomRegistry.AtomRegistry;
let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

const request = (key: string) => ({
  key,
  kind: "question",
  child: null,
  thread: { environmentId: "mac", threadId: "chat" },
  question: { questions: [] },
});
const ask = (...keys: string[]) =>
  act(() => registry.set(asksAtom, new Map([["chat", { requests: keys.map(request) }]])));
const card = (key: string) =>
  container.querySelector(`#${key}`)?.closest<HTMLElement>("div") ?? null;
/** How far a card is from the message box, at the end of a page that stands on it. */
function overBox(key: string) {
  let height = 0;
  for (let at = card(key)?.nextElementSibling; at; at = at.nextElementSibling) {
    const { height: own, position } = (at as HTMLElement).style;
    if (position !== "absolute") height += Number.parseFloat(own || `${CARD_HEIGHT}`);
  }
  return height;
}

beforeEach(() => {
  vi.useFakeTimers();
  registry = AtomRegistry.make();
  container = document.createElement("div");
  root = createRoot(container);
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <End />
      </RegistryContext.Provider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("leaves the card in view where it is when another request comes, and leads to that one", () => {
  ask("a");
  expect(overBox("a")).toBe(0);
  ask("a", "b");
  expect(container.textContent).toContain("Something new");
  expect(card("b")).toBeNull();
  expect(overBox("a")).toBe(0);
  act(() => container.querySelector("button")!.click());
  expect(card("b")).not.toBeNull();
  expect(container.textContent).not.toContain("Something new");
});

it("takes no press on the next card right after it came up", () => {
  ask("a", "b");
  ask("a", "b", "c");
  act(() => vi.advanceTimersByTime(300));
  expect(card("b")!.dataset.touch).toBe("auto");
  ask("c");
  expect(card("c")!.dataset.touch).toBe("none");
  act(() => vi.advanceTimersByTime(299));
  expect(card("c")!.dataset.touch).toBe("none");
  act(() => vi.advanceTimersByTime(1));
  expect(card("c")!.dataset.touch).toBe("auto");
});
