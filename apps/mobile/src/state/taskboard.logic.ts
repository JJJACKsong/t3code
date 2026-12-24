import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import * as AsyncResult from "effect/reactivity/AsyncResult";

type Host = {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: { readonly phase: string };
};

export type PeerLinkListAtomResult = AsyncResult.AsyncResult<
  { readonly links: ReadonlyArray<PeerLinkSummary> },
  unknown
>;

function isTransientlyConnectingPhase(phase: string): boolean {
  return phase === "connecting" || phase === "reconnecting";
}

// Equal-ranked links keep the first host, so a cached link must not outrank a live one.
export function activeTaskboardHosts<T extends Host>(environments: ReadonlyArray<T>) {
  const connected = environments.filter((host) => host.connection.phase === "connected");
  const reconnecting = environments.filter((host) =>
    isTransientlyConnectingPhase(host.connection.phase),
  );
  return [...connected, ...reconnecting];
}

export function defaultTaskboardEnvironmentId(
  environments: ReadonlyArray<Host>,
  preferredEnvironmentId?: EnvironmentId | null,
): EnvironmentId | null {
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const reconnecting = environments.filter((environment) =>
    isTransientlyConnectingPhase(environment.connection.phase),
  );
  if (preferredEnvironmentId !== undefined && preferredEnvironmentId !== null) {
    if (
      connected.some((environment) => environment.environmentId === preferredEnvironmentId) ||
      reconnecting.some((environment) => environment.environmentId === preferredEnvironmentId)
    ) {
      return preferredEnvironmentId;
    }
  }
  return connected[0]?.environmentId ?? reconnecting[0]?.environmentId ?? null;
}

export interface TaskboardPeerHostSnapshot {
  readonly hostEnvironmentId: EnvironmentId;
  readonly hostLabel: string;
  readonly links: ReadonlyArray<
    Pick<PeerLinkSummary, "environmentId" | "label" | "access" | "status">
  >;
}

export function taskboardPeerHosts(
  environments: ReadonlyArray<Host>,
  peerHostEnvs: ReadonlyArray<Host>,
  peerLinkLists: ReadonlyMap<EnvironmentId, PeerLinkListAtomResult>,
) {
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const reconnecting = environments.filter((environment) =>
    isTransientlyConnectingPhase(environment.connection.phase),
  );
  const directEnvironments = connected.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label || String(environment.environmentId),
  }));
  const reconnectingDirectEnvironments = reconnecting.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label || String(environment.environmentId),
  }));
  const connectedIds = new Set(connected.map((environment) => environment.environmentId));
  // Only connected hosts count as actively loading peer lists; a reconnecting host must not stall resolution.
  const peerListsLoading = peerHostEnvs.some((host) => {
    if (!connectedIds.has(host.environmentId)) return false;
    const listResult = peerLinkLists.get(host.environmentId);
    return listResult !== undefined && AsyncResult.isInitial(listResult);
  });

  const peerHosts: TaskboardPeerHostSnapshot[] = peerHostEnvs.map((host) => {
    const listResult = peerLinkLists.get(host.environmentId);
    const links =
      listResult === undefined ? [] : (AsyncResult.getOrElse(listResult, () => null)?.links ?? []);
    return {
      hostEnvironmentId: host.environmentId,
      hostLabel: host.label || String(host.environmentId),
      links,
    };
  });

  return {
    directEnvironments,
    reconnectingDirectEnvironments,
    peerHosts,
    peerListsLoading,
  };
}
