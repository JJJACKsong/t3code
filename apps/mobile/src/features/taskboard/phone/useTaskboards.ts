import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  mergeTaskboardEnvironmentOptions,
  type TaskboardEnvironmentOption,
} from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TaskboardSnapshot } from "@t3tools/contracts/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { useContext, useEffect, useState } from "react";

import { useEnvironments } from "../../../state/environments";
import { environmentShell } from "../../../state/shell";
import { taskboardEnvironment, useTaskboardPeerHosts } from "../../../state/taskboard";
import type { StripEnvironment } from "../../home/phone/EnvironmentStrip";
import { taskboardAnswered, taskboardRoute, type ReachedBoard } from "../taskboard-mobile";

type BoardResult = AsyncResult.AsyncResult<TaskboardSnapshot, unknown>;
type BoardKey = readonly [EnvironmentId, targetEnvironmentId: EnvironmentId | null];

const REFRESH_TIMEOUT_MS = 10_000;

const boardAtom = ([environmentId, targetEnvironmentId]: BoardKey) =>
  targetEnvironmentId === null
    ? taskboardEnvironment.snapshot(environmentId)
    : taskboardEnvironment.list({ environmentId, input: { targetEnvironmentId } });

const boardKey = (board: TaskboardEnvironmentOption): BoardKey => {
  const { environmentId, target } = taskboardRoute(board);
  return [environmentId, target.targetEnvironmentId ?? null];
};

const NO_BOARD = Atom.make<BoardResult>(AsyncResult.initial());

/** What one board holds, also while the page shows others; null until it was heard of. */
export function useBoardSnapshot(board: TaskboardEnvironmentOption | null) {
  const result: BoardResult = useAtomValue(board === null ? NO_BOARD : boardAtom(boardKey(board)));
  return AsyncResult.getOrElse(result, () => null);
}

const boardResultsAtom = Atom.family((key: string) => {
  const boards = (JSON.parse(key) as ReadonlyArray<BoardKey>).map(boardAtom);
  return Atom.make((get): ReadonlyArray<BoardResult> => boards.map((board) => get(board))).pipe(
    Atom.withLabel("mobile-taskboard:phone-boards"),
  );
});

/** The machines whose list of threads is known in full, joined into one string. */
const heardThreadsAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    (JSON.parse(key) as ReadonlyArray<EnvironmentId>)
      .filter((id) => get(environmentShell.stateValueAtom(id)).status === "live")
      .join("\0"),
  ).pipe(Atom.withLabel("mobile-taskboard:heard-threads")),
);

export interface Taskboard extends ReachedBoard {
  /** The user's own machine that has to be connected for this board; null when all it takes is. */
  readonly away: EnvironmentId | null;
  readonly result: BoardResult;
  /** What the board held when it was last heard of; null when it never was. */
  readonly snapshot: TaskboardSnapshot | null;
}

/**
 * The boards of one machine, or of all of the user's own. Machines that those only link to can be
 * chosen as well, and one of the user's own that is away is read through such a link.
 */
export function useTaskboards(
  own: ReadonlyArray<StripEnvironment>,
  selected: EnvironmentId | null,
) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const { environments, isReady } = useEnvironments();
  const { peerHosts, peerListsLoading } = useTaskboardPeerHosts();
  const phases = new Map(environments.map((item) => [item.environmentId, item.connection.phase]));
  const isUsable = (environmentId: EnvironmentId) =>
    ["connected", "connecting", "reconnecting"].includes(phases.get(environmentId) ?? "");
  const linked = new Set(
    peerHosts.flatMap(({ links }) => links.map(({ environmentId }) => environmentId)),
  );
  const options = mergeTaskboardEnvironmentOptions({
    directEnvironments: own.filter(
      ({ environmentId }) => isUsable(environmentId) || !linked.has(environmentId),
    ),
    peerHosts,
  });
  const ownIds = new Set(own.map(({ environmentId }) => environmentId));
  const isOffline = (board: TaskboardEnvironmentOption) =>
    board.kind === "peer"
      ? board.linkStatus !== "reachable" || phases.get(board.hostEnvironmentId) !== "connected"
      : phases.get(board.environmentId) !== "connected";
  const strip: ReadonlyArray<StripEnvironment> = [
    ...own,
    ...options.flatMap((board) =>
      ownIds.has(board.environmentId)
        ? []
        : [
            {
              environmentId: board.environmentId,
              label: gt`${{ label: board.label }} (Linked)`,
              offline: isOffline(board),
            },
          ],
    ),
  ];
  const known = selected === null || strip.some((item) => item.environmentId === selected);
  const environmentId = known ? selected : null;
  const shown = options.filter((board) =>
    environmentId === null
      ? ownIds.has(board.environmentId)
      : board.environmentId === environmentId,
  );
  const keys = shown.map(boardKey);
  const results = useAtomValue(boardResultsAtom(JSON.stringify(keys)));
  const boards = shown.map((board, index): Taskboard => {
    const result = results[index]!;
    const { environmentId } = taskboardRoute(board);
    return {
      board,
      offline: isOffline(board),
      away: phases.get(environmentId) === "connected" ? null : environmentId,
      result,
      snapshot: AsyncResult.getOrElse(result, () => null),
    };
  });

  const heardThreads = useAtomValue(
    heardThreadsAtom(
      JSON.stringify(
        shown.flatMap(({ kind, environmentId }) => (kind === "direct" ? [environmentId] : [])),
      ),
    ),
  );

  const [asked, setAsked] = useState<ReadonlyMap<EnvironmentId, BoardResult> | null>(null);
  const isRefreshing =
    asked !== null &&
    boards.some(({ board, result }) => {
      const before = asked.get(board.environmentId);
      return before !== undefined && !taskboardAnswered(before, result);
    });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a machine that never answers must not leave the native spinner turning
  useEffect(() => {
    if (asked === null) return;
    const timer = setTimeout(() => setAsked(null), REFRESH_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [asked]);

  return {
    environmentId,
    strip,
    boards,
    /** The boards of every machine, chosen or not. */
    reached: options.map((board): ReachedBoard => ({ board, offline: isOffline(board) })),
    /** No further machine is still being looked for. */
    isSettled: isReady && !peerListsLoading,
    heardThreads: new Set(heardThreads.split("\0")),
    /** The chosen machine may yet turn up behind another one. */
    isLoading:
      !isReady ||
      (!known && peerListsLoading) ||
      (boards.length > 0 &&
        boards.every(({ result, offline }) => result._tag === "Initial" && !offline)),
    isRefreshing,
    refresh: () => {
      setAsked(new Map(boards.map(({ board, result }) => [board.environmentId, result])));
      for (const key of keys) registry.refresh(boardAtom(key));
    },
  };
}
