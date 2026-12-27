import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";

import { OfflineBar } from "../../../components/phone/OfflineBar";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../../components/ui/EmptyState";
import { environmentPresentations } from "../../../state/presentation";
import type { EnvironmentUsageStatus } from "../../../state/usage";

/** The machines whose numbers are missing or from before. */
export function PhoneAway(props: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly limits: boolean;
}) {
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const away = props.environments.filter((environment) => !environment.isConnected);
  if (away.length === 0) return null;
  return (
    <View style={{ marginHorizontal: -16, marginBottom: -14 }}>
      {away.map(({ environmentId, summary }) => (
        <OfflineBar
          key={environmentId}
          environmentId={environmentId}
          missing={
            props.limits
              ? !providers.get(environmentId)?.some((provider) => provider.usageLimits)
              : summary === null
          }
        />
      ))}
    </View>
  );
}

/** In place of the numbers, while there are none. */
export function PhoneNoUsage(props: {
  readonly pending: boolean;
  /** Some machine is set up at all. */
  readonly connected: boolean;
  readonly environments: readonly EnvironmentUsageStatus[];
  /** Set when only the filter hides them. */
  readonly onShowAll: (() => void) | undefined;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const refused = props.environments.filter(
    (environment) => environment.isConnected && environment.error !== null,
  );
  if (props.pending) {
    return (
      <Animated.View
        entering={FadeIn.delay(300).duration(150).reduceMotion(ReduceMotion.System)}
        accessibilityLiveRegion="polite"
        style={{ alignItems: "center", gap: 14, paddingVertical: 48 }}
      >
        <AppActivityIndicator colorClassName="accent-icon" />
        <PhoneText size={14} color={colors.textMuted} style={{ textAlign: "center" }}>
          {gt`Scanning provider transcripts…`}
        </PhoneText>
      </Animated.View>
    );
  }
  if (props.environments.length === 0 || props.onShowAll) {
    return (
      <EmptyState
        variant="plain"
        icon="chart.bar.xaxis"
        title={gt({ context: "empty usage page" })`Nothing to count`}
        detail={
          props.onShowAll
            ? gt`No activity matches these filters.`
            : props.connected
              ? gt`Select an environment to see usage.`
              : gt`Connect an environment to see usage.`
        }
        {...(props.onShowAll
          ? { actionLabel: gt`Show all providers`, onAction: props.onShowAll }
          : {})}
      />
    );
  }
  // A machine that is away already says so above.
  if (refused.length === 0) return null;
  return (
    <EmptyState
      variant="plain"
      tone="error"
      title={gt`Usage can't be shown`}
      detail={refused
        .map(({ error, label }) => (props.environments.length > 1 ? `${label}: ${error}` : error))
        .join("\n")}
    />
  );
}
