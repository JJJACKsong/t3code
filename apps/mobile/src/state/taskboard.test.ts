import { EnvironmentId, type PeerLinkSummary } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  environments: [] as Array<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly connection: { readonly phase: string };
    readonly serverConfig: { readonly offersLinks?: boolean } | null;
  }>,
  readableHosts: new Set<EnvironmentId>(),
}));

vi.mock("@effect/atom-react", async () => {
  const { appAtomRegistry } = await import("./atom-registry");
  return {
    useAtomValue: <A, B>(atom: Atom.Atom<A>, select?: (value: A) => B) => {
      const value = appAtomRegistry.get(atom);
      return select === undefined ? value : select(value);
    },
  };
});

vi.mock("@t3tools/client-runtime/link-request", () => ({
  offersLinkedEnvironments: (config: { readonly offersLinks?: boolean } | null) =>
    Boolean(config?.offersLinks),
}));

vi.mock("@t3tools/client-runtime/taskboard", () => ({
  createTaskboardEnvironmentAtoms: () => ({
    snapshot: Atom.family((_id: EnvironmentId) =>
      Atom.make(AsyncResult.initial()).pipe(Atom.keepAlive),
    ),
  }),
}));

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));

vi.mock("./environments", () => ({
  useEnvironments: () => ({ environments: harness.environments }),
}));

vi.mock("./session", () => ({
  useEnvironmentsWithScope: () => harness.readableHosts,
}));

const peerListAtoms = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<{ readonly links: ReadonlyArray<PeerLinkSummary> }, Error>>(
    AsyncResult.initial(),
  ).pipe(Atom.keepAlive),
);

vi.mock("./peerLinks", () => ({
  peerLinkEnvironment: {
    list: ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
      peerListAtoms(environmentId),
  },
}));

import { appAtomRegistry } from "./atom-registry";
import { useDefaultTaskboardEnvironmentId, useTaskboardPeerHosts } from "./taskboard";

const hostA = EnvironmentId.make("host-a");
const hostB = EnvironmentId.make("host-b");
const peer1 = EnvironmentId.make("peer-1");

function sampleLink(environmentId: EnvironmentId, label: string): PeerLinkSummary {
  return {
    environmentId,
    label,
    access: "auto",
    status: "reachable",
    urls: [],
    expiresAt: "2027-01-01T00:00:00.000Z",
    lastError: null,
  } as unknown as PeerLinkSummary;
}

describe("mobile taskboard state hooks", () => {
  beforeEach(() => {
    harness.environments = [];
    harness.readableHosts = new Set([hostA, hostB]);
    appAtomRegistry.set(peerListAtoms(hostA), AsyncResult.initial());
    appAtomRegistry.set(peerListAtoms(hostB), AsyncResult.initial());
  });

  it("retains cached peer links on transient failure and ignores reconnecting hosts for peerListsLoading", () => {
    harness.environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "connected" },
        serverConfig: { offersLinks: true },
      },
      {
        environmentId: hostB,
        label: "MacBook Air",
        connection: { phase: "reconnecting" },
        serverConfig: { offersLinks: true },
      },
    ];

    const previousSuccess = AsyncResult.success({
      links: [sampleLink(peer1, "DESKTOP-M1U8AC")],
    });
    appAtomRegistry.set(
      peerListAtoms(hostA),
      AsyncResult.failureWithPrevious(Cause.fail(new Error("transient timeout")), {
        previous: Option.some(previousSuccess),
      }),
    );
    appAtomRegistry.set(peerListAtoms(hostB), AsyncResult.initial());

    const result = useTaskboardPeerHosts();
    expect(result.directEnvironments).toEqual([{ environmentId: hostA, label: "Studio" }]);
    expect(result.reconnectingDirectEnvironments).toEqual([
      { environmentId: hostB, label: "MacBook Air" },
    ]);
    expect(result.peerListsLoading).toBe(false);
    expect(result.peerHosts.find((host) => host.hostEnvironmentId === hostA)?.links).toEqual([
      sampleLink(peer1, "DESKTOP-M1U8AC"),
    ]);
  });

  it("prefers connected environments for default id and falls back to reconnecting before null", () => {
    harness.environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "reconnecting" },
        serverConfig: null,
      },
      {
        environmentId: hostB,
        label: "MacBook Air",
        connection: { phase: "connected" },
        serverConfig: null,
      },
    ];

    expect(useDefaultTaskboardEnvironmentId()).toBe(hostB);
    expect(useDefaultTaskboardEnvironmentId(hostA)).toBe(hostA);

    harness.environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "reconnecting" },
        serverConfig: null,
      },
    ];
    expect(useDefaultTaskboardEnvironmentId()).toBe(hostA);

    harness.environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "offline" },
        serverConfig: null,
      },
    ];
    expect(useDefaultTaskboardEnvironmentId()).toBeNull();
  });
});
