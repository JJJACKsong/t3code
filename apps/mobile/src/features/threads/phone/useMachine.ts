import { useAtomValue } from "@effect/atom-react";
import { homeEnvironmentLink } from "@t3tools/client-runtime/home-overview";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";

import { unconfirmedEnvironmentAtom } from "../../../state/threads";
import {
  useRemoteEnvironmentRuntime,
  useSavedRemoteConnection,
} from "../../../state/use-remote-environment-registry";

/** The machine a request is answered on, and whether it can be reached. */
export function useMachine(environmentId: EnvironmentId) {
  const gt = useGT();
  const machine = useSavedRemoteConnection(environmentId)?.environmentLabel ?? gt`Unknown machine`;
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const state = runtime?.connectionState;
  const unconfirmed = useAtomValue(unconfirmedEnvironmentAtom(environmentId));
  const link = homeEnvironmentLink({
    connected: state === "connected",
    connecting: state === "connecting" || state === "reconnecting",
    failed: (runtime?.connectionError ?? null) !== null,
    current: !unconfirmed,
  });
  return { environmentId, machine, link };
}
