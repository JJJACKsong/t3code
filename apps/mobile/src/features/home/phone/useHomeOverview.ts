import {
  homeEnvironmentLink,
  projectHomeOverview,
  type HomeEnvironment,
} from "@t3tools/client-runtime/home-overview";
import { projectRoomCards } from "@t3tools/client-runtime/room-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { roomSummariesByEnvironmentAtom } from "../../../state/rooms";
import { environmentShell } from "../../../state/shell";
import { searchThreadShellsAtom, unconfirmedEnvironmentAtom } from "../../../state/threads";
import { useLaunchingThreads } from "../../../state/use-pending-new-tasks";
import { workspaceConnections } from "../../../state/workspace";
import { useThreadListNow } from "../../threads/use-thread-list-now";
import { useAtomValueWhileVisible } from "../home-route-visibility";
import { homeUnfinishedApprovalsAtom, withUnfinishedApprovals } from "./homeReplies";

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

const NO_PROJECT_TITLES: ReadonlyMap<string, string> = new Map();

/** What waits, runs and finished, from the live rows of every machine. */
export function useHomeOverview(visible: boolean, environmentId: EnvironmentId | null) {
  const listed = useLaunchingThreads(useAtomValueWhileVisible(searchThreadShellsAtom, visible));
  const approving = useAtomValueWhileVisible(homeUnfinishedApprovalsAtom, visible);
  const threads = useMemo(() => withUnfinishedApprovals(listed, approving), [approving, listed]);
  const roomsByEnvironment = useAtomValueWhileVisible(roomSummariesByEnvironmentAtom, visible);
  const environments = useAtomValueWhileVisible(homeEnvironmentsAtom, visible);
  const now = useThreadListNow(threads);
  const rooms = useMemo(
    () => projectRoomCards({ roomsByEnvironment, threads, projectTitleByKey: NO_PROJECT_TITLES }),
    [roomsByEnvironment, threads],
  );
  const overview = useMemo(
    () => projectHomeOverview({ threads, rooms, environments, environmentId, now }),
    [threads, rooms, environments, environmentId, now],
  );
  return { overview, environments, nowMs: Date.parse(now) };
}
