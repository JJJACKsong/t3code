import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MACHINE_SNAPSHOT_ROUTE,
  MachineSnapshot,
  type MachineResult,
} from "@t3tools/contracts/machineMonitor";
import * as ByteSize from "effect/ByteSize";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import { LINK_EXPIRES_AT_HEADER } from "../mcp/McpInvocationContext.ts";
import { PeerLinks } from "../peer/PeerLinks.ts";

export class MachineMonitorRelay extends Context.Service<
  MachineMonitorRelay,
  {
    readonly snapshot: (id: EnvironmentId) => Effect.Effect<MachineResult>;
  }
>()("t3/machineMonitor/MachineMonitorRelay") {}
const decode = Schema.decodeUnknownEffect(MachineSnapshot);
// Keep stalled retries out of the lanes used by new peers and recently responsive peers.
export const makeRelayScheduler = Effect.fn("MachineMonitorRelay.makeScheduler")(function* () {
  const online = yield* Semaphore.make(2);
  const cold = yield* Semaphore.make(3);
  const retries = yield* Semaphore.make(1);
  const state = new Map<EnvironmentId, boolean>();
  return Effect.fn("MachineMonitorRelay.schedule")(function* (
    id: EnvironmentId,
    read: Effect.Effect<MachineResult>,
  ) {
    const known = state.get(id);
    const gate = known === undefined ? cold : known ? online : retries;
    const result = yield* read.pipe(
      Effect.timeout(known === undefined ? "3 seconds" : "8 seconds"),
      gate.withPermits(1),
      Effect.timeout("9 seconds"),
      Effect.orElseSucceed(() => ({ status: "offline" }) as const),
    );
    if (state.size >= 256 && !state.has(id)) {
      const oldest = state.keys().next();
      if (!oldest.done) state.delete(oldest.value);
    }
    state.set(id, result.status === "online");
    return result;
  });
});

const make = Effect.gen(function* () {
  const links = yield* PeerLinks;
  const client = yield* HttpClient.HttpClient;
  const schedule = yield* makeRelayScheduler();
  const read = Effect.fn("MachineMonitorRelay.read")(function* (id: EnvironmentId) {
    const peer = yield* links.resolve(id);
    if (!peer.capabilities.machineMonitor) return { status: "unsupported" } as const;
    const response = yield* HttpClient.withScope(client).execute(
      HttpClientRequest.get(peer.url + MACHINE_SNAPSHOT_ROUTE).pipe(
        HttpClientRequest.setHeaders({ authorization: "Bearer " + peer.token }),
      ),
    );
    if (response.status === 401 || response.status === 403) return { status: "forbidden" } as const;
    if (response.status === 404) return { status: "unsupported" } as const;
    if (response.status !== 200) return { status: "offline" } as const;
    const snapshot = yield* response.json.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(128 * 1024)),
      Effect.flatMap(decode),
    );
    const current = yield* links.get(id);
    if (
      snapshot.environmentId !== id ||
      Option.isNone(current) ||
      !DateTime.Equivalence(current.value.linkedAt, peer.link.linkedAt)
    )
      return { status: "forbidden" } as const;
    const expires = Option.flatMap(
      Option.fromNullishOr(response.headers[LINK_EXPIRES_AT_HEADER]),
      DateTime.make,
    );
    if (Option.isSome(expires) && DateTime.isGreaterThan(expires.value, peer.link.expiresAt))
      yield* links.recordExpiry(id, expires.value);
    return { status: "online", snapshot } as const;
  });
  return MachineMonitorRelay.of({
    snapshot: Effect.fn("MachineMonitorRelay.snapshot")((id: EnvironmentId) =>
      schedule(
        id,
        read(id).pipe(
          Effect.scoped,
          Effect.catch((error): Effect.Effect<MachineResult> =>
            Effect.succeed({
              status:
                error._tag === "PeerLinkError"
                  ? error.reason === "expired"
                    ? "expired"
                    : error.reason === "incompatible"
                      ? "unsupported"
                      : error.reason === "disabled" || error.reason === "unknown_link"
                        ? "forbidden"
                        : "offline"
                  : "offline",
            }),
          ),
        ),
      ),
    ),
  });
});
export const layer = Layer.effect(MachineMonitorRelay, make);
