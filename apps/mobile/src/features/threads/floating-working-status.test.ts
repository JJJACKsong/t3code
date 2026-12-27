import { expect, it } from "vite-plus/test";

import { connectionFloatingStatus } from "./floating-working-status";

it("offers to reconnect to a machine that does not come back by itself", () => {
  const status = (
    connectionState: "connected" | "reconnecting" | "connecting",
    retriesInVain: boolean,
  ) =>
    connectionFloatingStatus({
      connectionError: "socket closed",
      connectionState,
      environmentLabel: "Studio",
      retriesInVain,
      onReconnect: () => {},
    });
  const away = { kind: "connection", label: "Studio is not connected" };
  expect(status("reconnecting", false)).toBeNull();
  expect(status("reconnecting", true)).toMatchObject(away);
  expect(status("connecting", true)).toMatchObject(away);
  expect(status("connected", true)).toBeNull();
});
