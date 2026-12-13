import { useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { createTaskboardEnvironmentAtoms } from "@t3tools/client-runtime/taskboard";
import {
  AuthAccessReadScope,
  EnvironmentId,
  type PeerLinkSummary,
  type TaskboardSnapshot,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironments } from "./environments";
import { peerLinkEnvironment } from "./peerLinks";
import { useEnvironmentsWithScope } from "./session";

export const taskboardEnvironment = createTaskboardEnvironmentAtoms(connectionAtomRuntime);

const EMPTY_TASKBOARD_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<TaskboardSnapshot>()).pipe(
  Atom.withLabel("mobile-taskboard:empty-snapshot"),
);

type PeerLinkListAtomResult = AsyncResult.AsyncResult<
  { readonly links: ReadonlyArray<PeerLinkSummary> },
  unknown
>;

const peerLinkListsByKeyAtom = Atom.family((idsKey: string) => {
  const ids = idsKey ? idsKey.split("\0").map((id) => EnvironmentId.make(id)) : [];
  return Atom.make((get): ReadonlyMap<EnvironmentId, PeerLinkListAtomResult> => {
    const results = new Map<EnvironmentId, PeerLinkListAtomResult>();
    for (const environmentId of ids) {
      results.set(environmentId, get(peerLinkEnvironment.list({ environmentId, input: {} })));
    }
    return results;
  }).pipe(Atom.withLabel("mobile-taskboard:peer-link-lists"));
});

function isTransientlyConnectingPhase(phase: string): boolean {
  return phase === "connecting" || phase === "reconnecting";
}

export function useDefaultTaskboardEnvironmentId(
  preferredEnvironmentId?: EnvironmentId | null,
): EnvironmentId | null {
  const { environments } = useEnvironments();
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

export function useActiveTaskboardCount(environmentId: EnvironmentId | null): number {
  const result = useAtomValue(
    environmentId === null
      ? EMPTY_TASKBOARD_SNAPSHOT_ATOM
      : taskboardEnvironment.snapshot(environmentId),
  );
  return AsyncResult.getOrElse(result, () => null)?.counts.active ?? 0;
}

export interface TaskboardPeerHostSnapshot {
  readonly hostEnvironmentId: EnvironmentId;
  readonly hostLabel: string;
  readonly links: ReadonlyArray<
    Pick<PeerLinkSummary, "environmentId" | "label" | "access" | "status">
  >;
}

export function useTaskboardPeerHosts(): {
  readonly directEnvironments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly reconnectingDirectEnvironments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly peerHosts: ReadonlyArray<TaskboardPeerHostSnapshot>;
  readonly peerListsLoading: boolean;
} {
  const { environments } = useEnvironments();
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
  const activeEnvironments = [...connected, ...reconnecting];
  const connectedIds = new Set(connected.map((environment) => environment.environmentId));
  const linkCapableHosts = activeEnvironments.filter((environment) =>
    offersLinkedEnvironments(environment.serverConfig),
  );
  const readableHosts = useEnvironmentsWithScope(linkCapableHosts, AuthAccessReadScope);
  const peerHostEnvs = linkCapableHosts.filter((environment) =>
    readableHosts.has(environment.environmentId),
  );
  const hostIdsKey = [...new Set(peerHostEnvs.map((environment) => environment.environmentId))]
    .sort()
    .join("\0");
  const peerLinkLists = useAtomValue(peerLinkListsByKeyAtom(hostIdsKey));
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
