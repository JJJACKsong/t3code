import { useAtom, useAtomSet } from "@effect/atom-react";
import type { TaskboardEnvironmentOption } from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";

/** What is open on a board. The page above both layouts holds it, so unfolding the phone keeps it. */
export interface BoardVisit {
  readonly task: {
    readonly environmentId: EnvironmentId;
    /** The machine that reaches it, for a linked one. */
    readonly via?: EnvironmentId | undefined;
    readonly taskId: number;
    /** Opened to write down how it ended. */
    readonly closing?: boolean;
  } | null;
  /** The task the page was opened for has had its turn. */
  readonly arrived: boolean;
  readonly writing: boolean;
  readonly query: string;
}

export interface BoardVisitProps {
  readonly visit: BoardVisit;
  readonly onVisit: (change: Partial<BoardVisit>) => void;
}

export function useBoardVisit(): BoardVisitProps {
  const [visit, setVisit] = useState<BoardVisit>({
    task: null,
    arrived: false,
    writing: false,
    query: "",
  });
  return { visit, onVisit: (change) => setVisit((now) => ({ ...now, ...change })) };
}

export function visitedTask(board: TaskboardEnvironmentOption, taskId: number) {
  return {
    environmentId: board.environmentId,
    via: board.kind === "peer" ? board.hostEnvironmentId : undefined,
    taskId,
  };
}

export function isVisitedBoard(board: TaskboardEnvironmentOption, task: BoardVisit["task"]) {
  const here = visitedTask(board, 0);
  return task?.environmentId === here.environmentId && task.via === here.via;
}

export interface NewTaskDraft {
  readonly line: string;
  /** The machine it is for, which only the user changes. */
  readonly board: TaskboardEnvironmentOption | null;
  readonly repo: string;
}

export const EMPTY_TASK_DRAFT: NewTaskDraft = { line: "", board: null, repo: "" };

export const newTaskDraftAtom = Atom.make(EMPTY_TASK_DRAFT).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-taskboard:new-task-draft"),
);

export interface NewTaskSubmission {
  readonly id: number;
  readonly boardId: EnvironmentId;
  readonly line: string;
  readonly draftRepo: string;
}

/** Tracks an in-flight phone task creation across tab unmounts so its draft clears on completion. */
export const newTaskSubmissionAtom = Atom.make<NewTaskSubmission | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-taskboard:new-task-submission"),
);

export function matchesTaskDraft(
  draft: NewTaskDraft,
  submission: Pick<NewTaskSubmission, "boardId" | "line" | "draftRepo">,
): boolean {
  return (
    draft.line === submission.line &&
    (draft.board?.environmentId ?? null) === submission.boardId &&
    draft.repo === submission.draftRepo
  );
}

/** What was typed into the details of a task and not saved yet; what is missing was not touched. */
export interface TaskEdits {
  readonly title?: string | undefined;
  readonly nextStep?: string | undefined;
  readonly description?: string | undefined;
  readonly repo?: string | undefined;
  readonly parkReason?: string | undefined;
  readonly closeSummary?: string | undefined;
  readonly closePrUrl?: string | undefined;
  readonly closeCommit?: string | undefined;
  readonly message?: string | undefined;
  readonly messageKind?: "note" | "commit" | undefined;
  readonly messageSha?: string | undefined;
  readonly form?: "park" | "close" | "rework" | null | undefined;
  readonly reworkNote?: string | undefined;
  readonly pendingNoteRequestId?: string | undefined;
  readonly pendingCommitRequestId?: string | undefined;
  readonly pendingCloseRequestId?: string | undefined;
  readonly pendingReworkRequestId?: string | undefined;
}

const UNTOUCHED: TaskEdits = {};

/** One task at a time: its page is a window over everything else. */
const taskEditsAtom = Atom.make<{ readonly key: string; readonly edits: TaskEdits } | null>(
  null,
).pipe(Atom.keepAlive, Atom.withLabel("mobile-taskboard:task-edits"));

export function useTaskEdits(key: string) {
  const [kept, setKept] = useAtom(taskEditsAtom);
  return {
    edits: kept?.key === key ? kept.edits : UNTOUCHED,
    change: (next: TaskEdits | ((now: TaskEdits) => TaskEdits)) =>
      setKept((latest) => {
        const now = latest?.key === key ? latest.edits : UNTOUCHED;
        return { key, edits: { ...now, ...(typeof next === "function" ? next(now) : next) } };
      }),
  };
}

/** Leaving the details of a task on purpose drops what was typed there. */
export function useForgetTaskEdits() {
  const setKept = useAtomSet(taskEditsAtom);
  return () => setKept(null);
}
