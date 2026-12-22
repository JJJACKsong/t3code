import {
  isThreadWorking,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  getThreadSortTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { SidebarProjectSortOrder } from "@t3tools/contracts/settings";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { Project } from "../../types";

const HYBRID_FOLDER_EXPANSION_PREFIX = "hybrid-folder:";
const HYBRID_ENVIRONMENT_WHEEL_THRESHOLD = 36;
const HYBRID_ENVIRONMENT_WHEEL_COOLDOWN_MS = 180;
const HYBRID_ENVIRONMENT_WHEEL_GESTURE_END_MS = 140;
const HYBRID_ENVIRONMENT_WHEEL_REACCELERATE_RATIO = 1.5;
const HYBRID_ENVIRONMENT_WHEEL_IDLE_RESET_MS = 250;

export function hybridProjectFolderExpansionKey(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): string {
  return `${HYBRID_FOLDER_EXPANSION_PREFIX}${environmentId}:${projectId}`;
}

export function shouldShowThreadEnvironmentLabel(
  activeEnvironmentScopeId: EnvironmentId | null,
  totalEnvironmentsCount: number,
): boolean {
  return activeEnvironmentScopeId === null && totalEnvironmentsCount >= 2;
}

export function stepEnvironmentScope(
  currentId: EnvironmentId | null,
  environmentIds: ReadonlyArray<EnvironmentId>,
  direction: 1 | -1,
): EnvironmentId | null | undefined {
  const uniqueIds: EnvironmentId[] = [];
  const seen = new Set<EnvironmentId>();
  for (const id of environmentIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
  }
  if (uniqueIds.length < 2) return undefined;

  const cycle: ReadonlyArray<EnvironmentId | null> = [null, ...uniqueIds];
  const matchedIndex = currentId === null ? 0 : cycle.indexOf(currentId);
  const currentIndex = matchedIndex === -1 ? 0 : matchedIndex;
  const nextIndex = (currentIndex + direction + cycle.length) % cycle.length;
  return cycle[nextIndex];
}

export interface WheelEnvironmentSwitchState {
  readonly accum: number;
  readonly lastStepAt: number;
  readonly lastEventAt: number;
  readonly lockedDirection: 1 | -1 | 0;
  readonly lastAbsDelta: number;
}

export const INITIAL_WHEEL_ENVIRONMENT_SWITCH_STATE: WheelEnvironmentSwitchState = {
  accum: 0,
  lastStepAt: Number.NEGATIVE_INFINITY,
  lastEventAt: Number.NEGATIVE_INFINITY,
  lockedDirection: 0,
  lastAbsDelta: 0,
};

export function consumeEnvironmentWheelDelta(
  state: WheelEnvironmentSwitchState,
  input: {
    readonly deltaX: number;
    readonly deltaY: number;
    readonly now: number;
    readonly threshold?: number;
    readonly cooldownMs?: number;
    readonly resetIdleMs?: number;
    readonly gestureEndMs?: number;
  },
): {
  readonly nextState: WheelEnvironmentSwitchState;
  readonly direction: 1 | -1 | 0;
} {
  const threshold = input.threshold ?? HYBRID_ENVIRONMENT_WHEEL_THRESHOLD;
  const cooldownMs = input.cooldownMs ?? HYBRID_ENVIRONMENT_WHEEL_COOLDOWN_MS;
  const resetIdleMs = input.resetIdleMs ?? HYBRID_ENVIRONMENT_WHEEL_IDLE_RESET_MS;
  const gestureEndMs = input.gestureEndMs ?? HYBRID_ENVIRONMENT_WHEEL_GESTURE_END_MS;
  const delta = Math.abs(input.deltaX) >= Math.abs(input.deltaY) ? input.deltaX : input.deltaY;
  const absDelta = Math.abs(delta);
  const eventDirection: 1 | -1 | 0 = delta > 0 ? 1 : delta < 0 ? -1 : 0;

  let lockedDirection = state.lockedDirection;
  if (lockedDirection !== 0) {
    const gestureEnded = input.now - state.lastEventAt >= gestureEndMs;
    if (gestureEnded) {
      lockedDirection = 0;
    } else if (eventDirection === 0 || eventDirection === lockedDirection) {
      const pastCooldown = input.now - state.lastStepAt >= cooldownMs;
      const reaccelerated =
        pastCooldown &&
        eventDirection !== 0 &&
        state.lastAbsDelta > 0 &&
        absDelta > state.lastAbsDelta * HYBRID_ENVIRONMENT_WHEEL_REACCELERATE_RATIO &&
        absDelta >= threshold * 0.5;
      if (!reaccelerated) {
        return {
          nextState: {
            accum: 0,
            lastStepAt: state.lastStepAt,
            lastEventAt: input.now,
            lockedDirection,
            lastAbsDelta: delta === 0 ? state.lastAbsDelta : absDelta,
          },
          direction: 0,
        };
      }
      lockedDirection = 0;
    } else {
      // Opposite scroll breaks the same-direction inertial lock.
      lockedDirection = 0;
    }
  }

  if (input.now - state.lastStepAt < cooldownMs) {
    return {
      nextState: {
        accum: 0,
        lastStepAt: state.lastStepAt,
        lastEventAt: input.now,
        lockedDirection:
          eventDirection !== 0 && eventDirection === state.lockedDirection
            ? state.lockedDirection
            : 0,
        lastAbsDelta: delta === 0 ? state.lastAbsDelta : absDelta,
      },
      direction: 0,
    };
  }

  if (delta === 0) {
    const expired = input.now - state.lastEventAt > resetIdleMs;
    return {
      nextState: expired
        ? {
            accum: 0,
            lastStepAt: state.lastStepAt,
            lastEventAt: input.now,
            lockedDirection,
            lastAbsDelta: 0,
          }
        : { ...state, lastEventAt: input.now, lockedDirection },
      direction: 0,
    };
  }

  let baseAccum = input.now - state.lastEventAt > resetIdleMs ? 0 : state.accum;
  if (baseAccum !== 0 && Math.sign(baseAccum) !== Math.sign(delta)) {
    baseAccum = 0;
  }

  const nextAccum = baseAccum + delta;
  if (Math.abs(nextAccum) >= threshold) {
    const direction: 1 | -1 = nextAccum > 0 ? 1 : -1;
    return {
      nextState: {
        accum: 0,
        lastStepAt: input.now,
        lastEventAt: input.now,
        lockedDirection: direction,
        lastAbsDelta: absDelta,
      },
      direction,
    };
  }

  return {
    nextState: {
      accum: nextAccum,
      lastStepAt: state.lastStepAt,
      lastEventAt: input.now,
      lockedDirection,
      lastAbsDelta: absDelta,
    },
    direction: 0,
  };
}

export interface HybridProjectFolder {
  readonly project: Project;
  readonly group: SidebarProjectSnapshot;
  readonly expansionKey: string;
  readonly environmentLabel: string | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly latestActivityMs: number;
  readonly pinned: boolean;
}

export function buildHybridProjectFolders(input: {
  readonly projects: ReadonlyArray<Project>;
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  readonly isScratch: (project: Project) => boolean;
  readonly sortOrder?: SidebarProjectSortOrder;
}): HybridProjectFolder[] {
  const threadsByProjectKey = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of input.activeThreads) {
    const key = `${thread.environmentId}:${thread.projectId}`;
    const list = threadsByProjectKey.get(key);
    if (list) list.push(thread);
    else threadsByProjectKey.set(key, [thread]);
  }

  const timestampMode = input.sortOrder === "created_at" ? "created_at" : "updated_at";
  const folders: HybridProjectFolder[] = [];

  for (const project of input.projects) {
    if (input.isScratch(project)) continue;
    const key = `${project.environmentId}:${project.id}`;
    const threads = threadsByProjectKey.get(key) ?? [];
    const pinned = project.pinnedAt != null;
    const archived = project.archivedAt != null;
    if (archived && threads.length === 0) continue;
    if (!pinned && threads.length === 0) continue;

    const environmentLabel = input.environmentLabelById.get(project.environmentId) ?? null;
    const latestActivityMs =
      threads.length > 0
        ? threads.reduce(
            (latest, thread) => Math.max(latest, getThreadSortTimestamp(thread, timestampMode)),
            Number.NEGATIVE_INFINITY,
          )
        : (toSortableTimestamp(project.updatedAt ?? project.createdAt) ?? Number.NEGATIVE_INFINITY);

    const physicalProjectKey = `${project.environmentId}:${project.id}`;
    const group: SidebarProjectSnapshot = {
      ...project,
      projectKey: physicalProjectKey,
      displayName: project.title,
      groupedProjectCount: 1,
      environmentPresence: "local-only",
      allRemoteMembersAreDesktopLocal: false,
      allRemoteMembersAreWsl: false,
      memberProjects: [
        {
          ...project,
          physicalProjectKey,
          environmentLabel,
        },
      ],
      memberProjectRefs: [{ environmentId: project.environmentId, projectId: project.id }],
      remoteEnvironmentLabels: environmentLabel ? [environmentLabel] : [],
      pinned,
      archived,
    };

    folders.push({
      project,
      group,
      expansionKey: hybridProjectFolderExpansionKey(project.environmentId, project.id),
      environmentLabel,
      threads,
      latestActivityMs,
      pinned,
    });
  }

  return folders.toSorted((left, right) => {
    const byPinned = Number(right.pinned) - Number(left.pinned);
    if (byPinned !== 0) return byPinned;
    if (right.latestActivityMs !== left.latestActivityMs) {
      return right.latestActivityMs > left.latestActivityMs ? 1 : -1;
    }
    return (
      left.project.title.localeCompare(right.project.title) ||
      (left.environmentLabel ?? "").localeCompare(right.environmentLabel ?? "") ||
      left.project.id.localeCompare(right.project.id)
    );
  });
}

