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

const store = vi.hoisted(() => ({
  registry: null as never,
  drafts: null as never,
  sending: null as never,
}));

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
vi.mock("../../../state/new-task-sends", async () => {
  const { Atom: A } = await import("effect/reactivity");
  store.sending = A.keepAlive(A.make<ReadonlySet<string>>(new Set<string>())) as never;
  return {
    newTaskSendingAtom: A.family((draftKey: string) =>
      A.make((get) => get(sendingAtom()).has(draftKey)),
    ),
  };
});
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
const sendingAtom = () => store.sending as Atom.Writable<ReadonlySet<string>>;
const all = () => registry().get(draftsAtom());
const put = (id: string, draft: Draft) => registry().set(draftsAtom(), { ...all(), [id]: draft });
const project = (id: string, machine = "mac") =>
  ({
    environmentId: EnvironmentId.make(machine),
    id: ProjectId.make(id),
  }) as EnvironmentProject;
const projects = [project("a"), project("b")];
const draftOf = ({ draftId }: QuickTask) => all()[draftId!]!;
const write = (task: QuickTask, text: string) => put(task.draftId!, { ...draftOf(task), text });

beforeEach(() => {
  registry().set(draftsAtom(), {});
  registry().set(sendingAtom(), new Set());
});

it("opens a project's own draft and leaves what was written for another one alone", () => {
  const inA = openQuickTask(projects, null);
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
  expect(openQuickTask(projects, null).draftId).toBe(inB.draftId);

  // Sending empties the draft; the next one starts where the last task went.
  registry().set(draftsAtom(), {});
  expect(draftOf(openQuickTask(projects, null))).toMatchObject({ project: { projectId: "a" } });
});

it("goes back to the draft written to last, not to one that was only looked at", () => {
  const inA = openQuickTaskIn(project("a"));
  write(inA, "for a");
  const inB = openQuickTaskIn(project("b"));
  write(inB, "for b");
  openQuickTaskIn(project("a"));
  expect(openQuickTask(projects, null).draftId).toBe(inB.draftId);

  // Moved to the project of the other one, both stay and the one written to last is opened.
  pointQuickTask(inA, project("b"));
  expect(openQuickTaskIn(project("b")).draftId).toBe(inB.draftId);
  write(inA, "for b instead");
  expect(openQuickTaskIn(project("b")).draftId).toBe(inA.draftId);
  expect(draftOf(inB).text).toBe("for b");
});

it("takes the text along when the user moves the open task", () => {
  const task = openQuickTask(projects, null);
  write(task, "move me");
  expect(pointQuickTask(task, project("b")).draftId).toBe(task.draftId);
  expect(draftOf(task)).toMatchObject({ text: "move me", project: { projectId: "b" } });
});

it("starts nowhere rather than on another machine than the one on screen", () => {
  const mini = EnvironmentId.make("mini");
  const everywhere = [...projects, project("a", "mini")];
  // The last used project is on the Mac.
  expect(openQuickTask(everywhere, mini).draftId).toBeNull();
  expect(draftOf(openQuickTask(everywhere, EnvironmentId.make("mac")))).toMatchObject({
    project: { environmentId: "mac", projectId: "a" },
  });

  const onMini = openQuickTaskIn(project("a", "mini"));
  write(onMini, "for the mini");
  const onMac = openQuickTaskIn(project("b"));
  write(onMac, "for the mac, written later");
  expect(openQuickTask(everywhere, mini).draftId).toBe(onMini.draftId);
  expect(openQuickTask(everywhere, null).draftId).toBe(onMac.draftId);
});

it("never reuses a draft that is currently sending when reopening the quick-task sheet", () => {
  const taskA = openQuickTaskIn(project("a"));
  write(taskA, "task A in flight");
  registry().set(sendingAtom(), new Set([taskA.draftId!]));

  const reopened = openQuickTask(projects, null);
  const inSameProject = openQuickTaskIn(project("a"));
  expect(reopened.draftId).not.toBe(taskA.draftId);
  expect(inSameProject.draftId).not.toBe(taskA.draftId);
  write(inSameProject, "task B");

  // Completing A clears only A's draft; B keeps its project and text.
  const nextDrafts = { ...all() };
  delete nextDrafts[taskA.draftId!];
  registry().set(draftsAtom(), nextDrafts);
  registry().set(sendingAtom(), new Set());
  expect(draftOf(inSameProject)).toMatchObject({ text: "task B", project: { projectId: "a" } });
});
