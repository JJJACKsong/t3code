import type { ArchivedSnapshotEntry } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectRoomSummary } from "@t3tools/contracts/room";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";
import { buildArchivedThreadGroups, mergeArchiveByWorkspace } from "./archivedThreadList";

const at = (minute: number) => `2026-01-01T00:0${minute}:00.000Z`;
const snapshot = (environmentId: EnvironmentId, threads: ReadonlyArray<object>) =>
  ({
    environmentId,
    snapshot: { projects: [{ id: "app", title: "App", workspaceRoot: "/work/app" }], threads },
  }) as unknown as ArchivedSnapshotEntry;
const thread = (id: string, archivedAt: string) =>
  makeRawThreadShell({
    id: ThreadId.make(id),
    title: id,
    projectId: ProjectId.make("app"),
    archivedAt: DateTime.makeUnsafe(archivedAt),
  });
const room = (title: string, archivedAt: string | null) =>
  ({
    room: { id: title, title, projectId: "app", archivedAt, updatedAt: at(9) },
  }) as unknown as ProjectRoomSummary;

it("lists archived rooms among the archived threads of their project, by archive date", () => {
  const mac = EnvironmentId.make("mac");
  const mini = EnvironmentId.make("mini");
  const list = (searchQuery: string, environmentId: EnvironmentId | null = null) =>
    mergeArchiveByWorkspace(
      buildArchivedThreadGroups({
        snapshots: [
          snapshot(mac, [thread("notes", at(1)), thread("draft", at(3))]),
          snapshot(mini, []),
        ],
        rooms: new Map([
          [mac, [room("Release", at(2)), room("Still open", null)]],
          [mini, [room("Covers", at(4))]],
        ]),
        environmentLabels: {},
        environmentId,
        searchQuery,
        sortOrder: "newest",
      }),
      () => "app",
      "newest",
    ).map(({ entries }) =>
      entries.map((entry) => (entry.kind === "room" ? entry.room.room : entry.thread).title),
    );
  expect(list("")).toEqual([["Covers", "draft", "Release", "notes"]]);
  expect(list("", mini)).toEqual([["Covers"]]);
  expect(list("relea")).toEqual([["Release"]]);
});
