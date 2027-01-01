// oxlint-disable effecttsgo/node-builtin-import -- receipts require O_NOFOLLOW, O_NONBLOCK and descriptor-based size checks.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { CommandId, type NodeId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { ExternalTaskReport } from "@t3tools/contracts/orchestrationV2";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const receiptIO = <T>(operation: () => Promise<T>) =>
  Effect.tryPromise({ try: operation, catch: () => ({ _tag: "LocalReceiptIOError" as const }) });
export const registrationId = (key: string) => CommandId.make("external:register:" + key);
export const receiptTaskId = (key: string) =>
  derive.delegatedTaskNode({ commandId: registrationId(key) });
export const receiptKey = (thread: ThreadId, source: string, sourceId: string) =>
  Effect.promise(async () => {
    const bytes = new TextEncoder().encode(
      [thread, source, sourceId].map(encodeURIComponent).join(":"),
    );
    return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
  });
const directory = (stateDir: string) => NodePath.join(stateDir, "external-receipts");
const privateDirectory = async (dir: string) => {
  const info = await NodeFSP.lstat(dir);
  if (
    !info.isDirectory() ||
    (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))
  )
    throw new Error("Unsafe receipt directory");
};
export const prepareReceipt = (stateDir: string, key: string, id: string) =>
  receiptIO(async () => {
    const dir = directory(stateDir);
    await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
    await privateDirectory(dir);
    return NodePath.join(dir, key + "." + id);
  });

const Receipt = Schema.Struct({
  status: Schema.Literals(["running", "blocked", "completed", "failed", "cancelled"]),
  message: Schema.String.check(Schema.isMaxLength(4096), Schema.isPattern(/\S/)),
  executedModel: ExternalTaskReport.fields.executedModel,
});
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Receipt), {
  onExcessProperty: "error",
});

export function reportCommand(
  parentThreadId: ThreadId,
  taskId: NodeId,
  key: string,
  eventId: string,
  receipt: typeof Receipt.Type,
) {
  const { status, message, executedModel } = receipt;
  const progress = status === "running" || status === "blocked";
  return {
    type: "external_task.report" as const,
    parentThreadId,
    taskId,
    commandId: CommandId.make(
      progress ? "external:update:" + key + ":" + eventId : "external:finish:" + key,
    ),
    status: status === "blocked" ? ("waiting" as const) : status,
    result: status === "completed" ? "[External result pending acceptance] " + message : message,
    executedModel,
  };
}

// Only the server-created path identifies the owner. The body carries no routing fields.
const eventName = /^([0-9a-f]{64})\.([0-9a-f-]{36})\.(\d{13}-[0-9a-f-]{36})\.json$/;
const readReceipt = async (file: string) => {
  if (!(await NodeFSP.lstat(file)).isFile()) return;
  const fd = await NodeFSP.open(
    file,
    NodeFSP.constants.O_RDONLY | NodeFSP.constants.O_NOFOLLOW | NodeFSP.constants.O_NONBLOCK,
  );
  try {
    const info = await fd.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size > 32768 ||
      (process.getuid && info.uid !== process.getuid())
    )
      return;
    const bytes = Buffer.alloc(info.size);
    const read = await fd.read(bytes, 0, bytes.length, 0);
    if (read.bytesRead !== info.size) return;
    const parsed = decode(bytes.toString("utf8"));
    return parsed._tag === "Some" ? parsed.value : undefined;
  } finally {
    await fd.close();
  }
};

export const collect = Effect.fn("ExternalReceipts.collect")(function* <E, R>(
  stateDir: string,
  deliver: (
    taskId: NodeId,
    id: string,
    key: string,
    eventId: string,
    data: typeof Receipt.Type,
  ) => Effect.Effect<boolean, E, R>,
) {
  const dir = directory(stateDir);
  const names = yield* receiptIO(async () => {
    try {
      await privateDirectory(dir);
      return await NodeFSP.readdir(dir);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
      throw error;
    }
  });
  for (const name of names
    .filter((n) => eventName.test(n))
    .sort()
    .slice(0, 128)) {
    const [, key, id, eventId] = eventName.exec(name)!;
    const file = NodePath.join(dir, name);
    yield* Effect.gen(function* () {
      const data = yield* receiptIO(() => readReceipt(file));
      const accepted = data && (yield* deliver(receiptTaskId(key!), id!, key!, eventId!, data));
      yield* receiptIO(() =>
        accepted ? NodeFSP.unlink(file) : NodeFSP.rename(file, file + ".rejected"),
      );
    }).pipe(
      Effect.catch(() =>
        Effect.logWarning("External receipt processing failed; retrying on next tick"),
      ),
    );
  }
});
