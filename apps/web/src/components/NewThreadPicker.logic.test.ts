import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Project } from "../types";
import { filterCommandPaletteGroups, type CommandPaletteGroup } from "./CommandPalette.logic";
import {
  buildNewThreadNoProjectSearchTerms,
  buildNewThreadProjectSearchTerms,
  enumerateNewThreadPickerGroups,
  isNewThreadInGroupValue,
  NEW_THREAD_IN_GROUP,
  NEW_THREAD_IN_QUICK_GROUP,
  NEW_THREAD_NO_PROJECT_VALUE,
  newThreadInEnvironmentGroupValue,
  planNewThreadPickerSections,
  resolveNewThreadPreferredEnvironmentId,
} from "./NewThreadPicker.logic";

const ENV_LOCAL = EnvironmentId.make("local");
const ENV_STUDIO = EnvironmentId.make("studio");
const ENV_CLOUD = EnvironmentId.make("cloud");

function makeProject(
  id: string,
  environmentId: EnvironmentId,
  overrides: Partial<Project> = {},
): Project {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: id,
    workspaceRoot: `/work/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    scripts: [],
    ...overrides,
  };
}

describe("resolveNewThreadPreferredEnvironmentId", () => {
  it("resolves sidebar scope -> current thread env -> default local env", () => {
    expect(
      resolveNewThreadPreferredEnvironmentId({
        activeSidebarEnvironmentId: ENV_STUDIO,
        currentProjectEnvironmentId: ENV_CLOUD,
        defaultLocalEnvironmentId: ENV_LOCAL,
      }),
    ).toBe(ENV_STUDIO);
    expect(
      resolveNewThreadPreferredEnvironmentId({
        activeSidebarEnvironmentId: null,
        currentProjectEnvironmentId: ENV_CLOUD,
        defaultLocalEnvironmentId: ENV_LOCAL,
      }),
    ).toBe(ENV_CLOUD);
    expect(
      resolveNewThreadPreferredEnvironmentId({
        activeSidebarEnvironmentId: null,
        currentProjectEnvironmentId: null,
        defaultLocalEnvironmentId: ENV_LOCAL,
      }),
    ).toBe(ENV_LOCAL);
  });
});

describe("planNewThreadPickerSections", () => {
  const sharedRepo = {
    canonicalKey: "github.com/acme/nebula",
    locator: {
      source: "git-remote" as const,
      remoteName: "origin",
      remoteUrl: "https://github.com/acme/nebula.git",
    },
    displayName: "acme/nebula",
  };

  it("keeps same-name repositories separate per environment, puts preferred env first, and deduplicates current project", () => {
    const localNebula = makeProject("nebula", ENV_LOCAL, { repositoryIdentity: sharedRepo });
    const localArcade = makeProject("arcade", ENV_LOCAL);
    const studioNebula = makeProject("nebula", ENV_STUDIO, { repositoryIdentity: sharedRepo });
    const studioAlpha = makeProject("alpha", ENV_STUDIO);
    const studioScratch = makeProject("scratch", ENV_STUDIO, {
      workspaceRoot: "/tmp/scratch",
      isScratch: true,
    });
    const cloudArchived = makeProject("old", ENV_CLOUD, {
      archivedAt: "2026-03-02T00:00:00.000Z",
    });

    const plan = planNewThreadPickerSections({
      projects: [localNebula, localArcade, studioNebula, studioAlpha, studioScratch, cloudArchived],
      environments: [
        { environmentId: ENV_LOCAL, label: "本地" },
        { environmentId: ENV_STUDIO, label: "Studio的Mac mini" },
        { environmentId: ENV_CLOUD, label: "Cloud VM" },
      ],
      preferredEnvironmentId: ENV_STUDIO,
      currentProjectRef: { environmentId: ENV_STUDIO, projectId: studioNebula.id },
      scratchEnvironmentId: ENV_STUDIO,
      isScratch: (project) => project.isScratch === true,
      fallbackEnvironmentLabel: (envId) => envId,
    });

    expect(plan.noProjectEnvironmentId).toBe(ENV_STUDIO);
    expect(plan.currentProject).toBe(studioNebula);
    expect(plan.environmentSections.map((section) => section.environmentId)).toEqual([
      ENV_STUDIO,
      ENV_LOCAL,
    ]);
    expect(plan.environmentSections[0]?.projects).toEqual([studioAlpha]);
    expect(plan.environmentSections[1]?.projects).toEqual([localNebula, localArcade]);
  });

  it("omits environment section when current project was its only project, and leaves currentProject null for scratch", () => {
    const studioOnly = makeProject("only-studio", ENV_STUDIO);
    const studioScratch = makeProject("scratch", ENV_STUDIO, { isScratch: true });
    const localProject = makeProject("arcade", ENV_LOCAL);

    const plan = planNewThreadPickerSections({
      projects: [studioOnly, studioScratch, localProject],
      environments: [
        { environmentId: ENV_LOCAL, label: "本地" },
        { environmentId: ENV_STUDIO, label: "Studio的Mac mini" },
      ],
      preferredEnvironmentId: ENV_STUDIO,
      currentProjectRef: { environmentId: ENV_STUDIO, projectId: studioOnly.id },
      scratchEnvironmentId: ENV_STUDIO,
      isScratch: (project) => project.isScratch === true,
      fallbackEnvironmentLabel: (envId) => envId,
    });

    expect(plan.currentProject).toBe(studioOnly);
    expect(plan.environmentSections.map((section) => section.environmentId)).toEqual([ENV_LOCAL]);

    const scratchCurrentPlan = planNewThreadPickerSections({
      projects: [studioOnly, studioScratch, localProject],
      environments: [
        { environmentId: ENV_LOCAL, label: "本地" },
        { environmentId: ENV_STUDIO, label: "Studio的Mac mini" },
      ],
      preferredEnvironmentId: ENV_STUDIO,
      currentProjectRef: { environmentId: ENV_STUDIO, projectId: studioScratch.id },
      scratchEnvironmentId: ENV_STUDIO,
      isScratch: (project) => project.isScratch === true,
      fallbackEnvironmentLabel: (envId) => envId,
    });

    expect(scratchCurrentPlan.currentProject).toBeNull();
    expect(scratchCurrentPlan.environmentSections.map((section) => section.environmentId)).toEqual([
      ENV_STUDIO,
      ENV_LOCAL,
    ]);
  });
});

describe("enumerateNewThreadPickerGroups and combined search", () => {
  it("numbers No project as thread.jump.1 and continues across Quick and environment groups", () => {
    const run = vi.fn(async () => undefined);
    const groups: CommandPaletteGroup[] = [
      {
        value: NEW_THREAD_IN_QUICK_GROUP,
        label: "Quick",
        items: [
          {
            kind: "action",
            value: NEW_THREAD_NO_PROJECT_VALUE,
            searchTerms: buildNewThreadNoProjectSearchTerms("Studio的Mac mini"),
            title: "No project",
            icon: null,
            run,
          },
          {
            kind: "action",
            value: "new-thread-in:studio:alpha",
            searchTerms: buildNewThreadProjectSearchTerms({
              title: "alpha",
              workspaceRoot: "/work/alpha",
              environmentLabel: "Studio的Mac mini",
            }),
            title: "alpha",
            icon: null,
            run,
          },
        ],
      },
      {
        value: newThreadInEnvironmentGroupValue(ENV_LOCAL),
        label: "本地",
        items: [
          {
            kind: "action",
            value: "new-thread-in:local:arcade",
            searchTerms: buildNewThreadProjectSearchTerms({
              title: "arcade",
              workspaceRoot: "/work/arcade",
              environmentLabel: "本地",
            }),
            title: "arcade",
            icon: null,
            run,
          },
        ],
      },
      {
        value: newThreadInEnvironmentGroupValue(ENV_STUDIO),
        label: "Studio的Mac mini",
        items: [
          {
            kind: "action",
            value: "new-thread-in:studio:nebula",
            searchTerms: buildNewThreadProjectSearchTerms({
              title: "nebula",
              workspaceRoot: "/work/nebula",
              environmentLabel: "Studio的Mac mini",
            }),
            title: "nebula",
            icon: null,
            run,
          },
          {
            kind: "action",
            value: "new-thread-in:local:nebula",
            searchTerms: buildNewThreadProjectSearchTerms({
              title: "nebula",
              workspaceRoot: "/work/nebula",
              environmentLabel: "本地",
            }),
            title: "nebula",
            icon: null,
            run,
          },
        ],
      },
    ];

    const numbered = enumerateNewThreadPickerGroups(groups);
    expect(numbered.flatMap((group) => group.items.map((item) => item.shortcutCommand))).toEqual([
      "thread.jump.1",
      "thread.jump.2",
      "thread.jump.3",
      "thread.jump.4",
      "thread.jump.5",
    ]);

    const filteredMiniNebula = enumerateNewThreadPickerGroups(
      filterCommandPaletteGroups({
        activeGroups: numbered,
        query: "mini nebula",
        isInSubmenu: true,
        projectSearchItems: [],
        threadSearchItems: [],
      }),
    );
    expect(filteredMiniNebula).toHaveLength(1);
    expect(filteredMiniNebula[0]?.items.map((item) => item.value)).toEqual([
      "new-thread-in:studio:nebula",
    ]);
    expect(filteredMiniNebula[0]?.items[0]?.shortcutCommand).toBe("thread.jump.1");

    const filteredLocalArcade = enumerateNewThreadPickerGroups(
      filterCommandPaletteGroups({
        activeGroups: numbered,
        query: "本地 arcade",
        isInSubmenu: true,
        projectSearchItems: [],
        threadSearchItems: [],
      }),
    );
    expect(filteredLocalArcade).toHaveLength(1);
    expect(filteredLocalArcade[0]?.items.map((item) => item.value)).toEqual([
      "new-thread-in:local:arcade",
    ]);
  });

  it("recognizes all new-thread-in group identifiers", () => {
    expect(isNewThreadInGroupValue(NEW_THREAD_IN_GROUP)).toBe(true);
    expect(isNewThreadInGroupValue(NEW_THREAD_IN_QUICK_GROUP)).toBe(true);
    expect(isNewThreadInGroupValue(newThreadInEnvironmentGroupValue(ENV_LOCAL))).toBe(true);
    expect(isNewThreadInGroupValue("actions")).toBe(false);
  });
});
