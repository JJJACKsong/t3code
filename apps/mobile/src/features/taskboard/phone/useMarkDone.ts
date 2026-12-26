import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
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
  const [notice, setNotice] = useState<TaskNotice | null>(null);
  const underWay = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the clock of the last notice stops with the page
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (next: TaskNotice | null) => {
    clearTimeout(timer.current);
    setNotice(next);
    if (next) timer.current = setTimeout(() => setNotice(null), UNDO_MS);
  };
  const mark = (key: string, value: Mark | null) =>
    setMarks((all) => {
      const next = new Map(all);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });

  /** Sends one change of a task and shows it as `done` from now on. Null when it did not get there. */
  const send = async <Input extends object, E>(
    { board, key }: TaskboardRow,
    done: boolean,
    command: AtomCommand<
      { readonly environmentId: typeof board.environmentId; readonly input: Input },
      TaskboardDetail,
      E
    >,
    input: Input,
  ): Promise<string | null> => {
    if (underWay.current.has(key)) return null;
    underWay.current.add(key);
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
      mark(key, { done, at });
      doneHaptic();
      return at;
    }
    mark(key, null);
    errorHaptic();
    show({
      failed: true,
      message: isAtomCommandInterrupted(result)
        ? gt`The connection dropped. Check whether the task changed.`
        : (errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg`Task update failed`)),
    });
    return null;
  };

  const undo = async () => {
    const closed = notice?.closed;
    if (!closed) return;
    const { at, row } = closed;
    if ((props.latest(row.key)?.updatedAt ?? at) > at) {
      show({ message: gt`This task went on since, so it stays as it is now.` });
      return;
    }
    show(null);
    await send(row, false, taskboardEnvironment.update, undoMarkDone(row.task));
  };

  return {
    notice,
    undo,
    dismissNotice: () => show(null),
    isDone: ({ key, task }: TaskboardRow) => {
      const made = marks.get(key);
      return made && (made.at === null || task.updatedAt < made.at)
        ? made.done
        : task.status === "done";
    },
    toggle: async (row: TaskboardRow) => {
      const { task } = row;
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
