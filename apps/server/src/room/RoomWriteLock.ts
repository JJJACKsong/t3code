// oxlint-disable effecttsgo/node-builtin-import -- pure synchronous workspace path normalization for local write lock arbitration
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RoomId, RoomSeatId } from "@t3tools/contracts/room";

export interface LocalWriteLockHolder {
  readonly environmentId: EnvironmentId;
  readonly canonicalWorkspacePath: string;
  readonly scopePath: string | null;
  readonly roomId: RoomId;
  readonly seatId: RoomSeatId;
  readonly threadId: ThreadId;
  readonly runId: string | null;
  readonly acquiredAtMs: number;
}

export interface LocalWriteLockWaiter<T = unknown> {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly workspacePath: string;
  readonly canonicalWorkspacePath: string;
  readonly scopePath: string | null;
  readonly roomId: RoomId;
  readonly seatId: RoomSeatId;
  readonly threadId: ThreadId;
  readonly enqueuedAtMs: number;
  readonly payload: T;
}

function canonicalizeWorkspacePath(rawPath: string): string {
  const resolved = NodePath.resolve(rawPath);
  let canonical = resolved;
  try {
    canonical = NodeFS.realpathSync(resolved);
  } catch {
    // Path may not exist yet in unit tests; fall back to resolved absolute path.
  }
  return canonical.replace(/[\\/]+$/, "") || canonical;
}

/**
 * Resolves a write scope relative to `workspacePath` (handling absolute paths like `/repo/src`,
 * relative paths like `src`, and symlinks). Any unresolvable or escaping scope conservatively
 * widens to `null` (full-repo exclusive lock).
 */
export function canonicalizeWriteScopePath(
  workspacePath: string,
  rawScope: string | null | undefined,
): string | null {
  if (rawScope == null) return null;
  const trimmed = rawScope.trim();
  if (trimmed.length === 0 || trimmed === "." || trimmed === "./") return null;

  const canonicalRoot = canonicalizeWorkspacePath(workspacePath);
  const candidate = NodePath.isAbsolute(trimmed)
    ? NodePath.resolve(trimmed)
    : NodePath.resolve(canonicalRoot, trimmed);
  let canonicalTarget = candidate;
  try {
    canonicalTarget = NodeFS.realpathSync(candidate);
  } catch {
    // Target subpath may not exist yet (e.g. directory about to be created); keep resolved path.
  }

  const relative = NodePath.relative(canonicalRoot, canonicalTarget);
  if (relative.length === 0 || relative === ".") return null;
  if (relative.startsWith("..") || NodePath.isAbsolute(relative)) {
    return null;
  }
  const normalized = relative.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (normalized.length === 0 || normalized === "." || normalized.startsWith("..")) {
    return null;
  }
  return normalized;
}

