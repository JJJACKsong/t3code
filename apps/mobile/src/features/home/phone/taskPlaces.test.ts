import type { HomeProjectScope } from "@t3tools/client-runtime/state/home-project-scopes";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { taskPlaces, usualTaskPlace } from "./taskPlaces";

const MAC = EnvironmentId.make("mac");
const MINI = EnvironmentId.make("mini");
const checkout = (environmentId: EnvironmentId, workspaceRoot: string, rootPath: string) =>
  ({
    environmentId,
    id: ProjectId.make(workspaceRoot),
    workspaceRoot,
    archivedAt: null,
    repositoryIdentity: { rootPath },
  }) as EnvironmentProject;

const part = checkout(MAC, "/code/shop/web", "/code/shop");
const root = checkout(MAC, "/code/shop", "/code/shop");
const remote = checkout(MINI, "/srv/shop", "/srv/shop");
const scope = {
  archived: false,
  representative: part,
  projects: [part, root, remote],
} as unknown as HomeProjectScope;

it("starts in the repository, not in a folder of it that was added first", () => {
  const connected = new Set([MAC, MINI]);
  expect(usualTaskPlace(scope, MAC, connected)).toBe(root);
  expect(usualTaskPlace(scope, MINI, connected)).toBe(remote);
});

it("offers every folder of a machine and names them where it has several", () => {
  expect(taskPlaces(scope.projects)).toEqual([
    { project: root, folder: "shop" },
    { project: part, folder: "web" },
    { project: remote, folder: null },
  ]);
  const copy = checkout(MAC, "/tmp/shop", "/tmp/shop");
  expect(taskPlaces([root, copy]).map(({ folder }) => folder)).toEqual(["/code/shop", "/tmp/shop"]);
});
