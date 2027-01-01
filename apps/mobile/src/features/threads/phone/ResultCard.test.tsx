// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Atom from "effect/reactivity/Atom";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const shown = vi.hoisted(() => ({
  checkpoints: [] as ReadonlyArray<object>,
  opened: [] as Array<unknown>,
}));

vi.mock("react-native", () => {
  const Box = (props: { readonly children?: ReactNode }) =>
    createElement("div", null, props.children);
  return { View: Box };
});
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: (...to: unknown[]) => shown.opened.push(to) }),
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  usePhoneColors: () => ({ added: "green", danger: "red" }),
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: (props: { readonly color: string; readonly children?: ReactNode }) =>
    createElement("span", { "data-color": props.color }, props.children),
}));
vi.mock("../../../components/phone/FullTextSheet", () => ({ FullTextSheet: () => null }));
vi.mock("../../../components/phone/PressMorph", () => ({
  PressMorph: (props: {
    readonly accessibilityLabel?: string;
    readonly onPress: () => void;
    readonly children?: ReactNode;
  }) =>
    createElement(
      "a",
      { "aria-label": props.accessibilityLabel, onClick: props.onPress },
      props.children,
    ),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../state/threads", () => ({
  environmentThreadDetails: { checkpointSummariesAtom: () => Atom.make(shown.checkpoints) },
}));

import { ResultCard } from "./ResultCard";

const thread = (pullRequests: ReadonlyArray<object> = []) =>
  ({
    environmentId: "machine",
    id: "chat",
    projectId: "shop",
    latestRun: { runId: "run" },
    pullRequests,
  }) as unknown as EnvironmentThreadShell;
const file = (path: string, additions: number, deletions: number) => ({
  path,
  additions,
  deletions,
});
const changed = (...files: ReadonlyArray<object>) => {
  shown.checkpoints = [{ runId: "run", checkpointTurnCount: 7, files }];
};
const linked = (state: string) => [
  {
    host: "github.com",
    repository: "example/shop",
    number: 12,
    stack: null,
    url: "https://github.com/example/shop/pull/12",
    snapshot: { state, title: "Add a shop" },
  },
];

let host: HTMLElement;
let unmount = () => {};
const show = (pullRequests: ReadonlyArray<object> = []) => {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() => root.render(<ResultCard thread={thread(pullRequests)} />));
};
const texts = () => [...host.querySelectorAll("span")].map((span) => span.textContent);
const buttons = () => [...host.querySelectorAll("button")].map((button) => button.textContent);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(shown, { checkpoints: [], opened: [] });
  host = document.createElement("div");
});
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

it("tells what changed on one line that opens it, by name where it is one file", () => {
  changed(file("src/state/thread.ts", 1, 2));
  show();
  expect(texts()).toEqual(["thread.ts", "+1", "−2"]);
  expect(host.querySelector('[data-color="green"]')?.textContent).toBe("+1");
  expect(host.querySelector('[data-color="red"]')?.textContent).toBe("−2");
  expect(buttons()).toEqual([]);

  const line = host.querySelector("a")!;
  expect(line.getAttribute("aria-label")).toBe("thread.ts, 1 added, 2 removed");
  act(() => line.click());
  expect(shown.opened).toEqual([
    ["ThreadReview", { environmentId: "machine", threadId: "chat", turnCount: 7 }],
  ]);
});

it("counts several files, those of other repositories too", () => {
  shown.checkpoints = [
    {
      runId: "run",
      checkpointTurnCount: 1,
      files: [file("a.ts", 3, 0)],
      repositories: [{ files: [file("b.ts", 4, 5)] }],
    },
  ];
  show();
  expect(texts()).toEqual(["2 files changed", "+7", "−5"]);
});

it("hides open and merged pull request cards and keeps only file changes", () => {
  show(linked("open"));
  expect(host.innerHTML).toBe("");
  unmount();

  changed(file("a.ts", 1, 0));
  show(linked("open"));
  expect(buttons()).toEqual([]);
  expect(texts()).toEqual(["a.ts", "+1", "−0"]);
  unmount();

  show(linked("merged"));
  expect(buttons()).toEqual([]);
  expect(texts()).toEqual(["a.ts", "+1", "−0"]);
});
