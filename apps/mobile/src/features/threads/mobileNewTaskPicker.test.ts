import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  matchesMobileNewTaskSearch,
  planMobileNewTaskPicker,
  resolveMobileNewTaskPreferredEnvironmentId,
} from "./mobileNewTaskPicker";

const envMini = EnvironmentId.make("env-mini");
const envStudio = EnvironmentId.make("env-studio");

function makeProject(
  environmentId: EnvironmentId,
  id: string,
  title: string,
  workspaceRoot: string,
  updatedAt = "2026-07-01T00:00:00.000Z",
): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    repositoryIdentity: {
      canonicalKey: `github.com/org/${title}`,
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: `https://github.com/org/${title}.git`,
      },
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: updatedAt,
    updatedAt,
  };
}

describe("resolveMobileNewTaskPreferredEnvironmentId", () => {
  it("prioritizes activeEnvironmentFilterId > currentEnvironmentId > defaultEnvironmentId", () => {
    expect(
      resolveMobileNewTaskPreferredEnvironmentId({
        activeEnvironmentFilterId: envStudio,
        currentEnvironmentId: envMini,
        defaultEnvironmentId: envMini,
      }),
    ).toBe(envStudio);

    expect(
      resolveMobileNewTaskPreferredEnvironmentId({
        activeEnvironmentFilterId: null,
        currentEnvironmentId: envMini,
        defaultEnvironmentId: envStudio,
      }),
    ).toBe(envMini);

    expect(
      resolveMobileNewTaskPreferredEnvironmentId({
        activeEnvironmentFilterId: null,
        currentEnvironmentId: null,
        defaultEnvironmentId: envStudio,
      }),
    ).toBe(envStudio);
  });
});

describe("matchesMobileNewTaskSearch", () => {
  it("matches multi-word queries across environment label, title, and workspace path", () => {
    expect(
      matchesMobileNewTaskSearch("mini nebula", {
        environmentLabel: "Mac mini",
        title: "nebula-web",
        workspaceRoot: "/Users/me/code/nebula-web",
      }),
    ).toBe(true);
    expect(
      matchesMobileNewTaskSearch("studio nebula", {
        environmentLabel: "Mac mini",
        title: "nebula-web",
        workspaceRoot: "/Users/me/code/nebula-web",
      }),
    ).toBe(false);
  });
});

describe("planMobileNewTaskPicker", () => {
  const miniNebula = makeProject(
    envMini,
    "p-mini-nebula",
    "nebula",
    "/Users/me/nebula",
    "2026-07-02T00:00:00.000Z",
  );
  const miniApi = makeProject(
    envMini,
    "p-mini-api",
    "api",
    "/Users/me/api",
    "2026-07-01T00:00:00.000Z",
  );
  const miniScratch = makeProject(envMini, "p-mini-scratch", "Scratch", "/scratch-mini");
  const studioNebula = makeProject(
    envStudio,
    "p-studio-nebula",
    "nebula",
    "/srv/nebula",
    "2026-07-03T00:00:00.000Z",
  );
  const serverConfigs = new Map<EnvironmentId, Pick<ServerConfig, "scratchWorkspaceRoot">>([
    [envMini, { scratchWorkspaceRoot: "/scratch-mini" }],
    [envStudio, { scratchWorkspaceRoot: "/scratch-studio" }],
  ]);
  const environments = [
    { environmentId: envMini, environmentLabel: "Mac mini" },
    { environmentId: envStudio, environmentLabel: "Mac Studio" },
  ];

  it("places No project + current non-scratch project in Quick, dedupes current from its env section, and preserves cross-env copies", () => {
    const plan = planMobileNewTaskPicker({
      projects: [miniNebula, miniApi, miniScratch, studioNebula],
      environments,
      serverConfigs,
      activeEnvironmentFilterId: envStudio,
      currentProject: miniNebula,
      defaultEnvironmentId: envMini,
      scratchOption: { environmentId: envStudio, ready: true },
      reservedDestinationProject: null,
      searchText: "",
    });

    expect(plan.preferredEnvironmentId).toBe(envStudio);
    expect(plan.quick?.scratch).toEqual({
      environmentId: envStudio,
      ready: true,
      environmentLabel: "Mac Studio",
    });
    expect(plan.quick?.currentProject?.project.id).toBe(miniNebula.id);
    // Preferred environment section appears first; Studio keeps its same-named nebula copy while Mini omits only the deduped current miniNebula.
    expect(plan.environmentSections.map((section) => section.environmentId)).toEqual([
      envStudio,
      envMini,
    ]);
    expect(plan.environmentSections[0]?.projects.map((project) => project.id)).toEqual([
      studioNebula.id,
    ]);
    expect(plan.environmentSections[1]?.projects.map((project) => project.id)).toEqual([
      miniApi.id,
    ]);
  });

  it("omits current project from Quick when current is scratch or absent", () => {
    const plan = planMobileNewTaskPicker({
      projects: [miniNebula, miniScratch, studioNebula],
      environments,
      serverConfigs,
      activeEnvironmentFilterId: null,
      currentProject: miniScratch,
      defaultEnvironmentId: envMini,
      scratchOption: { environmentId: envMini, ready: true },
      reservedDestinationProject: null,
      searchText: "",
    });

    expect(plan.quick?.currentProject).toBeNull();
    expect(plan.quick?.scratch?.environmentId).toBe(envMini);
    expect(plan.environmentSections[1]?.projects.map((project) => project.id)).toEqual([
      studioNebula.id,
    ]);
  });

  it("filters across env + title + path with multi-word search and omits empty sections", () => {
    const plan = planMobileNewTaskPicker({
      projects: [miniNebula, miniApi, miniScratch, studioNebula],
      environments,
      serverConfigs,
      activeEnvironmentFilterId: null,
      currentProject: miniNebula,
      defaultEnvironmentId: envMini,
      scratchOption: { environmentId: envMini, ready: true },
      reservedDestinationProject: null,
      searchText: "mini nebula",
    });

    expect(plan.quick).toBeNull();
    expect(plan.environmentSections).toHaveLength(1);
    expect(plan.environmentSections[0]?.environmentId).toBe(envMini);
    expect(plan.environmentSections[0]?.projects.map((project) => project.id)).toEqual([
      miniNebula.id,
    ]);
  });
});
