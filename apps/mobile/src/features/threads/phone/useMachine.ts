import { useAtomValue } from "@effect/atom-react";
import type { HomeEnvironmentLink } from "@t3tools/client-runtime/home-overview";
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
  const state = useRemoteEnvironmentRuntime(environmentId)?.connectionState;
  const unconfirmed = useAtomValue(unconfirmedEnvironmentAtom(environmentId));
  const link: HomeEnvironmentLink =
    state === "connected"
      ? unconfirmed
        ? "syncing"
        : "live"
      : state === "connecting" || state === "reconnecting"
        ? "syncing"
        : "offline";
  return { environmentId, machine, link };
}