function normalizeWriteScopePath(rawScope: string | null | undefined): string | null {
  if (rawScope == null) return null;
  const trimmed = rawScope.trim().replace(/\\/g, "/");
  if (trimmed.length === 0 || trimmed === "." || trimmed === "./") return null;
  const normalized = NodePath.posix
    .normalize(trimmed)
    .replace(/^\.\//, "")
    .replace(/^\/+|\/+$/g, "");
  if (normalized.length === 0 || normalized === "." || normalized.startsWith("..")) {
    return null;
  }
  return normalized;
}

export function writeScopesOverlap(
  a: string | null | undefined,
  b: string | null | undefined,
  workspacePath?: string,
): boolean {
  const normA =
    workspacePath !== undefined
      ? canonicalizeWriteScopePath(workspacePath, a)
      : normalizeWriteScopePath(a);
  const normB =
    workspacePath !== undefined
      ? canonicalizeWriteScopePath(workspacePath, b)
      : normalizeWriteScopePath(b);
  if (normA === null || normB === null) return true;
  return normA === normB || normA.startsWith(`${normB}/`) || normB.startsWith(`${normA}/`);
}

export interface LocalWriteLockArbitrator {
  readonly findConflict: (input: {
    readonly environmentId: EnvironmentId;
    readonly workspacePath: string;
    readonly scopePath?: string | null | undefined;
    readonly seatId: RoomSeatId;
    readonly isHolderLive?: (holder: LocalWriteLockHolder) => boolean;
  }) => LocalWriteLockHolder | null;
  readonly tryAcquire: (input: {
    readonly environmentId: EnvironmentId;
    readonly workspacePath: string;
    readonly scopePath?: string | null | undefined;
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly threadId: ThreadId;
    readonly runId: string | null;
    readonly nowMs: number;
    readonly isHolderLive?: (holder: LocalWriteLockHolder) => boolean;
  }) =>
    | { readonly acquired: true; readonly holder: LocalWriteLockHolder }
    | { readonly acquired: false; readonly conflict: LocalWriteLockHolder };
  readonly acquire: (input: {
    readonly environmentId: EnvironmentId;
    readonly workspacePath: string;
    readonly scopePath?: string | null | undefined;
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly threadId: ThreadId;
    readonly runId: string | null;
    readonly nowMs: number;
  }) => void;
  readonly bindRunId: (seatId: RoomSeatId, runId: string) => void;
  readonly releaseBySeat: (seatId: RoomSeatId) => void;
  readonly releaseByRunId: (runId: string) => void;
  readonly listHolders: () => ReadonlyArray<LocalWriteLockHolder>;
  readonly enqueueWaiter: <T>(input: {
    readonly id: string;
    readonly environmentId: EnvironmentId;
    readonly workspacePath: string;
    readonly scopePath?: string | null | undefined;
    readonly roomId: RoomId;
    readonly seatId: RoomSeatId;
    readonly threadId: ThreadId;
    readonly nowMs: number;
    readonly payload: T;
  }) => LocalWriteLockWaiter<T>;
  readonly listWaiters: () => ReadonlyArray<LocalWriteLockWaiter>;
  readonly takeNextRunnableWaiter: (input?: {
    readonly isHolderLive?: (holder: LocalWriteLockHolder) => boolean;
  }) => LocalWriteLockWaiter | null;
  readonly removeWaiter: (id: string) => boolean;
  readonly removeWaitersForRoom: (roomId: RoomId) => ReadonlyArray<LocalWriteLockWaiter>;
  readonly removeWaitersForSeat: (seatId: RoomSeatId) => ReadonlyArray<LocalWriteLockWaiter>;
  readonly clear: () => void;
}

function makeLocalWriteLockArbitrator(): LocalWriteLockArbitrator {
  const holdersBySeat = new Map<RoomSeatId, LocalWriteLockHolder>();
  const waiters: LocalWriteLockWaiter[] = [];

  const findConflictInternal = (input: {
    readonly environmentId: EnvironmentId;
    readonly canonicalWorkspacePath: string;
    readonly canonicalScopePath: string | null;
    readonly seatId: RoomSeatId;
    readonly isHolderLive?: (holder: LocalWriteLockHolder) => boolean;
  }): LocalWriteLockHolder | null => {
    const stale: RoomSeatId[] = [];
    let conflict: LocalWriteLockHolder | null = null;
    for (const [holderSeatId, holder] of holdersBySeat) {
      if (holderSeatId === input.seatId) continue;
      if (input.isHolderLive !== undefined && !input.isHolderLive(holder)) {
        stale.push(holderSeatId);
        continue;
      }
      if (
        holder.environmentId === input.environmentId &&
        holder.canonicalWorkspacePath === input.canonicalWorkspacePath &&
        writeScopesOverlap(holder.scopePath, input.canonicalScopePath)
      ) {
        conflict = holder;
        break;
      }
    }
    for (const seatId of stale) {
      holdersBySeat.delete(seatId);
    }
    return conflict;
  };

  return {
    findConflict: (input) => {
      const canonicalWorkspacePath = canonicalizeWorkspacePath(input.workspacePath);
      const canonicalScopePath = canonicalizeWriteScopePath(input.workspacePath, input.scopePath);
      return findConflictInternal({
        environmentId: input.environmentId,
        canonicalWorkspacePath,
        canonicalScopePath,
        seatId: input.seatId,
        ...(input.isHolderLive === undefined ? {} : { isHolderLive: input.isHolderLive }),
      });
    },
    tryAcquire: (input) => {
      const canonicalWorkspacePath = canonicalizeWorkspacePath(input.workspacePath);
      const canonicalScopePath = canonicalizeWriteScopePath(input.workspacePath, input.scopePath);
      const conflict = findConflictInternal({
        environmentId: input.environmentId,
        canonicalWorkspacePath,
        canonicalScopePath,
        seatId: input.seatId,
        ...(input.isHolderLive === undefined ? {} : { isHolderLive: input.isHolderLive }),
      });
      if (conflict !== null) {
        return { acquired: false as const, conflict };
      }
      const holder: LocalWriteLockHolder = {
        environmentId: input.environmentId,
        canonicalWorkspacePath,
        scopePath: canonicalScopePath,
        roomId: input.roomId,
        seatId: input.seatId,
        threadId: input.threadId,
        runId: input.runId,
        acquiredAtMs: input.nowMs,
      };
      holdersBySeat.set(input.seatId, holder);
      return { acquired: true as const, holder };
    },
    acquire: (input) => {
      const canonicalWorkspacePath = canonicalizeWorkspacePath(input.workspacePath);
      const canonicalScopePath = canonicalizeWriteScopePath(input.workspacePath, input.scopePath);
      holdersBySeat.set(input.seatId, {
        environmentId: input.environmentId,
        canonicalWorkspacePath,
        scopePath: canonicalScopePath,
        roomId: input.roomId,
        seatId: input.seatId,
        threadId: input.threadId,
        runId: input.runId,
        acquiredAtMs: input.nowMs,
      });
    },
    bindRunId: (seatId, runId) => {
      const holder = holdersBySeat.get(seatId);
      if (holder !== undefined) {
        holdersBySeat.set(seatId, { ...holder, runId });
      }
    },
    releaseBySeat: (seatId) => {
      holdersBySeat.delete(seatId);
    },
    releaseByRunId: (runId) => {
      for (const [seatId, holder] of holdersBySeat) {
        if (holder.runId === runId) {
          holdersBySeat.delete(seatId);
        }
      }
    },
    listHolders: () => [...holdersBySeat.values()],
    enqueueWaiter: (input) => {
      const waiter: LocalWriteLockWaiter<typeof input.payload> = {
        id: input.id,
        environmentId: input.environmentId,
        workspacePath: input.workspacePath,
        canonicalWorkspacePath: canonicalizeWorkspacePath(input.workspacePath),
        scopePath: canonicalizeWriteScopePath(input.workspacePath, input.scopePath),
        roomId: input.roomId,
        seatId: input.seatId,
        threadId: input.threadId,
        enqueuedAtMs: input.nowMs,
        payload: input.payload,
      };
      waiters.push(waiter);
      return waiter;
    },
    listWaiters: () => [...waiters],
    takeNextRunnableWaiter: (input) => {
      for (let i = 0; i < waiters.length; i += 1) {
        const waiter = waiters[i]!;
        const conflict = findConflictInternal({
          environmentId: waiter.environmentId,
          canonicalWorkspacePath: waiter.canonicalWorkspacePath,
          canonicalScopePath: waiter.scopePath,
          seatId: waiter.seatId,
          ...(input?.isHolderLive === undefined ? {} : { isHolderLive: input.isHolderLive }),
        });
        if (conflict === null) {
          waiters.splice(i, 1);
          return waiter;
        }
      }
      return null;
    },
    removeWaiter: (id) => {
      const index = waiters.findIndex((w) => w.id === id);
      if (index < 0) return false;
      waiters.splice(index, 1);
      return true;
    },
    removeWaitersForRoom: (roomId) => {
      const removed: LocalWriteLockWaiter[] = [];
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (waiters[i]!.roomId === roomId) {
          removed.unshift(waiters[i]!);
          waiters.splice(i, 1);
        }
      }
      return removed;
    },
    removeWaitersForSeat: (seatId) => {
      const removed: LocalWriteLockWaiter[] = [];
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (waiters[i]!.seatId === seatId) {
          removed.unshift(waiters[i]!);
          waiters.splice(i, 1);
        }
      }
      return removed;
    },
    clear: () => {
      holdersBySeat.clear();
      waiters.length = 0;
    },
  };
}

/** Shared cross-room write lock arbitrator for the local server host process. */
export const sharedLocalWriteLockArbitrator = makeLocalWriteLockArbitrator();
