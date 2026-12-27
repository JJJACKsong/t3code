import {
  homeEnvironmentLink,
  projectHomeOverview,
  threadNeedsUser,
  type HomeEnvironment,
} from "@t3tools/client-runtime/home-overview";
import { archivedRoomThreadKeys, projectRoomCards } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { openableRoomsAtom } from "../../../state/rooms";
import { environmentShell } from "../../../state/shell";
import { searchThreadShellsAtom, unconfirmedEnvironmentAtom } from "../../../state/threads";
import { useLaunchingThreads } from "../../../state/use-pending-new-tasks";
import { workspaceConnections } from "../../../state/workspace";
import { useThreadListNow } from "../../threads/use-thread-list-now";
import { useAtomValueWhileVisible } from "../home-route-visibility";

const homeEnvironmentsAtom = Atom.make((get): ReadonlyArray<HomeEnvironment> =>
  get(workspaceConnections.environmentsAtom)
    .filter((environment) => environment.isEnabled)
    .map(({ environmentId, connectionState, connectionError }) => ({
      environmentId,
      link: homeEnvironmentLink({
        connected: connectionState === "connected",
        connecting: connectionState === "connecting" || connectionState === "reconnecting",
        failed: connectionError !== null,
        current:
          get(environmentShell.statusAtom(environmentId)) === "live" &&
          !get(unconfirmedEnvironmentAtom(environmentId)),
      }),
    })),
).pipe(Atom.withLabel("mobile:home-environments"));

/** The machines that cannot be reached, a new set only when it is other machines. */
export const awayEnvironmentIdsAtom = Atom.make(
  (get): ReadonlySet<EnvironmentId> =>
    new Set(
      get(homeEnvironmentsAtom).flatMap(({ environmentId, link }) =>
        link === "offline" ? [environmentId] : [],
      ),
    ),
).pipe(
  Atom.withEquality<ReadonlySet<EnvironmentId>>(
    (a, b) => a.size === b.size && [...a].every((environmentId) => b.has(environmentId)),
  ),
  Atom.withLabel("mobile:away-environments"),
);

const NO_PROJECT_TITLES: ReadonlyMap<string, string> = new Map();

/** What waits, runs and finished, from the live rows of every machine. */
export function useHomeOverview(visible: boolean, environmentId: EnvironmentId | null) {
  const allThreads = useLaunchingThreads(useAtomValueWhileVisible(searchThreadShellsAtom, visible));
  const roomsByEnvironment = useAtomValueWhileVisible(openableRoomsAtom, visible);
  const environments = useAtomValueWhileVisible(homeEnvironmentsAtom, visible);
  const now = useThreadListNow(allThreads);
  // An archived room is out of sight with its members, except for one that needs an answer.
  const threads = useMemo(() => {
    const archived = archivedRoomThreadKeys(roomsByEnvironment);
    return archived.size === 0
      ? allThreads
      : allThreads.filter(
          (thread) =>
            !archived.has(scopedThreadKey(thread.environmentId, thread.id)) ||
            threadNeedsUser(thread, now),
        );
  }, [allThreads, now, roomsByEnvironment]);
  const rooms = useMemo(
    () => projectRoomCards({ roomsByEnvironment, threads, projectTitleByKey: NO_PROJECT_TITLES }),
    [roomsByEnvironment, threads],
  );
  const overview = useMemo(
    () => projectHomeOverview({ threads, rooms, environments, environmentId, now }),
    [threads, rooms, environments, environmentId, now],
  );
  return { overview, rooms, environments, nowMs: Date.parse(now) };
}
