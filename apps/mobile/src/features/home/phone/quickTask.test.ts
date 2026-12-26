// oxlint-disable t3code/no-mock-soup-in-tests -- the real stores load native modules; these keep the same drafts in memory
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Target = { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
interface Draft {
  readonly text: string;
  readonly attachments: ReadonlyArray<never>;
  readonly project?: Target;
}

const store = vi.hoisted(() => ({ registry: null as never, drafts: null as never }));

vi.mock("../../../lib/uuid", () => {
  let next = 0;
  return { uuidv4: () => String(next++) };
});
vi.mock("../../../state/atom-registry", async () => {
  const { make } = await import("effect/reactivity/AtomRegistry");
  return { appAtomRegistry: (store.registry = make() as never) };
});
vi.mock("../../../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(
    AsyncResult.success({ lastThreadProject: { environmentId: "mac", projectId: "a" } }),
  ),
}));
vi.mock("../../../state/new-thread-project", () => ({
  readNewThreadProject: (project: EnvironmentProject) => project,
}));
vi.mock("../../../state/use-composer-drafts", () => {
  store.drafts = Atom.keepAlive(Atom.make<Record<string, Draft>>({})) as never;
  let next = 0;
  return {
    composerDraftsAtom: store.drafts,
    createNewTaskDraft: (project: Target) => {
      const id = `new-task:${next++}`;
      put(id, { ...EMPTY, project });
      return id;
    },
    getComposerDraftSnapshot: (id: string) => all()[id] ?? EMPTY,
    retargetNewTaskDraft: (id: string, project: Target) => put(id, { ...all()[id]!, project }),
  };
});

import { openQuickTask, openQuickTaskIn, pointQuickTask, type QuickTask } from "./quickTask";

const EMPTY: Draft = { text: "", attachments: [] };
const registry = () => store.registry as AtomRegistry.AtomRegistry;
const draftsAtom = () => store.drafts as Atom.Writable<Record<string, Draft>>;
const all = () => registry().get(draftsAtom());
const put = (id: string, draft: Draft) => registry().set(draftsAtom(), { ...all(), [id]: draft });
const project = (id: string) =>
  ({
    environmentId: EnvironmentId.make("mac"),
    id: ProjectId.make(id),
  }) as EnvironmentProject;
const projects = [project("a"), project("b")];
const draftOf = ({ draftId }: QuickTask) => all()[draftId!]!;
const write = (task: QuickTask, text: string) => put(task.draftId!, { ...draftOf(task), text });

beforeEach(() => registry().set(draftsAtom(), {}));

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
  registry().set(draftsAtom(), {});
  expect(draftOf(openQuickTask(projects))).toMatchObject({ project: { projectId: "a" } });
});

it("goes back to the draft written to last, not to one that was only looked at", () => {
  const inA = openQuickTaskIn(project("a"));
  write(inA, "for a");
  const inB = openQuickTaskIn(project("b"));
  write(inB, "for b");
  openQuickTaskIn(project("a"));
  expect(openQuickTask(projects).draftId).toBe(inB.draftId);

  // Moved to the project of the other one, both stay and the one written to last is opened.
  pointQuickTask(inA, project("b"));
  expect(openQuickTaskIn(project("b")).draftId).toBe(inB.draftId);
  write(inA, "for b instead");
  expect(openQuickTaskIn(project("b")).draftId).toBe(inA.draftId);
  expect(draftOf(inB).text).toBe("for b");
});

it("takes the text along when the user moves the open task", () => {
  const task = openQuickTask(projects);
  write(task, "move me");
  expect(pointQuickTask(task, project("b")).draftId).toBe(task.draftId);
  expect(draftOf(task)).toMatchObject({ text: "move me", project: { projectId: "b" } });
});
