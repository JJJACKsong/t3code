import { useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { createTaskboardEnvironmentAtoms } from "@t3tools/client-runtime/taskboard";
import { AuthAccessReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardSnapshot } from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import {
  defaultTaskboardEnvironmentId,
  taskboardPeerHosts,
  activeTaskboardHosts,
  type PeerLinkListAtomResult,
} from "./taskboard.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironments } from "./environments";
import { peerLinkEnvironment } from "./peerLinks";
import { useEnvironmentsWithScope } from "./session";

export const taskboardEnvironment = createTaskboardEnvironmentAtoms(connectionAtomRuntime);

const EMPTY_TASKBOARD_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<TaskboardSnapshot>()).pipe(
  Atom.withLabel("mobile-taskboard:empty-snapshot"),
);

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

export function useDefaultTaskboardEnvironmentId(
  preferredEnvironmentId?: EnvironmentId | null,
): EnvironmentId | null {
  return defaultTaskboardEnvironmentId(useEnvironments().environments, preferredEnvironmentId);
}

export function useActiveTaskboardCount(environmentId: EnvironmentId | null): number {
  const result = useAtomValue(
    environmentId === null
      ? EMPTY_TASKBOARD_SNAPSHOT_ATOM
      : taskboardEnvironment.snapshot(environmentId),
  );
  return AsyncResult.getOrElse(result, () => null)?.counts.active ?? 0;
}

export type { TaskboardPeerHostSnapshot } from "./taskboard.logic";

export function useTaskboardPeerHosts() {
  const { environments } = useEnvironments();
  const activeEnvironments = activeTaskboardHosts(environments);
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
  return taskboardPeerHosts(environments, peerHostEnvs, peerLinkLists);
}
