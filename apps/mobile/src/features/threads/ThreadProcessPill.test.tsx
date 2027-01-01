// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import {
  createThreadListEnvironmentsAtom,
  indexThreadListProviders,
} from "@t3tools/client-runtime/state/thread-list-environments";
import { resolveKnownProviderDriver } from "@t3tools/client-runtime/provider-clients";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { ServerConfig } from "@t3tools/contracts/server";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  index: new Map() as ReturnType<typeof indexThreadListProviders>,
  openedAgents: 0,
}));

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: (props: { readonly provider: string; readonly iconUrl?: string | null }) => (
    <i data-provider={props.provider} data-icon-url={props.iconUrl ?? ""} />
  ),
}));
vi.mock("../../components/phone/PhonePill", () => ({
  pillTouchReach: (height: number) => (48 - height) / 2,
  PhonePill: (props: {
    readonly accessibilityLabel?: string;
    readonly onPress: () => void;
    readonly children?: ReactNode;
  }) => (
    <button type="button" aria-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
  PillWords: (props: { readonly children: string }) => <span>{props.children}</span>,
}));
vi.mock("../../components/phone/PhoneText", () => ({
  PhoneText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/phone/phoneTheme", () => ({
  usePhoneColors: () => ({ textMuted: "#888", primaryText: "#000", card: "#fff" }),
}));
vi.mock("../../components/phone/PressMorph", () => ({
  PressMorph: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../state/presentation", () => ({ threadProviderIndexAtom: {} }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => mocks.index }));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <i data-symbol={name} />,
}));
vi.mock("./thread-work-log", () => ({
  ThreadDisclosureChevron: () => null,
}));
vi.mock("./useRunFoldToggle", () => ({
  useRunFoldToggle: () => ({ loadFailed: false, loading: false, toggle: () => {} }),
}));
vi.mock("./use-visible-second-clock", () => ({
  useVisibleSecondClock: () => 0,
}));

import {
  groupAgentProviderPills,
  MAX_VISIBLE_AGENT_PROVIDER_ICONS,
  ThreadProcessPill,
} from "./ThreadProcessPill";

type RunFold = Extract<ThreadFeedEntry, { type: "run-fold" }>;

const baseEntry = (agents: RunFold["agents"]): RunFold => ({
  type: "run-fold",
  id: "run-fold:1",
  createdAt: "2026-06-20T00:00:00.000Z",
  runId: "run-1" as RunId,
  label: "Worked",
  expanded: false,
  agents,
});

const here = "env-1" as EnvironmentId;
const there = "remote" as EnvironmentId;
const serverConfig = {
  environment: { capabilities: {}, platform: { machine: "laptop" } },
  providers: [
    { instanceId: "shared", driver: "codex" },
    {
      instanceId: "acpRegistry_antigravity_cli",
      driver: "acpRegistry",
      iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/antigravity-acp.svg",
    },
    {
      instanceId: "acpRegistry_custom_a",
      driver: "acpRegistry",
      iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/custom-a.svg",
    },
    {
      instanceId: "acpRegistry_codex_local",
      driver: "acpRegistry",
    },
    {
      instanceId: "acpRegistry_local_b",
      driver: "acpRegistry",
    },
  ],
  settings: {
    providerInstances: {
      acpRegistry_antigravity_cli: {
        driver: "acpRegistry",
        config: { agentId: "antigravity-acp" },
      },
      acpRegistry_custom_a: {
        driver: "acpRegistry",
        config: { agentId: "custom-a" },
      },
      acpRegistry_codex_local: {
        driver: "acpRegistry",
        config: { source: "local" },
      },
      acpRegistry_local_b: {
        driver: "acpRegistry",
        config: { source: "local" },
      },
    },
  },
} as unknown as ServerConfig;

let host: HTMLElement;
let unmount = () => {};

const renderPill = (entry: RunFold, agentsLabel: string | null = "2 active agents") => {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() =>
    root.render(
      <ThreadProcessPill
        entry={entry}
        work={undefined}
        environmentId={"env-1" as EnvironmentId}
        threadId={"thread-1" as ThreadId}
        onToggle={() => {}}
        onOpenAgents={() => {
          mocks.openedAgents += 1;
        }}
        agentsLabel={agentsLabel}
        wraps={false}
      />,
    ),
  );
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const configs = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
    new Map([
      [here, serverConfig],
      [
        there,
        {
          ...serverConfig,
          providers: [{ instanceId: "shared", driver: "claudeAgent" }],
        } as unknown as ServerConfig,
      ],
    ]),
  );
  const registry = AtomRegistry.make();
  const environments = createThreadListEnvironmentsAtom(
    configs,
    Atom.make<ReadonlyArray<EnvironmentId>>([here, there]),
  );
  mocks.index = indexThreadListProviders(registry.get(environments).providersByEnvironmentId);
  registry.dispose();
  mocks.openedAgents = 0;
  host = document.createElement("div");
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

