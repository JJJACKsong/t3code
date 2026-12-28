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

export interface CreateTaskCallbacks {
  /** Called synchronously once this call acquires the in-flight lock, before awaiting the request. */
  readonly onStart?: () => void;
  /** Called once the request settles unless forget() cancelled it; survives unmount. */
  readonly onSettled?: (outcome: "created" | "failed" | "interrupted") => void;
}

/** Writes one line down as a task, on the board it is given. */
export function useCreateTask() {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);
  const inFlight = useRef(false);
  const mountedRef = useRef(true);
  const keepAliveRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep unmount cleanup safe for both local callers and draft-bound requests
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (!keepAliveRef.current) {
        attempt.current += 1;
        inFlight.current = false;
      }
    };
  }, []);
  return {
    submitting,
    error,
    clearError: () => {
      if (mountedRef.current) setError(null);
    },
    /** Lets go of a task that is on its way, which still arrives. */
    forget: () => {
      attempt.current += 1;
      inFlight.current = false;
      keepAliveRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
        setError(null);
      }
    },
    create: async (
      board: TaskboardEnvironmentOption,
      line: string,
      repo: string,
      callbacks?: CreateTaskCallbacks,
    ): Promise<"created" | "failed" | "interrupted" | "stale"> => {
      if (inFlight.current) return "stale";
      if (mountedRef.current) setError(null);
      const parsed = parseMobileQuickEntry(line, repo);
      if (!parsed.ok) {
        if (mountedRef.current) setError(gt`Task title cannot be empty`);
        callbacks?.onSettled?.("failed");
        return "failed";
      }
      const current = attempt.current + 1;
      attempt.current = current;
      inFlight.current = true;
      keepAliveRef.current = Boolean(callbacks?.onSettled);
      callbacks?.onStart?.();
      if (mountedRef.current) setSubmitting(true);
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
      keepAliveRef.current = false;
      const outcome: "created" | "failed" | "interrupted" =
        result._tag === "Success"
          ? "created"
          : isAtomCommandInterrupted(result)
            ? "interrupted"
            : "failed";
      if (mountedRef.current) {
        setSubmitting(false);
        if (result._tag !== "Success" && outcome === "failed") {
          setError(
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
              m(msg`Failed to create task`),
          );
        }
      }
      callbacks?.onSettled?.(outcome);
      return mountedRef.current ? outcome : "stale";
    },
  };
}
