import { createReviewSourceCache } from "@t3tools/client-runtime/review-diff-reuse";
import type {
  ReviewDiffPreviewSource,
  ReviewDiffPreviewSourceKind,
} from "@t3tools/contracts/review";
import { reviewTurnDiffText } from "@t3tools/client-runtime/state/thread-repositories";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationGetTurnDiffResult } from "@t3tools/contracts/checkpointDiff";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

type GitSources = ReadonlyArray<ReviewDiffPreviewSource>;
const turnGroup = (environmentId: EnvironmentId, threadId: ThreadId) =>
  JSON.stringify(["turn", environmentId, threadId]);
const gitGroup = (environmentId: EnvironmentId, cwd: string) =>
  JSON.stringify(["git", environmentId, cwd]);

const sourcesAtom = Atom.make((get) => {
  const registry = get.registry;
  return createReviewSourceCache<string | GitSources>(24 * 1024 * 1024, (group) => {
    registry.refresh(sectionFamily(group));
  });
}).pipe(Atom.keepAlive);

const sectionFamily = Atom.family((group: string) =>
  Atom.make((get): ReadonlyMap<string, string | GitSources> | undefined => {
    const values = get(sourcesAtom).read(group);
    return values && new Map(values);
  }),
);

const lastTurnDiffsFamily = Atom.family((group: string) =>
  Atom.make((get) => {
    const turns: Record<number, string> = {};
    for (const [key, value] of get(sectionFamily(group)) ?? []) {
      if (typeof value === "string") turns[Number(key)] = value;
    }
    return turns;
  }),
);

const lastGitSectionsFamily = Atom.family((group: string) =>
  Atom.make((get) => {
    const sources: ReviewDiffPreviewSource[] = [];
    for (const value of get(sectionFamily(group))?.values() ?? []) {
      if (typeof value !== "string") sources.push(...value);
    }
    return sources;
  }),
);

export function lastReviewTurnDiffsAtom(environmentId: EnvironmentId, threadId: ThreadId) {
  return lastTurnDiffsFamily(turnGroup(environmentId, threadId));
}

export function lastReviewGitSectionsAtom(environmentId: EnvironmentId, cwd: string) {
  return lastGitSectionsFamily(gitGroup(environmentId, cwd));
}

export function watchReviewSection(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  target: { threadId: ThreadId; turn: number } | { cwd: string; kind: ReviewDiffPreviewSourceKind },
) {
  const cache = registry.get(sourcesAtom);
  return "turn" in target
    ? cache.watch(turnGroup(environmentId, target.threadId), String(target.turn))
    : cache.watch(gitGroup(environmentId, target.cwd), target.kind);
}

export function clearReviewSources(
  registry: AtomRegistry.AtomRegistry,
  environmentId?: EnvironmentId,
) {
  registry.get(sourcesAtom).clear(environmentId);
}

export function recordReviewGitSections(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  cwd: string,
  sources: GitSources,
  kind?: ReviewDiffPreviewSourceKind,
) {
  const cache = registry.get(sourcesAtom);
  for (const name of kind ? [kind] : ["working-tree", "branch-range", "commit"]) {
    const matching = sources.filter((source) => source.kind === name);
    cache.write(
      environmentId,
      gitGroup(environmentId, cwd),
      name,
      matching.length ? matching : null,
      matching.reduce((sum, source) => sum + source.diff.length, 0),
    );
  }
}

export const recordReviewTurnDiffAnswer = (
  target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly ignoreWhitespace?: boolean };
  },
  value: OrchestrationGetTurnDiffResult,
  registry: AtomRegistry.AtomRegistry,
) =>
  Effect.sync(() => {
    // Review shows one turn with whitespace changes; other ranges and whitespace-ignoring
    // reads are not what a review section displays.
    if (target.input.ignoreWhitespace === true || value.fromTurnCount !== value.toTurnCount - 1) {
      return;
    }
    const diff = reviewTurnDiffText(value);
    registry
      .get(sourcesAtom)
      .write(
        target.environmentId,
        turnGroup(target.environmentId, value.threadId),
        String(value.toTurnCount),
        diff,
        diff.length,
      );
  });
