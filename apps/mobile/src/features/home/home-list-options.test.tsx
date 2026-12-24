// oxlint-disable t3code/no-mock-soup-in-tests -- React Native and atom command modules require doubles in jsdom tests.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
  saved: [] as unknown[],
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.os;
    },
  },
}));
vi.mock("../../state/preferences", () => ({ saveMobilePreferences: {} }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    harness.saved.push(value);
    return { _tag: "Success", value: undefined };
  },
}));

import { makeThreadShellFixture } from "../../test-fixtures";
import {
  filterThreadOrigin,
  HomeListOptionsProvider,
  useHomeListOptions,
} from "./home-list-options";

const ENVIRONMENT = "env-1" as EnvironmentId;
const android = process.env.T3_MOBILE_TEST_PLATFORM === "android";
const AVAILABLE = new Set([ENVIRONMENT]);

beforeEach(() => {
  harness.os = android ? "android" : "ios";
  harness.saved = [];
});

it("defaults origin by platform, persists changes, and saves scope updates together", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  let controls: ReturnType<typeof useHomeListOptions> | undefined;
  function Probe() {
    const result = useHomeListOptions(AVAILABLE);
    useLayoutEffect(() => {
      controls = result;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HomeListOptionsProvider projectGroupingMode="repository">
        <Probe />
      </HomeListOptionsProvider>,
    ),
  );
  expect(controls!.options.origin).toBe(android ? "user" : "all");
  act(() => {
    controls!.setSelectedEnvironmentId(ENVIRONMENT);
    controls!.setSelectedProjectKey("env-1:project-1");
  });

  expect(harness.saved.at(-1)).toEqual({
    threadListFilters: {
      ...(android ? { origin: "user" } : {}),
      environmentId: ENVIRONMENT,
      projectKey: "env-1:project-1",
    },
  });
  expect(controls!.options.selectedEnvironmentId).toBe(ENVIRONMENT);
  expect(controls!.options.selectedProjectKey).toBe("env-1:project-1");
  act(() => controls!.setOrigin("agent"));
  expect(controls!.options.origin).toBe("agent");
  if (android) {
    expect(harness.saved.at(-1)).toMatchObject({ threadListFilters: { origin: "agent" } });
  }
  act(() => root.unmount());
});

it("respects persisted origin on Android and ignores it on iOS", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  let controls: ReturnType<typeof useHomeListOptions> | undefined;
  function Probe() {
    const result = useHomeListOptions(AVAILABLE);
    useLayoutEffect(() => {
      controls = result;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HomeListOptionsProvider
        projectGroupingMode="repository"
        savedFilters={{
          origin: android ? "all" : "agent",
          environmentId: null,
          projectKey: null,
        }}
      >
        <Probe />
      </HomeListOptionsProvider>,
    ),
  );
  expect(controls!.options.origin).toBe("all");
  act(() => root.unmount());
});

it("defers persistence until after animation frame when deferPersist is true", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.useFakeTimers();
  const ENV_TWO = "env-2" as EnvironmentId;
  let controls: ReturnType<typeof useHomeListOptions> | undefined;
  function Probe() {
    const result = useHomeListOptions(new Set([ENVIRONMENT, ENV_TWO]));
    useLayoutEffect(() => {
      controls = result;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HomeListOptionsProvider projectGroupingMode="repository">
        <Probe />
      </HomeListOptionsProvider>,
    ),
  );

  act(() => {
    controls!.setSelectedEnvironmentId(ENVIRONMENT, { deferPersist: true });
    controls!.setSelectedEnvironmentId(ENV_TWO, { deferPersist: true });
  });

  expect(controls!.options.selectedEnvironmentId).toBe(ENV_TWO);
  expect(harness.saved).toEqual([]);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(harness.saved).toHaveLength(1);
  expect(harness.saved[0]).toMatchObject({
    threadListFilters: { environmentId: ENV_TWO },
  });
  act(() => root.unmount());
});

it("uses the thread creator even after subsequent activity and includes delegated tasks", () => {
  const mine = makeThreadShellFixture({ latestUserAuthoredMessageAt: null });
  const agent = { ...mine, source: { ...mine.source, createdBy: "agent" as const } };
  const child = {
    ...mine,
    delegatedFrom: { environmentId: mine.environmentId, threadId: mine.id, title: mine.title },
  };
  const system = { ...mine, source: { ...mine.source, createdBy: "system" as const } };
  const rows = [mine, agent, child, system];
  expect(filterThreadOrigin(rows, "user")).toEqual([mine]);
  expect(filterThreadOrigin(rows, "agent")).toEqual([agent, child]);
  expect(filterThreadOrigin(rows, "all")).toBe(rows);
});
