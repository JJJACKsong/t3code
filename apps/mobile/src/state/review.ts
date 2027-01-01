import { createReviewEnvironmentAtoms } from "@t3tools/client-runtime/state/review";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";
import { recordReviewGitSections } from "./reviewTurnDiffs";

export { lastReviewGitSectionsAtom } from "./reviewTurnDiffs";

export const reviewEnvironment = createReviewEnvironmentAtoms(connectionAtomRuntime, {
  diffIdleTtlMs: 0,
  onDiffPreviewAnswer: (target, value, registry) =>
    Effect.sync(() =>
      recordReviewGitSections(
        registry,
        target.environmentId,
        target.input.cwd,
        value.sources,
        target.input.sourceKind,
      ),
    ),
});
