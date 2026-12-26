import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { useRetryEnvironment } from "../../features/connection/useRetryEnvironment";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import {
  useRemoteEnvironmentRuntime,
  useSavedRemoteConnection,
} from "../../state/use-remote-environment-registry";
import { EmptyState } from "../ui/EmptyState";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

function useReach(environmentId: EnvironmentId) {
  const gt = useGT();
  const reconnect = useRetryEnvironment();
  const machine = useSavedRemoteConnection(environmentId)?.environmentLabel ?? gt`Unknown machine`;
  const state = useRemoteEnvironmentRuntime(environmentId)?.connectionState;
  return {
    machine,
    connected: state === "connected",
    connecting: state === "connecting" || state === "reconnecting",
    reconnect: () => void reconnect(environmentId),
    label: gt({ context: "button, connects to a machine again" })`Reconnect`,
  };
}

/** Over a page whose machine is away: what is below is what was there before. */
export function OfflineBar(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { machine, connected, connecting, reconnect, label } = useReach(props.environmentId);
  if (connected) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        marginHorizontal: 16,
        marginBottom: 12,
        minHeight: 58,
        borderRadius: 22,
        paddingLeft: 18,
        paddingRight: 8,
        paddingVertical: 5,
        backgroundColor: colors.tertiary,
      }}
    >
      <PhoneText size={14} weight="semibold" color={colors.onTertiary} style={{ flex: 1 }}>
        {connecting
          ? gt`Connecting to ${{ machine }}. This is what was here before.`
          : gt`${{ machine }} can't be reached. This is what was here before.`}
      </PhoneText>
      {connecting ? null : (
        <PressMorph
          backgroundColor={themeColorWithAlpha(colors.onTertiary, 0.15)}
          radius={24}
          pressedRadius={14}
          onPress={reconnect}
          contentStyle={{ minHeight: 48, paddingHorizontal: 16 }}
        >
          <PhoneText size={14} weight="bold" inControl color={colors.onTertiary}>
            {label}
          </PhoneText>
        </PressMorph>
      )}
    </View>
  );
}

/** A page whose machine is away and that has nothing from before. */
export function OfflinePage(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { machine, reconnect, label } = useReach(props.environmentId);
  return (
    <EmptyState
      variant="plain"
      tone="error"
      title={gt`${{ machine }} can't be reached`}
      detail={gt`What is here shows up once it is connected.`}
      actionLabel={label}
      onAction={reconnect}
    />
  );
}
