import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { Project } from "../../types";
import {
  buildHybridProjectFolders,
  hybridProjectFolderExpansionKey,
  shouldShowThreadEnvironmentLabel,
} from "./SidebarHybrid.logic";

const ENV_LOCAL = EnvironmentId.make("local");
const ENV_STUDIO = EnvironmentId.make("studio");

function makeProject(
  id: string,
  environmentId: EnvironmentId,
  overrides: Partial<Project> = {},
): Project {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: id,
    workspaceRoot: `/repos/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
    ...overrides,
  };
}

describe("hybridProjectFolderExpansionKey", () => {
  it("scopes expansion state by environmentId and projectId under hybrid namespace", () => {
    expect(hybridProjectFolderExpansionKey(ENV_LOCAL, ProjectId.make("repo"))).toBe(
      "hybrid-folder:local:repo",
    );
    expect(hybridProjectFolderExpansionKey(ENV_STUDIO, ProjectId.make("repo"))).toBe(
      "hybrid-folder:studio:repo",
    );
  });
});

describe("shouldShowThreadEnvironmentLabel", () => {
  it("shows environment label only when scope is all and at least 2 environments exist", () => {
    expect(shouldShowThreadEnvironmentLabel(null, 2)).toBe(true);
    expect(shouldShowThreadEnvironmentLabel(null, 3)).toBe(true);
    expect(shouldShowThreadEnvironmentLabel(null, 1)).toBe(false);
    expect(shouldShowThreadEnvironmentLabel(null, 0)).toBe(false);
    expect(shouldShowThreadEnvironmentLabel(ENV_LOCAL, 2)).toBe(false);
    expect(shouldShowThreadEnvironmentLabel(ENV_STUDIO, 3)).toBe(false);
  });
});

describe("buildHybridProjectFolders", () => {
  it("splits same-name repositories by environment, excludes scratch, and sorts pinned then activity", () => {
    const scratchProject = makeProject("scratch", ENV_LOCAL, {
      title: "Scratch",
      workspaceRoot: "/tmp/scratch",
      isScratch: true,
    });
    const pinnedIdle = makeProject("pinned-idle", ENV_STUDIO, {
      title: "Pinned Idle",
      pinnedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const repoLocal = makeProject("t3-local", ENV_LOCAL, {
      title: "t3code",
      workspaceRoot: "/repos/t3code",
      repositoryIdentity: {
        canonicalKey: "github.com/pingdotgg/t3code",
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/pingdotgg/t3code.git",
        },
        displayName: "pingdotgg/t3code",
      },
    });
    const repoStudio = makeProject("t3-studio", ENV_STUDIO, {
      title: "t3code",
      workspaceRoot: "/repos/t3code",
      repositoryIdentity: repoLocal.repositoryIdentity,
    });
    const idleUnpinned = makeProject("idle-unpinned", ENV_LOCAL, {
      title: "Idle Unpinned",
    });

    const olderStudioThread = makeThreadFixture({
      id: ThreadId.make("th-studio"),
      environmentId: ENV_STUDIO,
      projectId: repoStudio.id,
      updatedAt: "2026-02-01T10:00:00.000Z",
    });
    const newerLocalThread = makeThreadFixture({
      id: ThreadId.make("th-local"),
      environmentId: ENV_LOCAL,
      projectId: repoLocal.id,
      updatedAt: "2026-02-02T10:00:00.000Z",
    });
    const scratchThread = makeThreadFixture({
      id: ThreadId.make("th-scratch"),
      environmentId: ENV_LOCAL,
      projectId: scratchProject.id,
      updatedAt: "2026-02-05T10:00:00.000Z",
    });

    const folders = buildHybridProjectFolders({
      projects: [scratchProject, idleUnpinned, repoStudio, repoLocal, pinnedIdle],
      activeThreads: [newerLocalThread, olderStudioThread, scratchThread],
      environmentLabelById: new Map([
        [ENV_LOCAL, "Local"],
        [ENV_STUDIO, "Studio Mac mini"],
      ]),
      isScratch: (project) => project.id === scratchProject.id,
    });

    expect(folders.map((folder) => `${folder.project.environmentId}:${folder.project.id}`)).toEqual(
      [
        `${ENV_STUDIO}:${pinnedIdle.id}`,
        `${ENV_LOCAL}:${repoLocal.id}`,
        `${ENV_STUDIO}:${repoStudio.id}`,
      ],
    );
    expect(folders[0]?.threads).toEqual([]);
    expect(folders[1]?.environmentLabel).toBe("Local");
    expect(folders[2]?.environmentLabel).toBe("Studio Mac mini");
    expect(folders[1]?.threads.map((t) => t.id)).toEqual([newerLocalThread.id]);
    expect(folders[2]?.threads.map((t) => t.id)).toEqual([olderStudioThread.id]);
  });

  it("returns empty array when no projects are pinned or have active threads", () => {
    const folders = buildHybridProjectFolders({
      projects: [makeProject("empty", ENV_LOCAL)],
      activeThreads: [],
      environmentLabelById: new Map([[ENV_LOCAL, "Local"]]),
      isScratch: () => false,
    });
    expect(folders).toEqual([]);
  });
});
