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
  return Atom.make((get): ReadonlyArray<PeerLinkListAtomResult> =>
    ids.map((environmentId) => get(peerLinkEnvironment.list({ environmentId, input: {} }))),
  ).pipe(Atom.withLabel("mobile-taskboard:peer-link-lists"));
});

export function useDefaultTaskboardEnvironmentId(
  preferredEnvironmentId?: EnvironmentId | null,
): EnvironmentId | null {
  const { environments } = useEnvironments();
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  if (
    preferredEnvironmentId !== undefined &&
    preferredEnvironmentId !== null &&
    connected.some((environment) => environment.environmentId === preferredEnvironmentId)
  ) {
    return preferredEnvironmentId;
  }
  return connected[0]?.environmentId ?? null;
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
  readonly peerHosts: ReadonlyArray<TaskboardPeerHostSnapshot>;
  readonly peerListsLoading: boolean;
} {
  const { environments } = useEnvironments();
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const directEnvironments = connected.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label || String(environment.environmentId),
  }));
  const linkCapableHosts = connected.filter((environment) =>
    offersLinkedEnvironments(environment.serverConfig),
  );
  const readableHosts = useEnvironmentsWithScope(linkCapableHosts, AuthAccessReadScope);
  const peerHostEnvs = linkCapableHosts.filter((environment) =>
    readableHosts.has(environment.environmentId),
  );
  const hostIdsKey = peerHostEnvs.map((environment) => environment.environmentId).join("\0");
  const peerLinkLists = useAtomValue(peerLinkListsByKeyAtom(hostIdsKey));
  const peerListsLoading =
    peerHostEnvs.length > 0 && peerLinkLists.some((result) => AsyncResult.isInitial(result));

  const peerHosts: TaskboardPeerHostSnapshot[] = peerHostEnvs.map((host, index) => {
    const listResult = peerLinkLists[index];
    return {
      hostEnvironmentId: host.environmentId,
      hostLabel: host.label || String(host.environmentId),
      links: listResult?._tag === "Success" ? listResult.value.links : [],
    };
  });

  return {
    directEnvironments,
    peerHosts,
    peerListsLoading,
  };
}
