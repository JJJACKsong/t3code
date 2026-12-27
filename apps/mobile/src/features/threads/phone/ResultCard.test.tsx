// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Atom from "effect/reactivity/Atom";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const shown = vi.hoisted(() => ({
  checkpoints: [] as ReadonlyArray<object>,
  pullRequests: [] as ReadonlyArray<object>,
  merging: {} as object,
  opened: [] as Array<unknown>,
}));

vi.mock("react-native", () => {
  const Box = (props: { readonly children?: ReactNode }) =>
    createElement("div", null, props.children);
  return { Pressable: Box, View: Box };
});
vi.mock("@react-navigation/native", () => ({
  useFocusEffect: () => {},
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
vi.mock("../../../components/phone/PhoneButton", () => ({
  PhoneButton: (props: { readonly label: string }) => createElement("button", null, props.label),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => () => {} }));
vi.mock("../../../state/pull-request-observations", () => ({
  useReconciledThreadPullRequests: () => shown.pullRequests,
}));
vi.mock("../../../state/pull-requests", () => ({ composerPullRequests: { detail: () => null } }));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: null, isPending: false, refresh: () => {} }),
}));
vi.mock("../../../state/threads", () => ({
  environmentThreadDetails: { checkpointSummariesAtom: () => Atom.make(shown.checkpoints) },
}));
vi.mock("../../pull-requests/pullRequestActions", () => ({
  MERGE_METHODS: { squash: { title: "Squash and merge" } },
}));
vi.mock("../../pull-requests/useMergeWithUndo", () => ({
  useMergeWithUndo: () => ({
    stage: null,
    lacks: null,
    ended: null,
    method: "squash",
    ...shown.merging,
  }),
}));
vi.mock("../../pull-requests/usePullRequestDiff", () => ({ pullRequestTarget: () => null }));
vi.mock("../../pull-requests/usePullRequestLiveChecks", () => ({
  usePullRequestLiveChecks: () => ({ title: "Add a shop", baseBranch: "main" }),
}));
vi.mock("../../pull-requests/usePullRequestStack", () => ({ usePullRequestStack: () => null }));

import { ResultCard } from "./ResultCard";

const thread = {
  environmentId: "machine",
  id: "chat",
  projectId: "shop",
  latestRun: { runId: "run" },
  pullRequests: [],
} as unknown as EnvironmentThreadShell;
const file = (path: string, additions: number, deletions: number) => ({
  path,
  additions,
  deletions,
});
const changed = (...files: ReadonlyArray<object>) => {
  shown.checkpoints = [{ runId: "run", checkpointTurnCount: 7, files }];
};
const linked = (state: string) => {
  shown.pullRequests = [
    {
      host: "github.com",
      repository: "example/shop",
      number: 12,
      stack: null,
      url: "https://github.com/example/shop/pull/12",
      snapshot: { state, title: "Add a shop" },
    },
  ];
};

let host: HTMLElement;
let unmount = () => {};
const show = () => {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() => root.render(<ResultCard thread={thread} />));
};
const texts = () => [...host.querySelectorAll("span")].map((span) => span.textContent);
const buttons = () => [...host.querySelectorAll("button")].map((button) => button.textContent);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(shown, { checkpoints: [], pullRequests: [], merging: {}, opened: [] });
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

it("has a button beside a pull request only for what the user decides", () => {
  changed(file("a.ts", 1, 0));
  linked("open");
  show();
  expect(buttons()).toEqual(["Good, merge it"]);
  expect(texts()).toContain("a.ts");
  unmount();

  shown.merging = { lacks: "Checks are running" };
  show();
  expect(buttons()).toEqual([]);
  expect(texts()).toContain("Checks are running");
  unmount();

  shown.merging = { stage: "holding" };
  show();
  expect(buttons()).toEqual(["Undo, about to merge"]);
  unmount();

  linked("merged");
  show();
  expect(buttons()).toEqual([]);
  expect(texts()).toEqual(["#12 Add a shop", "Merged ✓", "a.ts", "+1", "−0"]);
});
