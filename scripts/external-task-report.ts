#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";

const fields = {
  receipt: Argument.String("receipt"),
  status: Argument.Literals("status", [
    "running",
    "blocked",
    "completed",
    "failed",
    "cancelled",
  ] as const),
  message: Argument.String("message").pipe(
    Argument.withSchema(Schema.String.check(Schema.isMaxLength(4096), Schema.isPattern(/\S/))),
  ),
  model: Argument.String("confirmed-model").pipe(
    Argument.withSchema(
      Schema.String.check(
        Schema.isMaxLength(128),
        Schema.isPattern(/\S/),
        Schema.isPattern(/^[^\p{Cc}]+$/u),
      ),
    ),
    Argument.optional,
  ),
};
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const report = Effect.fn("report")(function* (input: {
  receipt: string;
  status: string;
  message: string;
  model: Option.Option<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (
    !path.isAbsolute(input.receipt) ||
    !/^[0-9a-f]{64}\.[0-9a-f-]{36}$/.test(path.basename(input.receipt))
  )
    return yield* Effect.fail("Expected the receiptPath returned by external_task");
  const id = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const target = input.receipt + "." + (yield* Clock.currentTimeMillis) + "-" + id + ".json";
  const body = yield* encode({
    status: input.status,
    message: input.message,
    executedModel: Option.getOrUndefined(input.model)?.trim(),
  });
  yield* fs.writeFileString(target + ".tmp", body, { flag: "wx", mode: 0o600 });
  yield* fs.rename(target + ".tmp", target);
  yield* Console.log("Queued local receipt");
});
if (import.meta.main) {
  Command.run(Command.make("external-task-report", fields, report), { version: "0.0.0" }).pipe(
    Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    NodeRuntime.runMain,
  );
}
