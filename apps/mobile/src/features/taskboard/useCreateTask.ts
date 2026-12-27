import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  parseMobileQuickEntry,
  type TaskboardEnvironmentOption,
} from "@t3tools/client-runtime/taskboard";
import { msg, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useRef, useState } from "react";

import { taskboardEnvironment } from "../../state/taskboard";
import { taskboardRoute } from "./taskboard-mobile";

/** Writes one line down as a task, on the board it is given. */
export function useCreateTask() {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);
  const inFlight = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an answer that comes after the board closed must not reach it
  useEffect(
    () => () => {
      attempt.current += 1;
      inFlight.current = false;
    },
    [],
  );
  return {
    submitting,
    error,
    clearError: () => setError(null),
    /** Lets go of a task that is on its way, which still arrives. */
    forget: () => {
      attempt.current += 1;
      inFlight.current = false;
      setSubmitting(false);
      setError(null);
    },
    create: async (
      board: TaskboardEnvironmentOption,
      line: string,
      repo: string,
    ): Promise<"created" | "failed" | "interrupted" | "stale"> => {
      if (inFlight.current) return "stale";
      setError(null);
      const parsed = parseMobileQuickEntry(line, repo);
      if (!parsed.ok) {
        setError(gt`Task title cannot be empty`);
        return "failed";
      }
      const current = attempt.current + 1;
      attempt.current = current;
      inFlight.current = true;
      setSubmitting(true);
      const { environmentId, target } = taskboardRoute(board);
      const result = await runAtomCommand(
        registry,
        taskboardEnvironment.create,
        {
          environmentId,
          input: {
            ...target,
            title: parsed.title,
            ...(parsed.repo ? { repo: parsed.repo } : {}),
            status: "todo",
            actor: "user",
            envId: board.environmentId,
          },
        },
        { label: "taskboard:quick-create", reportFailure: false, reportDefect: true },
      );
      if (current !== attempt.current) return "stale";
      inFlight.current = false;
      setSubmitting(false);
      if (result._tag === "Success") return "created";
      if (isAtomCommandInterrupted(result)) return "interrupted";
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg`Failed to create task`),
      );
      return "failed";
    },
  };
}
