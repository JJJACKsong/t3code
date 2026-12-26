import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import {
  clampManagedRuntimeMode,
  type ManagedPolicySummary,
} from "@t3tools/contracts/managedPolicy";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { ButtonProps } from "../../components/ui/Button.types";
import {
  updateComposerDraftSettings,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { runtimeModeChoicesForSupportedModes } from "./thread-settings-options";

interface ManagedRuntimeModeProps {
  readonly threadKey: string;
  readonly threadRuntimeMode: RuntimeMode;
  readonly supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined;
  readonly policy: ManagedPolicySummary | undefined;
}

/**
 * Said while a thread's mode is above its environment's managed ceiling, where the server
 * refuses every turn. Switching sets the draft's mode, which the next send applies first.
 */
export function useManagedRuntimeModeNotice(
  props: ManagedRuntimeModeProps,
): { readonly text: string; readonly fix: ButtonProps | null } | null {
  const gt = useGT();
  const messages = useMessages();
  const draftSettings = useComposerDraftSettings(props.threadKey);
  const runtimeMode = draftSettings.runtimeMode ?? props.threadRuntimeMode;
  const denial = managedRuntimeModeDenial(props.policy, runtimeMode, messages);
  if (denial === undefined) return null;
  const choices = runtimeModeChoicesForSupportedModes(props.supportedRuntimeModes);
  const target = clampManagedRuntimeMode(
    props.policy,
    runtimeMode,
    choices.map((choice) => choice.mode),
  );
  const targetLabel = choices.find((choice) => choice.mode === target)?.label;
  return {
    text: gt`${{ denial }} Switch this thread's mode to continue.`,
    fix:
      target === undefined || targetLabel === undefined
        ? null
        : {
            label: gt`Switch to ${{ mode: messages(targetLabel) }}`,
            onPress: () => updateComposerDraftSettings(props.threadKey, { runtimeMode: target }),
          },
  };
}

export function ManagedRuntimeModeNotice(props: ManagedRuntimeModeProps) {
  const notice = useManagedRuntimeModeNotice(props);
  if (notice === null) return null;
  return (
    <View className="gap-2 px-4 pb-3">
      <AppText textRole="footnote" className="text-foreground-muted">
        {notice.text}
      </AppText>
      {notice.fix ? <Button {...notice.fix} /> : null}
    </View>
  );
}
