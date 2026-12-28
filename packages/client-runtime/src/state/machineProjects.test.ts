import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { machineProjectMatches, machineProjects, startingMachine } from "./machineProjects.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";

const mac = EnvironmentId.make("mac");
const mini = EnvironmentId.make("mini");

const project = (
  environmentId: EnvironmentId,
  id: string,
  options: { title?: string; root?: string; repository?: string; updatedAt?: string } = {},
) =>
  ({
    environmentId,
    id: ProjectId.make(id),
    title: options.title ?? id,
    workspaceRoot: options.root ?? `/Users/someone/${id}`,
    repositoryIdentity: options.repository
      ? { canonicalKey: options.repository, rootPath: options.root ?? `/Users/someone/${id}` }
      : null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: options.updatedAt ?? "2026-01-01T00:00:00.000Z",
    archivedAt: null,
  }) as unknown as EnvironmentProject;

const on = (
  environmentId: EnvironmentId,
  projects: ReadonlyArray<EnvironmentProject>,
  threads: ReadonlyArray<EnvironmentThreadShell> = [],
) =>
  machineProjects({
    environmentId,
    projects,
    threads,
    projectGroupingMode: "repository",
    scratchWorkspaceRoot: "/Users/someone/.scratch",
  });

it("keeps a repository that two machines have apart, each with its own folder", () => {
  const shop = { title: "Shop", repository: "example.com/shop" };
  const projects = [project(mac, "shop-mac", shop), project(mini, "shop-mini", shop)];

  for (const [environmentId, id] of [
    [mac, "shop-mac"],
    [mini, "shop-mini"],
  ] as const) {
    expect(on(environmentId, projects)).toMatchObject([
      { title: "Shop", folders: [{ environmentId, id }] },
    ]);
  }
});

it("puts several folders of one machine under one project", () => {
  const shop = { title: "Shop", repository: "example.com/shop" };
  const [only, ...others] = on(mac, [
    project(mac, "one", shop),
    project(mac, "two", shop),
    project(mini, "three", shop),
  ]);
  expect(others).toEqual([]);
  expect(only?.folders.map(({ id }) => id).toSorted()).toEqual(["one", "two"]);
});

it("lists the last used first and leaves the folder of work without a project out", () => {
  const names = on(mac, [
    project(mac, "older", { updatedAt: "2026-02-01T00:00:00.000Z" }),
    project(mac, "newer", { updatedAt: "2026-03-01T00:00:00.000Z" }),
    project(mac, "scratch", { root: "/Users/someone/.scratch" }),
  ]).map(({ title }) => title);
  expect(names).toEqual(["newer", "older"]);
});

it("finds a project by its name or its folder", () => {
  const [found] = on(mac, [project(mac, "a", { title: "Café", root: "/code/shop" })]);
  expect(machineProjectMatches(found!, " cafe ")).toBe(true);
  expect(machineProjectMatches(found!, "SHOP")).toBe(true);
  expect(machineProjectMatches(found!, "blog")).toBe(false);
});

it("opens on the first wanted machine there is, in reach or not, else on one in reach", () => {
  const machines = [
    { environmentId: mac, offline: true },
    { environmentId: mini, offline: false },
  ];
  expect(startingMachine(machines, [null, "mac", "mini"])).toBe(mac);
  expect(startingMachine(machines, ["gone", undefined])).toBe(mini);
  expect(startingMachine([], ["mac"])).toBeNull();
});
