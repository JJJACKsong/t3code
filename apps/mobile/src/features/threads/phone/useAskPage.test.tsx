// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { RegistryContext } from "@effect/atom-react";
import type { HomeActiveRequest, HomeWaitingEntry } from "@t3tools/client-runtime/home-overview";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, createElement, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => {
  const Box = (props: { readonly style?: CSSProperties; readonly children?: ReactNode }) =>
    createElement("div", { style: props.style }, props.children);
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
vi.mock("../../../components/phone/SheetList", () => ({ SheetScroll: nothing }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: nothing }));
vi.mock("../../../components/phone/phoneTheme", () => ({
  ROW_GAP: 2,
  rowCorners: () => ({}),
  textEms: () => 0,
  usePhoneColors: () => ({}),
}));
vi.mock("../../home/phone/homeRequests", () => ({
  get homeSendingAtom() {
    return sendingAtom;
  },
  get homeSendStatesAtom() {
    return statesAtom;
  },
}));
vi.mock("./askEntry", () => ({ threadAsksAtom: () => asksAtom }));

import { ThreadHints } from "./ThreadHints";
import { useAskPage, useCardsAtRest } from "./useAskPage";

const ENTRY = { key: "chat" } as HomeWaitingEntry;
const asksAtom = Atom.make(new Map<string, unknown>()).pipe(Atom.keepAlive);
const sendingAtom = Atom.make(new Map<string, HomeActiveRequest>()).pipe(Atom.keepAlive);
const statesAtom = Atom.make(new Map<string, string>()).pipe(Atom.keepAlive);
const CARD_HEIGHT = 200;

/** The end of a conversation: its cards, and under them the line over the message box. */
function End() {
  const { held, show, shown } = useAskPage(ENTRY, true);
  const atRest = useCardsAtRest(shown.map(({ key }) => key).join());
  return (
    <>
      {shown.map(({ key }) => (
        <div key={key} id={key} data-takes={atRest} style={{ height: CARD_HEIGHT }} />
      ))}
      <ThreadHints
        keepsPlace={shown.length > 0}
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
    </>
  );
}

let registry: AtomRegistry.AtomRegistry;
let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

const ask = (...keys: string[]) =>
  act(() =>
    registry.set(asksAtom, new Map([["chat", { requests: keys.map((key) => ({ key })) }]])),
  );
const card = (key: string) => container.querySelector<HTMLElement>(`#${key}`);
/** How far a card is from the message box, at the end of a page that stands on it. */
function overBox(key: string) {
  let height = 0;
  for (let at = card(key)?.nextElementSibling; at; at = at.nextElementSibling) {
    height += Number.parseFloat((at as HTMLElement).style.height);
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
  const before = overBox("a");
  ask("a", "b");
  expect(container.textContent).toContain("Something new");
  expect(card("b")).toBeNull();
  expect(overBox("a")).toBe(before);
  act(() => container.querySelector("button")!.click());
  expect(card("b")).not.toBeNull();
  expect(container.textContent).not.toContain("Something new");
});

it("takes no press on the next card right after it came up", () => {
  ask("a", "b");
  ask("a", "b", "c");
  act(() => vi.advanceTimersByTime(300));
  expect(card("b")!.dataset.takes).toBe("true");
  ask("c");
  expect(card("c")!.dataset.takes).toBe("false");
  act(() => vi.advanceTimersByTime(299));
  expect(card("c")!.dataset.takes).toBe("false");
  act(() => vi.advanceTimersByTime(1));
  expect(card("c")!.dataset.takes).toBe("true");
});