export function isHybridInProgressThread(thread: EnvironmentThreadShell): boolean {
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest === "approval" ||
    thread.pendingSubagentRequest === "user_input" ||
    (thread.pendingGuestMessageCount ?? 0) > 0 ||
    thread.remoteWorking ||
    thread.runtime?.status === "preparing" ||
    thread.runtime?.status === "starting" ||
    thread.runtime?.status === "queued" ||
    thread.runtime?.status === "running" ||
    thread.runtime?.status === "waiting"
  ) {
    return true;
  }
  return isThreadWorking(thread);
}

export function partitionHybridActiveThreads(input: {
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly workingThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pinnedThreads?: ReadonlyArray<EnvironmentThreadShell>;
}): {
  readonly inProgressThreads: readonly EnvironmentThreadShell[];
  readonly recentActiveThreads: readonly EnvironmentThreadShell[];
} {
  const pinnedKeys = new Set(
    (input.pinnedThreads ?? []).map((thread) => `${thread.environmentId}:${thread.id}`),
  );
  const inProgressByKey = new Map<string, EnvironmentThreadShell>();

  for (const thread of input.workingThreads) {
    const key = `${thread.environmentId}:${thread.id}`;
    if (pinnedKeys.has(key) || inProgressByKey.has(key)) continue;
    inProgressByKey.set(key, thread);
  }
  for (const thread of input.activeThreads) {
    const key = `${thread.environmentId}:${thread.id}`;
    if (pinnedKeys.has(key) || inProgressByKey.has(key)) continue;
    if (isHybridInProgressThread(thread)) {
      inProgressByKey.set(key, thread);
    }
  }

  const inProgressThreads = sortWorkingThreadsBySend([...inProgressByKey.values()]);
  const recentActiveThreads = input.activeThreads.filter(
    (thread) => !inProgressByKey.has(`${thread.environmentId}:${thread.id}`),
  );

  return {
    inProgressThreads,
    recentActiveThreads,
  };
}
