import type {
  EnvironmentThreadShell,
  filterThreadOrigin,
} from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import { useState } from "react";

import { useHomeEnvironments } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { threadShellKey, type SidebarSection } from "../Sidebar.logic";
import {
  holdSidebarAttention,
  projectSidebarAttention,
  type SidebarAttentionRow,
} from "./sidebarAttention.logic";
import {
  holdSidebarRooms,
  projectSidebarRooms,
  type SidebarRoom,
  type SidebarRoomScope,
} from "./sidebarRooms.logic";

/** What waits on the user, runs or just finished, and the rooms, under the sidebar's filters. */
export function useSidebarAttention(input: {
  readonly allThreads: readonly EnvironmentThreadShell[];
  readonly launchingThreadKeys: readonly string[];
  readonly origin: Parameters<typeof filterThreadOrigin>[1];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly environmentId: EnvironmentId | null;
  readonly roomsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly roomScope: SidebarRoomScope;
  readonly now: string;
  readonly routeKey: string | null;
  readonly sectionByKey: ReadonlyMap<string, SidebarSection>;
  readonly workingThreads: readonly EnvironmentThreadShell[];
}) {
  const environments = useHomeEnvironments();
  const localVisitedAtByKey = useUiStateStore((state) => state.threadLastVisitedAtById);
  const [shownRows, setShownRows] = useState<readonly SidebarAttentionRow[]>([]);
  const [shownRooms, setShownRooms] = useState<readonly SidebarRoom[]>([]);
  const openRow = shownRows.find((row) => row.key === input.routeKey);
  const { rows, overview, withinFilter, ...attention } = projectSidebarAttention({
    allThreads: input.allThreads,
    launchingThreadKeys: input.launchingThreadKeys,
    origin: input.origin,
    delegatedUnderParent: input.delegatedUnderParent,
    openPastFilterKey: openRow?.pastOriginFilter ? openRow.key : null,
    roomCards: input.roomScope.projectCards,
    environments,
    environmentId: input.environmentId,
    scopedProjectKeys: input.scopedProjectKeys,
    localVisitedAtByKey,
    now: input.now,
  });
  const attentionRows = holdSidebarAttention(shownRows, rows, {
    routeKey: input.routeKey,
    sectionByKey: input.sectionByKey,
    pausedKeys: new Set(
      input.workingThreads.filter((thread) => !isThreadWorking(thread)).map(threadShellKey),
    ),
  });
  if (attentionRows !== shownRows) setShownRows(attentionRows);
  const rooms = holdSidebarRooms(
    shownRooms,
    projectSidebarRooms({
      cards: input.roomScope.cards,
      roomsByEnvironment: input.roomsByEnvironment,
      overview,
      withinFilter,
      environments,
      routeKey: input.routeKey,
      now: input.now,
    }),
  );
  if (rooms !== shownRooms) setShownRooms(rooms);
  return { ...attention, attentionRows, rooms };
}
