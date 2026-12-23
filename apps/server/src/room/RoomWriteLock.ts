// oxlint-disable effecttsgo/node-builtin-import -- pure synchronous workspace path normalization for local write lock arbitration
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { EnvironmentId, RoomId, RoomSeatId, ThreadId } from "@t3tools/contracts";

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

export function canonicalizeWorkspacePath(rawPath: string): string {
  const resolved = NodePath.resolve(rawPath);
  let canonical = resolved;
  try {
    canonical = NodeFS.realpathSync(resolved);
  } catch {
    // Path may not exist yet in unit tests; fall back to resolved absolute path.
  }
  return canonical.replace(/[\\/]+$/, "") || canonical;
}

export function normalizeWriteScopePath(rawScope: string | null | undefined): string | null {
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
): boolean {
  const normA = normalizeWriteScopePath(a);
  const normB = normalizeWriteScopePath(b);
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
  readonly clear: () => void;
}

export function makeLocalWriteLockArbitrator(): LocalWriteLockArbitrator {
  const holdersBySeat = new Map<RoomSeatId, LocalWriteLockHolder>();

  return {
    findConflict: (input) => {
      const canonical = canonicalizeWorkspacePath(input.workspacePath);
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
          holder.canonicalWorkspacePath === canonical &&
          writeScopesOverlap(holder.scopePath, input.scopePath)
        ) {
          conflict = holder;
          break;
        }
      }
      for (const seatId of stale) {
        holdersBySeat.delete(seatId);
      }
      return conflict;
    },
    acquire: (input) => {
      const canonical = canonicalizeWorkspacePath(input.workspacePath);
      holdersBySeat.set(input.seatId, {
        environmentId: input.environmentId,
        canonicalWorkspacePath: canonical,
        scopePath: normalizeWriteScopePath(input.scopePath),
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
    clear: () => {
      holdersBySeat.clear();
    },
  };
}

/** Shared cross-room write lock arbitrator for the local server host process. */
export const sharedLocalWriteLockArbitrator = makeLocalWriteLockArbitrator();
