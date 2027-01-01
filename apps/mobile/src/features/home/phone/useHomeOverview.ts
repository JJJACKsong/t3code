import {
  homeEnvironmentLink,
  homeAttentionEnvironmentIds,
  homeStanding,
  type HomeOverview,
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
import { deadlineStore } from "@t3tools/client-runtime/clock";
import { nextSnoozeWakeAfter } from "@t3tools/client-runtime/state/thread-list";
import { environmentThreadShells, unconfirmedEnvironmentAtom } from "../../../state/threads";
import { useLaunchingThreads } from "../../../state/use-pending-new-tasks";
import { workspaceConnections } from "../../../state/workspace";
import { useThreadListNow } from "../../threads/use-thread-list-now";
import { useAtomValueWhileVisible } from "../home-route-visibility";

const sameIds = (a: ReadonlySet<EnvironmentId>, b: ReadonlySet<EnvironmentId>) =>
  a.size === b.size && [...a].every((id) => b.has(id));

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
).pipe(Atom.withEquality(sameIds), Atom.withLabel("mobile:away-environments"));

const NO_PROJECT_TITLES: ReadonlyMap<string, string> = new Map();

const attentionAtom = Atom.make((get) => {
  const threads = get(environmentThreadShells.navigationThreadShellsAtom);
  const now = Date.now();
  const wake = nextSnoozeWakeAfter(threads, now);
  if (wake !== null) get.addFinalizer(deadlineStore(wake).subscribe(() => get.refreshSelf()));
  const rooms = projectRoomCards({
    roomsByEnvironment: get(openableRoomsAtom),
    threads,
    projectTitleByKey: NO_PROJECT_TITLES,
  });
  return homeAttentionEnvironmentIds({
    threads,
    rooms,
    environments: get(homeEnvironmentsAtom),
    now: new Date(now).toISOString(),
  });
}).pipe(Atom.withEquality(sameIds));

const noAttention = Atom.make(new Set<EnvironmentId>());
const noThreads = Atom.make<readonly never[]>([]);
const noRooms = Atom.make<Atom.Type<typeof openableRoomsAtom>>(new Map());

export function useHomeOverview(
  visible: boolean,
  environmentId: EnvironmentId | null,
  shown: boolean,
) {
  const attentionEnvironmentIds = useAtomValueWhileVisible(
    shown ? noAttention : attentionAtom,
    visible,
  );
  const allThreads = useLaunchingThreads(
    useAtomValueWhileVisible(
      shown ? environmentThreadShells.navigationThreadShellsAtom : noThreads,
      visible,
    ),
  );
  const roomsByEnvironment = useAtomValueWhileVisible(shown ? openableRoomsAtom : noRooms, visible);
  const environments = useAtomValueWhileVisible(homeEnvironmentsAtom, visible);
  const now = useThreadListNow(allThreads, visible && shown);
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
    (): HomeOverview =>
      shown
        ? projectHomeOverview({ threads, rooms, environments, environmentId, now })
        : {
            ...homeStanding(environments, environmentId, attentionEnvironmentIds),
            attentionEnvironmentIds,
            waiting: [],
            running: [],
            finished: [],
          },
    [shown, threads, rooms, environments, environmentId, now, attentionEnvironmentIds],
  );
  return { overview, rooms, environments, nowMs: Date.parse(now) };
}
