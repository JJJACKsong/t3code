import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { nativeLanguageName } from "@t3tools/client-runtime/locales";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";

import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { LetterShape } from "../../../components/phone/WorkspaceIcon";
import { ListRow } from "../../../components/ui/ListRow";
import { useLanguagePreference } from "../../../i18n/I18nProvider";
import { SUPPORTED_LOCALES } from "../../../i18n/locales";
import { environmentPresentations } from "../../../state/presentation";
import type { ConnectedEnvironmentSummary } from "../../../state/remote-runtime-types";
import { serverEnvironment } from "../../../state/server";
import { connectionStatusLabel } from "../../connection/environmentStatusText";
import { useAppearancePreferences } from "../appearance/AppearancePreferencesProvider";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSwitchRow } from "../components/SettingsSwitchRow";
import { openSettings } from "../settings-navigation";
import { useSettingsEnvironmentFilter } from "../settings-environment-filter";
import { useDeviceNotificationSettings } from "../useDeviceNotificationSettings";

/** A machine and how it stands; its page has the rest. */
export function MachineRow(props: { readonly environment: ConnectedEnvironmentSummary }) {
  const { environment } = props;
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const navigation = useNavigation();
  const version = useAtomValue(serverEnvironment.configValueAtom(environment.environmentId))
    ?.environment.serverVersion;
  const outdated =
    useAtomValue(environmentPresentations.presentationAtom(environment.environmentId))?.entry
      .serverUpdateRequired === true;
  const status = connectionStatusLabel(environment, m);
  const connected = environment.isEnabled && environment.connectionState === "connected";
  return (
    <ListRow
      leading={
        <LetterShape
          shapeKey={environment.environmentId}
          title={environment.environmentLabel}
          size={38}
        />
      }
      label={environment.environmentLabel}
      description={
        connected && version
          ? gt`${{ status }}, version ${{ version }}`
          : (status ?? gt({ context: "how a machine stands" })`Connected`)
      }
      accessory={
        outdated ? (
          <PhoneText
            size={13}
            weight="bold"
            inControl
            color={colors.onTertiary}
            style={{
              backgroundColor: colors.tertiary,
              borderRadius: 12,
              overflow: "hidden",
              paddingHorizontal: 10,
              paddingVertical: 4,
            }}
          >
            {gt({ context: "verb, install an update" })`Update`}
          </PhoneText>
        ) : null
      }
      onPress={() =>
        openSettings(navigation, "SettingsEnvironmentDetail", {
          environmentId: environment.environmentId,
        })
      }
    />
  );
}

export const machineRowId = (environmentId: EnvironmentId) => `machine:${environmentId}`;

export function AppearanceRow() {
  const gt = useGT();
  const { systemColorsActive, themeAppearance } = useAppearancePreferences();
  const shade =
    themeAppearance === "dark"
      ? gt({ context: "how the app looks now" })`Dark`
      : gt({ context: "how the app looks now" })`Light`;
  return (
    <SettingsRow
      label={gt`Appearance`}
      value={systemColorsActive ? gt`Colors from the wallpaper, ${{ shade }}` : shade}
      target="SettingsAppearance"
    />
  );
}

export function LanguageRow() {
  const gt = useGT();
  const language = useLanguagePreference();
  return (
    <SettingsRow
      label={gt`Language`}
      value={
        SUPPORTED_LOCALES.includes(language) ? nativeLanguageName(language) : gt`System default`
      }
      valuePosition="trailing"
      target="SettingsLanguage"
    />
  );
}

export function AccountsRow() {
  const gt = useGT();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const names = new Set(
    selectedTargets.flatMap((target) =>
      (providers.get(target.environmentId) ?? [])
        .filter((provider) => provider.enabled && provider.installed)
        .map((provider) => provider.displayName ?? provider.driver),
    ),
  );
  return (
    <SettingsRow
      label={gt({ context: "settings row, the agents' accounts" })`Accounts`}
      value={names.size > 0 ? [...names].join(", ") : undefined}
      disabled={selectedTargets.length === 0}
      target="SettingsProviderAccounts"
    />
  );
}

export function RingWhenNeededRow() {
  const gt = useGT();
  const { agentAwarenessSubtitle, device } = useDeviceNotificationSettings();
  return (
    <SettingsSwitchRow
      label={gt`Ring when something waits for me`}
      subtitle={agentAwarenessSubtitle ?? gt`Approvals, questions and failures`}
      disabled={device.disabled}
      value={device.value}
      onValueChange={device.onChange}
    />
  );
}

export function RingWhenDoneRow() {
  const gt = useGT();
  const { device, onlyWhenNeeded } = useDeviceNotificationSettings();
  return (
    <SettingsSwitchRow
      label={gt`Ring when something is done, too`}
      disabled={onlyWhenNeeded.disabled || !device.value}
      value={device.value && !onlyWhenNeeded.value}
      onValueChange={(value) => onlyWhenNeeded.onChange(!value)}
    />
  );
}
