import { roomCardSeats, type RoomCard } from "@t3tools/client-runtime/room-inbox";
import type { HomeProjectScope } from "@t3tools/client-runtime/state/home-project-scopes";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { scopedProjectKey } from "../lib/scopedEntities";

/** One repository on every machine that has it, or all chats that belong to none. */
export interface Workspace {
  readonly key: string;
  /** Null for the loose chats, whose name comes from the app's own language. */
  readonly title: string | null;
  readonly scope: HomeProjectScope;
  readonly machineCount: number;
}

export interface Workspaces {
  readonly byKey: ReadonlyMap<string, Workspace>;
  readonly pinnedKeys: ReadonlySet<string>;
  /** The workspace of a `scopedProjectKey`; a project no machine reports counts as none. */
  readonly keyOf: (projectKey: string) => string;
}

export interface WorkspaceNames {
  readonly titleOf: (workspaceKey: string) => string;
  /** The machine a row is on, only where that tells two rows of a workspace apart. */
  readonly machineOf: (workspaceKey: string, environmentId: EnvironmentId) => string | null;
}

type ProjectMember = Pick<EnvironmentThreadShell, "environmentId" | "projectId">;

export const threadWorkspaceKey = (
  { keyOf }: Pick<Workspaces, "keyOf">,
  { environmentId, projectId }: ProjectMember,
) => keyOf(scopedProjectKey(environmentId, projectId));

/** A room belongs where its lead works, or where anyone of it is known to. */
export function roomWorkspaceKey(workspaces: Pick<Workspaces, "keyOf">, card: RoomCard): string {
  const thread = roomCardSeats(card).find((seat) => seat.thread !== null)?.thread;
  return thread
    ? threadWorkspaceKey(workspaces, thread)
    : workspaces.keyOf([...card.projectKeys][0] ?? "");
}

export function buildWorkspaces(scopes: ReadonlyArray<HomeProjectScope>): Workspaces {
  const keyByProject = new Map(
    scopes.flatMap(({ key, projectRefs }) =>
      projectRefs.map((ref) => [scopedProjectKey(ref.environmentId, ref.projectId), key] as const),
    ),
  );
  return {
    byKey: new Map(
      scopes.map((scope) => [
        scope.key,
        {
          key: scope.key,
          title: scope.key === SCRATCH_PROJECT_SCOPE_KEY ? null : scope.title,
          scope,
          machineCount: new Set(scope.projects.map((project) => project.environmentId)).size,
        },
      ]),
    ),
    pinnedKeys: new Set(scopes.flatMap(({ key, pinned }) => (pinned ? [key] : []))),
    keyOf: (projectKey) => keyByProject.get(projectKey) ?? SCRATCH_PROJECT_SCOPE_KEY,
  };
}
