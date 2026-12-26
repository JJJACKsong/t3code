// oxlint-disable t3code/no-mock-soup-in-tests -- the real stores load native modules; these keep the same drafts in memory
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Target = { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
interface Draft {
  readonly text: string;
  readonly attachments: ReadonlyArray<never>;
  readonly project?: Target;
}

const drafts = vi.hoisted(() => new Map<string, unknown>());
const registry = vi.hoisted(() => ({ current: null as never }));

vi.mock("../../../lib/uuid", () => {
  let next = 0;
  return { uuidv4: () => String(next++) };
});
vi.mock("../../../state/atom-registry", () => ({
  get appAtomRegistry() {
    return registry.current;
  },
}));
vi.mock("../../../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(
    AsyncResult.success({ lastThreadProject: { environmentId: "mac", projectId: "a" } }),
  ),
}));
vi.mock("../../../state/new-thread-project", () => ({
  readNewThreadProject: (project: EnvironmentProject) => project,
}));
vi.mock("../../../state/use-composer-drafts", () => {
  const read = (id: string) => (drafts.get(id) as Draft | undefined) ?? EMPTY;
  return {
    createNewTaskDraft: (project: Target) => {
      const id = `new-task:${drafts.size}`;
      drafts.set(id, { ...EMPTY, project });
      return id;
    },
    getComposerDraftSnapshot: read,
    retargetNewTaskDraft: (id: string, project: Target) => drafts.set(id, { ...read(id), project }),
  };
});

import { openQuickTask, openQuickTaskIn, pointQuickTask, type QuickTask } from "./quickTask";

const EMPTY: Draft = { text: "", attachments: [] };
const project = (id: string) =>
  ({
    environmentId: EnvironmentId.make("mac"),
    id: ProjectId.make(id),
  }) as EnvironmentProject;
const projects = [project("a"), project("b")];
const draftOf = ({ draftId }: QuickTask) => drafts.get(draftId!) as Draft;
const write = (task: QuickTask, text: string) =>
  drafts.set(task.draftId!, { ...draftOf(task), text });

beforeEach(() => {
  drafts.clear();
  registry.current = AtomRegistry.make() as never;
});

it("opens a project's own draft and leaves what was written for another one alone", () => {
  const inA = openQuickTask(projects);
  write(inA, "for a");

  const inB = openQuickTaskIn(project("b"));
  expect(draftOf(inB)).toMatchObject({ text: "", project: { projectId: "b" } });
  expect(draftOf(inA)).toMatchObject({ text: "for a", project: { projectId: "a" } });

  write(inB, "for b");
  expect(openQuickTaskIn(project("a")).draftId).toBe(inA.draftId);
  expect(openQuickTaskIn(project("b")).draftId).toBe(inB.draftId);
});

it("goes back to what was written last, though Home was unmounted since", () => {
  const inB = openQuickTaskIn(project("b"));
  write(inB, "for b");
  openQuickTaskIn(project("a"));
  expect(openQuickTask(projects).draftId).toBe(inB.draftId);

  // Sending empties the draft; the next one starts where the last task went.
  drafts.delete(inB.draftId!);
  expect(draftOf(openQuickTask(projects))).toMatchObject({ project: { projectId: "a" } });
});

it("takes the text along when the user moves the open task", () => {
  const task = openQuickTask(projects);
  write(task, "move me");
  expect(pointQuickTask(task, project("b")).draftId).toBe(task.draftId);
  expect(draftOf(task)).toMatchObject({ text: "move me", project: { projectId: "b" } });
});
