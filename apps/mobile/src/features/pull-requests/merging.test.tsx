// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import { RegistryContext } from "@effect/atom-react";
import type { PullRequestDetail } from "@t3tools/contracts/pullRequest";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  run: (_command: string, _input: never): Promise<unknown> => Promise.resolve(null),
}));

vi.mock("react-native", () => ({
  View: ({ children }: { readonly children?: ReactNode }) => createElement("div", null, children),
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (original) => ({
  ...(await original<object>()),
  runAtomCommand: (_registry: unknown, command: string, input: never) => mocks.run(command, input),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (input: never) => mocks.run(command, input),
}));
vi.mock("../../state/pull-requests", () => ({
  composerPullRequests: {
    detail: () => shownAtom,
    activity: () => shownAtom,
    runAction: "runAction",
    readAnew: "readAnew",
  },
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(AsyncResult.initial()),
  saveMobilePreferences: "save",
}));
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone: () => true }));
vi.mock("./usePullRequestPermissions", () => ({
  usePullRequestPermissions: () => ({ connected: true, canWrite: true }),
}));
vi.mock("./usePullRequestDiff", () => ({
  pullRequestTarget: ({ environmentId, ...input }: { readonly environmentId: string }) => ({
    environmentId,
    input,
  }),
}));
vi.mock("./usePullRequestAction", () => ({
  usePullRequestAction: () => ({ available: () => false, busy: false, perform: () => {} }),
}));
vi.mock("../../components/phone/phoneTheme", () => ({
  doneHaptic: () => {},
  errorHaptic: () => {},
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => createElement("p", null, children),
}));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/SplitButton", () => ({
  SplitButton: (props: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  }) =>
    createElement(
      "button",
      { disabled: props.disabled, onClick: props.onPress, id: "page" },
      props.label,
    ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (
    _title: string,
    _message: string,
    buttons?: ReadonlyArray<{ readonly onPress?: () => void }>,
  ) => buttons?.at(-1)?.onPress?.(),
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { PullRequestMergeControls } from "./PullRequestMergeControls";
import { useMergeWithUndo } from "./useMergeWithUndo";

const UNDO_MS = 4_000;
const ready = {
  provider: "github",
  url: "https://github.com/example/shop/pull/1",
  repository: "example/shop",
  number: 1,
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  headSha: "a",
  baseBranch: "main",
  updatedAt: "2030-01-01T00:00:00.000Z",
  observedAt: 1,
  checks: [{ name: "test", status: "success" }],
  capabilities: { actions: ["merge"], mergeMethods: ["squash", "merge"] },
  viewerPermissions: { actions: ["merge"] },
  mergeCapabilities: { merge: true, squash: true, rebase: true },
} as unknown as PullRequestDetail;
/** What the phone shows. */
const shownAtom = Atom.make(AsyncResult.success(ready)).pipe(Atom.keepAlive);

/** The machine and its host: `now` is true, `held` is what the machine answers from memory. */
const machine = {
  now: ready,
  held: ready,
  online: true,
  sent: [] as Array<{ readonly sha?: string; readonly base: string; readonly method: string }>,
  /** What the host does with a merge, and what the phone hears of it. */
  takes: (): "says so" | "says nothing" | Error => "says so",
  /** What happens between the last two looks at it. */
  meanwhile: () => {},
  /** The machine takes its time to say how it stands. */
  slow: null as Promise<void> | null,
};
const change = (next: Partial<PullRequestDetail>) => {
  machine.now = { ...machine.now, observedAt: (machine.now.observedAt ?? 0) + 1, ...next };
};
const LOST = AsyncResult.failure(Cause.interrupt());

mocks.run = async (command, given) => {
  const { input } = given as {
    readonly input: {
      readonly expectedHeadSha?: string;
      readonly mergeMethod?: string;
      readonly resolveMergeMethod?: (detail: PullRequestDetail) => string;
    };
  };
  if (!machine.online) return LOST;
  if (command === "readAnew") await machine.slow;
  if (command === "readAnew") return AsyncResult.success((machine.held = machine.now));
  if (command !== "runAction") return AsyncResult.success(undefined);
  machine.meanwhile();
  machine.held = machine.now;
  let method = input.mergeMethod ?? "";
  try {
    method = input.resolveMergeMethod?.(machine.held) ?? method;
  } catch (error) {
    return AsyncResult.failure(Cause.fail(error));
  }
  if (input.expectedHeadSha !== machine.now.headSha)
    return AsyncResult.failure(Cause.fail(new Error("The head is now another.")));
  machine.sent.push({ sha: input.expectedHeadSha, base: machine.now.baseBranch, method });
  const heard = machine.takes();
  if (heard instanceof Error) return AsyncResult.failure(Cause.fail(heard));
  return heard === "says so" ? AsyncResult.success(machine.now) : LOST;
};

const params = {
  environmentId: "mac",
  projectId: "shop",
  repository: "example/shop",
  number: 1,
};
const stack = { stack: null, supportsStackActions: false, isFresh: true, refresh: () => {} };

/** Everything a page says about the merge, in the order it says it. */
function Conversation(props: {
  readonly number: number;
  readonly pr: PullRequestDetail;
  /** The same one, known to another machine under an earlier name of its repository. */
  readonly elsewhere?: boolean;
}) {
  const from = props.elsewhere ? { environmentId: "mini", repository: "example/store" } : {};
  const merging = useMergeWithUndo(
    { ...params, ...from, number: props.number, host: "github.com" },
    props.pr,
    stack as never,
  );
  const said = merging as { readonly stage?: string | null; readonly phase?: string | null };
  return createElement(
    "div",
    null,
    createElement("button", {
      id: props.elsewhere ? "elsewhere" : "merge",
      onClick: merging.merge,
    }),
    createElement("button", { id: "undo", onClick: merging.undo }),
    createElement("output", null, said.stage ?? said.phase ?? merging.ended ?? "ready"),
  );
}

let number = 0;
let root: ReturnType<typeof createRoot>;
let page: HTMLElement;
const draw = (given: PullRequestDetail = ready) => {
  const pr = { ...given, number, url: `https://github.com/example/shop/pull/${number}` };
  return act(async () => {
    root.render(
      createElement(
        RegistryContext.Provider,
        { value: appAtomRegistry },
        createElement(Conversation, { number, pr }),
        createElement(Conversation, { number, pr, elsewhere: true }),
        createElement(PullRequestMergeControls, {
          pr,
          params: { ...params, number },
          stack: stack as never,
        }),
      ),
    );
  });
};
const press = (id: string) =>
  act(async () => page.querySelector<HTMLButtonElement>(`#${id}`)!.click());
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const says = () => page.querySelector("output")!.textContent;
const pageSays = () => page.querySelector("#page")!.textContent;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Merges outlive their page, so every test has a pull request of its own.
  number += 1;
  Object.assign(machine, { now: ready, held: ready, online: true, sent: [], slow: null });
  machine.meanwhile = () => {};
  machine.takes = () => (change({ state: "merged" }), "says so");
  appAtomRegistry.set(shownAtom, AsyncResult.success(ready));
  page = document.createElement("div");
  root = createRoot(page);
  await draw();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("merges once what was shown, however often it is pressed", async () => {
  await press("merge");
  await press("merge");
  await wait(UNDO_MS - 1);
  await press("merge");
  expect(machine.sent).toEqual([]);
  await wait(1);
  await press("merge");
  await wait(UNDO_MS * 3);
  expect(machine.sent).toEqual([{ sha: "a", base: "main", method: "squash" }]);
  expect(says()).toBe("merged");
});

it("sends nothing after it was taken back, and can be pressed again", async () => {
  await press("merge");
  await press("undo");
  await wait(UNDO_MS * 2);
  expect(machine.sent).toEqual([]);
  expect(says()).toBe("ready");
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(machine.sent).toHaveLength(1);
});

it("does not merge when the phone wakes up long after the press", async () => {
  await press("merge");
  vi.setSystemTime(Date.now() + 60 * 60_000);
  await wait(UNDO_MS * 2);
  expect(machine.sent).toEqual([]);
  expect(says()).toContain("you left the app");
});

it("does not merge when the phone was put away while it still read how it stands", async () => {
  let answer = () => {};
  machine.slow = new Promise<void>((resolve) => (answer = resolve));
  await press("merge");
  await wait(UNDO_MS);
  vi.setSystemTime(Date.now() + 20_000);
  await act(async () => answer());
  await wait(UNDO_MS);
  expect(machine.sent).toEqual([]);
  expect(says()).toContain("you left the app");
});

it("still merges when the machine is slow and the phone is not put away", async () => {
  let answer = () => {};
  machine.slow = new Promise<void>((resolve) => (answer = resolve));
  await press("merge");
  await wait(UNDO_MS + 15_000);
  await act(async () => answer());
  await wait(UNDO_MS);
  expect(machine.sent).toHaveLength(1);
});

// The phone and the machine's memory still say what they said when it was pressed.
const CHANGES = [
  ["a check failed", { checks: [{ name: "test", status: "failure" }] }, "1 check failing"],
  ["it goes into another branch", { baseBranch: "release" }, "another branch"],
  ["new commits came in", { headSha: "b" }, "new commits"],
  [
    "that way is gone",
    { mergeCapabilities: { merge: true, squash: false, rebase: false } },
    "no longer be merged that way",
  ],
] as const;
it.each(CHANGES)("merges nothing when %s right before it goes out", async (_name, next, words) => {
  machine.meanwhile = () => change(next as unknown as Partial<PullRequestDetail>);
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(machine.sent).toEqual([]);
  expect(says()).toContain(words);
});

it("merges what is not ready once that was confirmed, but not with a further problem", async () => {
  const failing = { checks: [{ name: "test", status: "failure" }] } as never;
  change(failing);
  await draw(machine.now);
  machine.meanwhile = () => change({ reviewDecision: "changes-requested" });
  await press("page");
  await wait(UNDO_MS);
  expect(machine.sent).toEqual([]);
  expect(says()).toContain("Changes requested");
  change({ reviewDecision: undefined });
  machine.meanwhile = () => {};
  await press("page");
  await wait(UNDO_MS);
  expect(machine.sent).toHaveLength(1);
});

it.each(CHANGES)("merges nothing when %s after it was shown", async (_name, next, words) => {
  await press("merge");
  change(next as unknown as Partial<PullRequestDetail>);
  await wait(UNDO_MS * 2);
  expect(machine.sent).toEqual([]);
  expect(says()).toContain(words);
});

it("merges nothing when its current state cannot be read", async () => {
  await press("merge");
  machine.online = false;
  await wait(UNDO_MS * 2);
  expect(machine.sent).toEqual([]);
  expect(says()).toContain("could not be read");
});

it.each([
  ["merge", "page"],
  ["page", "merge"],
  ["merge", "elsewhere"],
  ["elsewhere", "page"],
])("merges once when it is pressed in two places, %s first", async (first, second) => {
  machine.takes = () => (change({ state: "merged" }), "says nothing");
  let answer = () => {};
  machine.slow = new Promise<void>((resolve) => (answer = resolve));
  await press(first);
  await press(second);
  await wait(UNDO_MS);
  await act(async () => answer());
  await press(second);
  await wait(UNDO_MS * 3);
  expect(machine.sent).toHaveLength(1);
  expect([says(), pageSays()]).toEqual(["merged", "Merged"]);
});

it("says it waits in the queue, until a later reading says otherwise", async () => {
  machine.takes = () => (change({ mergeQueue: { position: 2 } as never }), "says so");
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(says()).toBe("queued");
  change({ mergeQueue: undefined });
  await draw(machine.now);
  expect(says()).toBe("ready");
  await draw({ ...machine.now, state: "merged" });
  expect(says()).toBe("merged");
});

it("is not sure after the line broke, and finds out that it did merge", async () => {
  machine.takes = () => {
    change({ state: "merged" });
    machine.online = false;
    return "says nothing";
  };
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(says()).toBe("checking");
  await press("merge");
  await wait(10 * 60_000);
  expect(says()).toBe("checking");
  machine.online = true;
  await wait(60_000);
  expect(says()).toBe("merged");
  expect(machine.sent).toHaveLength(1);
});

it("gives the button back once a merge the machine never got stays open", async () => {
  machine.takes = () => "says nothing";
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(says()).toBe("checking");
  await wait(2 * 60_000);
  expect(says()).toContain("never confirmed it");
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(machine.sent).toHaveLength(2);
});

it("says why the host refused, unless it merged all the same", async () => {
  machine.takes = () => new Error("The branch is protected.");
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(says()).toContain("The branch is protected.");
  machine.takes = () => (change({ state: "merged" }), new Error("The host timed out."));
  await press("merge");
  await wait(UNDO_MS * 2);
  expect(says()).toBe("merged");
});
