import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { buildReviewParsedDiff, reviewTurnDiffsBySectionId } from "../features/review/reviewModel";
import { reviewTurnDiffText } from "@t3tools/client-runtime/state/thread-repositories";
import {
  clearReviewSources,
  lastReviewGitSectionsAtom,
  recordReviewGitSections,
  watchReviewSection,
  lastReviewTurnDiffsAtom,
  recordReviewTurnDiffAnswer,
} from "./reviewTurnDiffs";

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-1");

const answer = (
  registry: AtomRegistry.AtomRegistry,
  range: { fromTurnCount: number; toTurnCount: number; diff: string },
  ignoreWhitespace = false,
) =>
  recordReviewTurnDiffAnswer(
    { environmentId, input: { ignoreWhitespace } },
    { threadId, ...range },
    registry,
  );

const modified = (path: string, line: string) =>
  [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1,2 @@",
    " const before = 1;",
    `+${line}`,
    "",
  ].join("\n");

describe("reviewTurnDiffText", () => {
  it("names each repository's files from the thread's folder", () => {
    const text = reviewTurnDiffText({
      diff: "",
      repositories: [
        {
          name: "api",
          repositoryPath: "/work/api",
          relativePath: "api",
          diff: [
            modified("src/index.ts", "--- a/not-a-header"),
            "diff --git a/added.ts b/added.ts",
            "new file mode 100644",
            "index 0000000..2222222",
            "--- /dev/null",
            "+++ b/added.ts",
            "@@ -0,0 +1 @@",
            "+export {};",
            "diff --git a/old name.ts b/new name.ts",
            "similarity index 100%",
            "rename from old name.ts",
            "rename to new name.ts",
            "",
          ].join("\n"),
        },
        {
          name: "web",
          repositoryPath: "/elsewhere/web",
          relativePath: "../elsewhere/web",
          diff: `${modified("src/index.ts", "const web = 1;")}\n[truncated]`,
        },
      ],
    });

    expect(text).toContain("+--- a/not-a-header\n");
    expect(text).toContain("rename from api/old name.ts\nrename to api/new name.ts\n");
    expect(text.endsWith("\n\n[truncated]")).toBe(true);
    const complete = buildReviewParsedDiff(text.replace("[truncated]", ""), "unit-repositories");
    expect(complete.kind === "files" && complete.files.map((file) => file.path)).toEqual([
      "api/src/index.ts",
      "api/added.ts",
      "api/new name.ts",
      "../elsewhere/web/src/index.ts",
    ]);
    expect(
      complete.kind === "files" && complete.files[1]?.completePatchSource?.().newContents,
    ).toBe("export {};\n");
    expect(buildReviewParsedDiff(text, "unit-repositories-truncated")).toMatchObject({
      kind: "files",
      fileCount: 4,
      notice: expect.stringContaining("server size cap"),
    });
  });
});

describe("recordReviewTurnDiffAnswer", () => {
  it.effect(
    "shares the budget across turns and git, protects the selected turn and clears by environment",
    () =>
      Effect.gen(function* () {
        const registry = AtomRegistry.make();
        const turns = lastReviewTurnDiffsAtom(environmentId, threadId);
        const git = lastReviewGitSectionsAtom(environmentId, "/repo");
        const other = EnvironmentId.make("other");
        const text = "汉".repeat(6 * 1024 * 1024);
        const section = {
          kind: "working-tree",
          id: "work",
          title: "Work",
          baseRef: null,
          headRef: null,
          diff: text,
          diffHash: "hash",
          truncated: false,
        } as const;
        const stop = registry.mount(turns);
        yield* answer(registry, { fromTurnCount: 0, toTurnCount: 1, diff: text });
        yield* answer(registry, { fromTurnCount: 1, toTurnCount: 2, diff: text });
        const release = watchReviewSection(registry, environmentId, { threadId, turn: 1 });
        recordReviewGitSections(registry, environmentId, "/repo", [section]);
        expect(Object.keys(registry.get(turns))).toEqual(["1"]);
        expect(registry.get(git)).toHaveLength(1);
        yield* answer(registry, { fromTurnCount: 2, toTurnCount: 3, diff: text });
        expect(registry.get(git)).toHaveLength(0);
        release();
        yield* answer(registry, { fromTurnCount: 2, toTurnCount: 3, diff: text + text + "!" });
        expect(Object.keys(registry.get(turns))).toEqual(["1"]);
        recordReviewGitSections(registry, other, "/repo", [{ ...section, diff: "other" }]);
        recordReviewGitSections(registry, environmentId, "/repo", [{ ...section, diff: "here" }]);
        clearReviewSources(registry, environmentId);
        expect(registry.get(turns)).toEqual({});
        expect(registry.get(git)).toEqual([]);
        expect(registry.get(lastReviewGitSectionsAtom(other, "/repo"))).toHaveLength(1);
        clearReviewSources(registry);
        expect(registry.get(lastReviewGitSectionsAtom(other, "/repo"))).toEqual([]);
        stop();
        registry.dispose();
      }),
  );

  it.effect("protects a disconnected review from other environments until unmount", () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const turns = lastReviewTurnDiffsAtom(environmentId, threadId);
      const other = EnvironmentId.make("background");
      const fullBudget = "x".repeat(12 * 1024 * 1024);
      const backgroundAnswer = (turn: number) =>
        recordReviewTurnDiffAnswer(
          { environmentId: other, input: {} },
          { threadId, fromTurnCount: turn - 1, toTurnCount: turn, diff: fullBudget },
          registry,
        );

      yield* answer(registry, { fromTurnCount: 0, toTurnCount: 1, diff: "visible" });
      // A disconnected review has no live query, only the selected section's watch.
      const release = watchReviewSection(registry, environmentId, { threadId, turn: 1 });
      yield* backgroundAnswer(1);
      expect(registry.get(turns)[1]).toBe("visible");

      release();
      yield* backgroundAnswer(2);
      expect(registry.get(turns)).toEqual({});
      registry.dispose();
    }),
  );

  it.effect("keeps loaded turn diffs for review after their queries are gone", () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      yield* answer(registry, { fromTurnCount: 0, toTurnCount: 1, diff: "turn one" });
      yield* answer(registry, { fromTurnCount: 1, toTurnCount: 2, diff: "turn two" });

      // A disconnected sheet mounts no turn query; every loaded turn still has its diff.
      const cached = registry.get(lastReviewTurnDiffsAtom(environmentId, threadId));
      expect(
        reviewTurnDiffsBySectionId(
          [{ checkpointTurnCount: 1 }, { checkpointTurnCount: 2 }, { checkpointTurnCount: 3 }],
          cached,
        ),
      ).toEqual({ "turn:1": "turn one", "turn:2": "turn two", "turn:3": undefined });
      registry.dispose();
    }),
  );
});
