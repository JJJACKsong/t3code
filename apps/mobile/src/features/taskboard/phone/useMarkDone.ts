import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardDetail, TaskboardTask } from "@t3tools/contracts/taskboard";
import { msg, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useRef, useState } from "react";

import { doneHaptic, errorHaptic } from "../../../components/phone/phoneTheme";
import { taskboardEnvironment } from "../../../state/taskboard";
import {
  markDoneInput,
  taskboardRoute,
  undoMarkDone,
  type TaskboardRow,
} from "../taskboard-mobile";

const UNDO_MS = 4_000;

export interface TaskNotice {
  readonly message: string;
  readonly failed?: boolean;
  /** The task as it was before it was marked done, and when its machine wrote that down. */
  readonly closed?: { readonly row: TaskboardRow; readonly at: string };
}

/** What a tap on a task's shape made of it, until its board shows the same. */
interface Mark {
  readonly done: boolean;
  /** When its machine wrote it down; null while it has not. */
  readonly at: string | null;
  /** The row that was marked done, which is what taking it back restores. */
  readonly row?: TaskboardRow;
}

/**
 * Marks tasks done and takes that back, without a question either way. A linked machine keeps what
 * a close wrote down even once it is taken back, so there the user closes the task themselves.
 */
export function useMarkDone(props: {
  /** What a task's board shows of it now. */
  readonly latest: (key: string) => TaskboardTask | undefined;
  readonly onClose: (row: TaskboardRow) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [marks, setMarks] = useState<ReadonlyMap<string, Mark>>(new Map());
  const marksRef = useRef<ReadonlyMap<string, Mark>>(marks);
  const [notice, setNotice] = useState<TaskNotice | null>(null);
  const underWay = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the clock of the last notice stops with the page
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const show = (next: TaskNotice | null) => {
    if (!mountedRef.current) return;
    clearTimeout(timer.current);
    setNotice(next);
    if (next) timer.current = setTimeout(() => setNotice(null), UNDO_MS);
  };
  const mark = (key: string, value: Mark | null) => {
    const next = new Map(marksRef.current);
    if (value) next.set(key, value);
    else next.delete(key);
    marksRef.current = next;
    if (mountedRef.current) setMarks(next);
  };

  /** Sends one change of a task and shows it as `done` from now on. Null when it did not get there. */
  const send = async <Input extends object, E>(
    row: TaskboardRow,
    done: boolean,
    command: AtomCommand<
      { readonly environmentId: EnvironmentId; readonly input: Input },
      TaskboardDetail,
      E
    >,
    input: Input,
  ): Promise<string | null> => {
    const { board, key } = row;
    if (underWay.current.has(key)) return null;
    underWay.current.add(key);
    const before = marksRef.current.get(key) ?? null;
    mark(key, { done, at: null });
    const { environmentId, target } = taskboardRoute(board);
    const result = await runAtomCommand(
      registry,
      command,
      {
        environmentId,
        input: { ...input, ...target, actor: "user", envId: board.environmentId },
      },
      { label: command.label, reportFailure: false, reportDefect: true },
    );
    underWay.current.delete(key);
    if (result._tag === "Success") {
      const at = result.value.task.updatedAt;
      mark(key, { done, at, ...(done ? { row } : {}) });
      if (mountedRef.current) doneHaptic();
      return at;
    }
    mark(key, before);
    if (!mountedRef.current) return null;
    errorHaptic();
    show({
      failed: true,
      message: isAtomCommandInterrupted(result)
        ? gt`The connection dropped. Check whether the task changed.`
        : (errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg`Task update failed`)),
    });
    return null;
  };

  /** The mark on a task that its board does not show yet. */
  const unseen = ({ key, task }: TaskboardRow): Mark | undefined => {
    const made = marks.get(key);
    return made && (made.at === null || task.updatedAt < made.at) ? made : undefined;
  };

  const takeBack = async (row: TaskboardRow, at: string) => {
    const latest = props.latest(row.key);
    if (!latest || latest.updatedAt > at) {
      show({ message: gt`This task went on since, so it stays as it is now.` });
      return;
    }
    show(null);
    await send(row, false, taskboardEnvironment.update, undoMarkDone(row.task));
  };

  return {
    notice,
    undo: async () => {
      if (notice?.closed) await takeBack(notice.closed.row, notice.closed.at);
    },
    dismissNotice: () => show(null),
    isDone: (row: TaskboardRow) => unseen(row)?.done ?? row.task.status === "done",
    toggle: async (row: TaskboardRow) => {
      const { task } = row;
      // Until the board shows the last tap, `task` is what was there before it.
      const made = unseen(row);
      if (made?.done) {
        if (made.row && made.at !== null) await takeBack(made.row, made.at);
        return;
      }
      if (made && task.status === "done") return;
      if (task.status === "done") {
        const input = { id: task.id, status: "todo" as const };
        if ((await send(row, false, taskboardEnvironment.reopen, input)) !== null)
          show({ message: gt`Back under not started` });
        return;
      }
      if (row.board.kind === "peer") {
        props.onClose(row);
        return;
      }
      const input = markDoneInput(task, gt`Marked done on the phone`);
      const at = await send(row, true, taskboardEnvironment.close, input);
      if (at !== null) {
        show({
          message: gt({ context: "a task was just marked as finished" })`Done`,
          closed: { row, at },
        });
      }
    },
  };
}