it("groups visual providers in first-appearance order without merging distinct ACP agents", () => {
  const groups = groupAgentProviderPills(
    [
      { driver: "codex", providerInstanceId: "codex", active: 1, total: 2 },
      {
        driver: "acpRegistry",
        providerInstanceId: "acpRegistry_antigravity_cli",
        active: 1,
        total: 1,
      },
      { driver: "antigravity", providerInstanceId: "antigravity", active: 1, total: 1 },
      { driver: "acpRegistry", providerInstanceId: "acpRegistry_custom_a", active: 1, total: 1 },
      { driver: "acpRegistry", providerInstanceId: "acpRegistry_codex_local", active: 1, total: 1 },
      { driver: "acpRegistry", providerInstanceId: "acpRegistry_local_b", active: 1, total: 1 },
    ],
    mocks.index,
    here,
    true,
  );
  expect(groups.map(({ provider, count }) => [provider, count])).toEqual([
    ["codex", 1],
    ["antigravity", 2],
    ["acpRegistry", 1],
    ["acpRegistry", 1],
    ["acpRegistry", 1],
  ]);
  expect(groups[2]?.iconUrl).toContain("custom-a.svg");
});

it("uses the executing host for collisions and a robot for unavailable linked hosts", () => {
  const item = { driver: "remote", providerInstanceId: "shared", active: 1, total: 1 };
  renderPill(
    baseEntry({
      active: 3,
      total: 3,
      providers: [
        item,
        { ...item, environmentId: there },
        { ...item, environmentId: "unknown" as EnvironmentId },
      ],
    }),
  );
  expect(
    [...host.querySelectorAll("i")].map((icon) => icon.dataset.provider ?? icon.dataset.symbol),
  ).toEqual(["codex", "claudeAgent", "robot"]);
  expect(host.querySelectorAll("button")[1]?.getAttribute("aria-label")).toBe(
    "Open agents, Claude · 1 active agent",
  );
});

it("only resolves known registry brands and leaves custom commands alone", () => {
  const input = {
    driver: "acpRegistry",
    acpRegistryAgentId: "constructor",
    providerInstanceId: "constructor",
  };
  expect(resolveKnownProviderDriver(input)).toBe("acpRegistry");
  expect(resolveKnownProviderDriver({ ...input, acpRegistryAgentId: "grok-build" })).toBe("cursor");
  expect(
    resolveKnownProviderDriver({
      ...input,
      source: "local",
      providerInstanceId: "custom-codex",
      acpRegistryAgentId: "codex-acp",
    }),
  ).toBe("acpRegistry");
});

it("renders separate provider pills, caps icons at 6 with trailing total, and opens agents on press", () => {
  renderPill(
    baseEntry({
      active: 10,
      total: 12,
      providers: [
        { driver: "codex", providerInstanceId: "codex", active: 8, total: 9 },
        { driver: "claudeAgent", providerInstanceId: "claudeAgent", active: 2, total: 3 },
      ],
    }),
    "10 active agents",
  );
  const pills = [...host.querySelectorAll("button")];
  expect(pills).toHaveLength(2);
  expect(pills[0]!.getAttribute("aria-label")).toBe("Open agents, Codex · 8 active agents");
  expect(pills[0]!.querySelectorAll("i[data-provider='codex']")).toHaveLength(
    MAX_VISIBLE_AGENT_PROVIDER_ICONS,
  );
  expect(pills[0]!.querySelector("span")?.textContent).toBe("8");
  expect(pills[1]!.querySelectorAll("i[data-provider='claudeAgent']")).toHaveLength(2);
  expect(pills[1]!.querySelector("span")).toBeNull();

  act(() => pills[1]!.click());
  expect(mocks.openedAgents).toBe(1);
});

it("uses total counts when no agents are active and falls back to text when providers are absent", () => {
  renderPill(
    baseEntry({
      active: 0,
      total: 3,
      providers: [
        {
          driver: "acpRegistry",
          providerInstanceId: "acpRegistry_antigravity_cli",
          active: 0,
          total: 2,
        },
        { driver: "codex", providerInstanceId: "codex", active: 0, total: 1 },
      ],
    }),
    "3 agents",
  );
  expect(host.querySelectorAll("button")).toHaveLength(2);
  expect(host.querySelectorAll("i[data-provider='antigravity']")).toHaveLength(2);
  expect(host.querySelectorAll("i[data-provider='codex']")).toHaveLength(1);
  unmount();

  renderPill(baseEntry({ active: 2, total: 2 }), "2 active agents");
  const fallback = host.querySelectorAll("button");
  expect(fallback).toHaveLength(1);
  expect(fallback[0]!.textContent).toBe("2 active agents");
});
