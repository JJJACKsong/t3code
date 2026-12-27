import { foldSearchText } from "@t3tools/shared/path";
import type { ArchivedSnapshotEntry } from "@t3tools/client-runtime/state/threads";
import {
  scopeProject,
  scopeThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import {
  foldSearchQuery,
  projectSearchPathTerm,
  rankSearchItems,
  scoreThreadSearch,
} from "@t3tools/shared/paletteSearch";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { threadOpens } from "../../state/threadOpens";

export type ArchivedThreadSortOrder = "newest" | "oldest";

export type ArchivedEntry =
  | { readonly kind: "thread"; readonly thread: EnvironmentThreadShell }
  | {
      readonly kind: "room";
      readonly environmentId: EnvironmentId;
      readonly room: ProjectRoomSummary;
    };

export interface ArchivedThreadGroup {
  readonly key: string;
  readonly project: EnvironmentProject;
  readonly entries: ReadonlyArray<ArchivedEntry>;
}

type ScopedProject = Pick<EnvironmentProject, "environmentId" | "id">;

/** One group for each workspace, whichever of its machines a thread is on. */
export function mergeArchiveByWorkspace(
  groups: ReadonlyArray<ArchivedThreadGroup>,
  keyOf: (project: ScopedProject) => string | null,
  sortOrder: ArchivedThreadSortOrder,
): ReadonlyArray<ArchivedThreadGroup> {
  const merged = new Map<string, ArchivedThreadGroup>();
  for (const group of groups) {
    const key = keyOf(group.project) ?? group.key;
    const before = merged.get(key);
    merged.set(
      key,
      before === undefined
        ? { ...group, key }
        : {
            ...before,
            entries: Arr.sort([...before.entries, ...group.entries], byTime(sortOrder)),
          },
    );
  }
  return [...merged.values()];
}

const byTime = (sortOrder: ArchivedThreadSortOrder) =>
  Order.mapInput(
    Order.Struct({
      timestamp: sortOrder === "newest" ? Order.flip(Order.Number) : Order.Number,
      title: Order.String,
      id: Order.String,
    }),
    (entry: ArchivedEntry) => {
      const subject = entrySubject(entry);
      return { timestamp: archiveTimestamp(entry), title: subject.title, id: subject.id };
    },
  );

const entrySubject = (entry: ArchivedEntry) =>
  entry.kind === "thread" ? entry.thread : entry.room.room;

function archiveTimestamp(entry: ArchivedEntry): number {
  const thread = entrySubject(entry);
  const timestamp = Date.parse(thread.archivedAt ?? thread.updatedAt);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function matchesQuery(value: string | null, query: string): boolean {
  return value !== null && foldSearchText(value).includes(query);
}

export function buildArchivedThreadGroups(input: {
  readonly snapshots: ReadonlyArray<ArchivedSnapshotEntry>;
  /** Every room, of which the archived ones are listed among the threads. */
  readonly rooms: ReadonlyMap<EnvironmentId, ReadonlyArray<ProjectRoomSummary>>;
  readonly environmentLabels: Readonly<Record<string, string>>;
  readonly environmentId: EnvironmentId | null;
  readonly searchQuery: string;
  readonly sortOrder: ArchivedThreadSortOrder;
}): ReadonlyArray<ArchivedThreadGroup> {
  const query = foldSearchText(input.searchQuery.trim());
  const foldedQuery = foldSearchQuery(input.searchQuery);
  const groups: ArchivedThreadGroup[] = [];

  for (const entry of input.snapshots) {
    if (input.environmentId !== null && input.environmentId !== entry.environmentId) {
      continue;
    }

    const environmentLabel = input.environmentLabels[entry.environmentId] ?? null;
    const threadsByProjectId = new Map<string, EnvironmentThreadShell[]>();
    for (const thread of entry.snapshot.threads) {
      if (thread.archivedAt === null) {
        continue;
      }
      const threads = threadsByProjectId.get(thread.projectId) ?? [];
      threads.push(scopeThreadShell(entry.environmentId, thread));
      threadsByProjectId.set(thread.projectId, threads);
    }

    for (const rawProject of entry.snapshot.projects) {
      const project = scopeProject(entry.environmentId, rawProject);
      const projectThreads = threadsByProjectId.get(project.id) ?? [];
      const projectRooms = (input.rooms.get(entry.environmentId) ?? []).filter(
        ({ room }) => room.archivedAt !== null && room.projectId === project.id,
      );
      const groupMatches =
        query.length === 0 ||
        matchesQuery(project.title, query) ||
        matchesQuery(projectSearchPathTerm(project.workspaceRoot), query) ||
        matchesQuery(environmentLabel, query);
      // Threads match as in every other thread search; the list keeps its own order.
      const matchingThreads = groupMatches
        ? projectThreads
        : rankSearchItems(projectThreads, (thread, options) =>
            scoreThreadSearch(foldedQuery, threadOpens.subject(thread, null), 0, {
              ...options,
              picks: false,
            }),
          ).map(({ item }) => item);
      const entries: ArchivedEntry[] = [
        ...matchingThreads.map((thread) => ({ kind: "thread" as const, thread })),
        ...projectRooms
          .filter(({ room }) => groupMatches || matchesQuery(room.title, query))
          .map((room) => ({
            kind: "room" as const,
            environmentId: entry.environmentId,
            room,
          })),
      ];

      if (entries.length === 0) {
        continue;
      }

      groups.push({
        key: scopedProjectKey(project.environmentId, project.id),
        project,
        entries: Arr.sort(entries, byTime(input.sortOrder)),
      });
    }
  }

  const timestampOrder = input.sortOrder === "newest" ? Order.flip(Order.Number) : Order.Number;
  return Arr.sort(
    groups,
    Order.mapInput(
      Order.Struct({ timestamp: timestampOrder, title: Order.String, key: Order.String }),
      (group: ArchivedThreadGroup) => ({
        timestamp: group.entries[0] ? archiveTimestamp(group.entries[0]) : 0,
        title: group.project.title,
        key: group.key,
      }),
    ),
  );
}
