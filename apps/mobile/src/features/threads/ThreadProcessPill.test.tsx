// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import type { ServerConfig } from "@t3tools/contracts/server";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  serverConfig: null as ServerConfig | null,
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
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => mocks.serverConfig,
}));
vi.mock("./SubagentRow", () => ({
  buildSubagentProviderLookup: (config: ServerConfig | null | undefined) => {
    const byInstanceId = new Map<
      string,
      {
        readonly provider: {
          readonly driver: string;
          readonly iconUrl?: string;
          readonly acpRegistryAgentId?: string;
        };
        readonly showBadge: boolean;
      }
    >();
    for (const candidate of config?.providers ?? []) {
      const rawConfig = config?.settings.providerInstances[candidate.instanceId]?.config;
      const instanceConfig =
        rawConfig !== null && typeof rawConfig === "object"
          ? (rawConfig as Readonly<Record<string, unknown>>)
          : null;
      const agentId = instanceConfig?.source === "local" ? undefined : instanceConfig?.agentId;
      byInstanceId.set(candidate.instanceId, {
        provider: {
          ...candidate,
          acpRegistryAgentId: typeof agentId === "string" ? agentId.trim() || undefined : undefined,
        },
        showBadge: false,
      });
    }
    return { byInstanceId };
  },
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

const serverConfig = {
  providers: [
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
      instanceId: "acpRegistry_local_a",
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
      acpRegistry_local_a: {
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
  mocks.serverConfig = serverConfig;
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
      { driver: "acpRegistry", providerInstanceId: "acpRegistry_local_a", active: 1, total: 1 },
      { driver: "acpRegistry", providerInstanceId: "acpRegistry_local_b", active: 1, total: 1 },
    ],
    serverConfig,
    true,
  );
  expect(groups).toEqual([
    { key: "codex", provider: "codex", iconUrl: null, count: 1 },
    { key: "antigravity", provider: "antigravity", iconUrl: null, count: 2 },
    {
      key: "acpRegistry:https://cdn.agentclientprotocol.com/registry/v1/latest/custom-a.svg",
      provider: "acpRegistry",
      iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/custom-a.svg",
      count: 1,
    },
    { key: "acpRegistry:acpRegistry_local_a", provider: "acpRegistry", iconUrl: null, count: 1 },
    { key: "acpRegistry:acpRegistry_local_b", provider: "acpRegistry", iconUrl: null, count: 1 },
  ]);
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
  expect(pills[0]!.getAttribute("aria-label")).toBe("Open agents, 10 active agents");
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
