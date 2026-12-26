import { MACHINE_SNAPSHOT_ROUTE } from "@t3tools/contracts/machineMonitor";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import { LINK_EXPIRES_AT_HEADER } from "../mcp/McpInvocationContext.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { MachineMonitor } from "./MachineMonitor.ts";

export const layer = Layer.unwrap(
  Effect.map(MachineMonitor, (service) =>
    HttpRouter.add(
      "GET",
      MACHINE_SNAPSHOT_ROUTE,
      Effect.gen(function* () {
        const req = yield* HttpServerRequest.HttpServerRequest;
        const settings = yield* ServerSettingsService;
        if (
          req.headers.origin !== undefined ||
          settings.managedPolicy?.limits?.linkedEnvironments === false ||
          req.url.includes("?")
        )
          return HttpServerResponse.empty({ status: 403 });
        const auth = yield* EnvironmentAuth;
        const client = yield* auth.authenticateMcpClient(req).pipe(Effect.option);
        if (client._tag === "None") return HttpServerResponse.empty({ status: 401 });
        if (!client.value.peerLink) return HttpServerResponse.empty({ status: 403 });

        const expires = client.value.linkExpiresAt;
        return HttpServerResponse.jsonUnsafe(yield* service.snapshot, {
          headers: {
            "cache-control": "no-store",
            ...(expires ? { [LINK_EXPIRES_AT_HEADER]: DateTime.formatIso(expires) } : {}),
          },
        });
      }),
    ),
  ),
);
