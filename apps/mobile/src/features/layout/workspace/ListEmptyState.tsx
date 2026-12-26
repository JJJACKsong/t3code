import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { EmptyState } from "../../../components/ui/EmptyState";
import { openSettings } from "../../settings/settings-navigation";
import { useAndroidPhone } from "../useAndroidPhone";

/** A list with no rows. Phones offer the one thing that could bring some. */
export function ListEmptyState(props: {
  readonly title: string;
  readonly detail: string;
  readonly failed: boolean;
  /** No machine that could answer is connected. */
  readonly unreachable: boolean;
  readonly filtered: boolean;
  readonly onRetry: () => void;
  readonly onReset: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const phone = useAndroidPhone();
  const words = { title: props.title, detail: props.detail, variant: "plain" } as const;
  if (!phone)
    return (
      <View className="px-8 py-12">
        <EmptyState {...words} />
      </View>
    );
  if (props.failed)
    return (
      <EmptyState {...words} tone="error" actionLabel={gt`Try again`} onAction={props.onRetry} />
    );
  if (props.unreachable)
    return (
      <EmptyState
        {...words}
        icon="desktopcomputer"
        actionLabel={gt`Environments`}
        onAction={() => openSettings(navigation, "SettingsEnvironments")}
      />
    );
  if (props.filtered)
    return <EmptyState {...words} actionLabel={gt`Reset filters`} onAction={props.onReset} />;
  return <EmptyState {...words} />;
}
