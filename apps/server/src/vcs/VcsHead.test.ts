import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as GitVcsDriver from "./GitVcsDriver.ts";
import * as VcsProcess from "./VcsProcess.ts";
import * as ServerConfig from "../config.ts";

const layerGitContract = Layer.mergeAll(GitVcsDriver.layerVcs, GitVcsDriver.layer).pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-vcs-head-test-" })),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const runGit = (cwd: string, args: ReadonlyArray<string>) =>
  GitVcsDriver.GitVcsDriver.pipe(
    Effect.flatMap((driver) => driver.execute({ operation: "VcsHead.test", cwd, args })),
  );

it.effect(
  "reads HEAD on demand without requiring a clean worktree and returns null without commits",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-vcs-head-" });
      const driver = yield* GitVcsDriver.makeVcsDriver;
      assert.deepEqual(yield* driver.head({ cwd }), { commitSha: null });
      yield* runGit(cwd, ["init"]);
      assert.deepEqual(yield* driver.head({ cwd }), { commitSha: null });
      yield* runGit(cwd, [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
        "-m",
        "first",
      ]);
      const first = yield* driver.head({ cwd });
      assert.match(first.commitSha!, /^[0-9a-f]{40,64}$/);
      yield* fs.writeFileString(`${cwd}/dirty.txt`, "dirty");
      assert.deepEqual(yield* driver.head({ cwd }), first);
      yield* runGit(cwd, [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
        "-m",
        "second",
      ]);
      assert.notEqual((yield* driver.head({ cwd })).commitSha, first.commitSha);
      assert.deepEqual(yield* driver.head({ cwd: `${cwd}/missing` }), { commitSha: null });
    }).pipe(Effect.provide(layerGitContract), Effect.scoped),
);
