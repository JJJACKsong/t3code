import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { ScrollView } from "react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../components/EnvironmentMachineSymbol";
import { PhoneChip } from "../../../components/phone/PhoneChip";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";

/** Where a new conversation works, over the box its first message is typed in. */
export function DraftChips(props: {
  readonly disabled: boolean;
  readonly workspace: {
    readonly name: string;
    readonly icon: ReactNode;
    readonly onPress: () => void;
  };
  readonly machine: {
    readonly name: string;
    readonly kind: EnvironmentMachineKind;
    readonly connected: boolean;
    readonly onPress: () => void;
  };
  /** Null where the workspace leaves nothing to choose. */
  readonly checkout: {
    readonly label: string;
    readonly newWorktree: boolean;
    readonly onToggle: (() => void) | null;
    readonly repositories: {
      readonly label: string;
      readonly missing: boolean;
      readonly onPress: () => void;
    } | null;
    /** Null where every repository starts from its own. */
    readonly branch: { readonly label: string; readonly onPress: (() => void) | null } | null;
  } | null;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { checkout, disabled, machine, workspace } = props;
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 4, paddingVertical: 8 }}
      >
        <PhoneChip
          leading={workspace.icon}
          label={workspace.name}
          accessibilityLabel={gt`Project: ${{ project: workspace.name }}`}
          accessibilityHint={gt`Opens the project picker`}
          disabled={disabled}
          onPress={workspace.onPress}
        />
        <PhoneChip
          icon={ENVIRONMENT_MACHINE_SYMBOLS[machine.kind]}
          label={machine.connected ? machine.name : gt`${{ machine: machine.name }}, not connected`}
          accessibilityLabel={
            machine.connected
              ? gt`Choose environment, ${{ label: machine.name }}, Connected`
              : gt`Choose environment, ${{ label: machine.name }}, Offline`
          }
          disabled={disabled}
          onPress={machine.onPress}
        />
        {checkout ? (
          <PhoneChip
            icon="arrow.triangle.branch"
            label={checkout.label}
            accessibilityHint={
              checkout.newWorktree
                ? gt`Switches to the current checkout`
                : gt`Switches to a new worktree`
            }
            selected={checkout.newWorktree}
            disabled={disabled || checkout.onToggle === null}
            onPress={checkout.onToggle ?? (() => {})}
          />
        ) : null}
        {checkout?.repositories ? (
          <PhoneChip
            icon="folder.badge.plus"
            label={checkout.repositories.label}
            accessibilityLabel={gt`Repositories in the new worktree: ${{ selection: checkout.repositories.label }}`}
            accessibilityHint={gt`Chooses the repositories the new worktree holds`}
            dot={checkout.repositories.missing}
            disabled={disabled}
            onPress={checkout.repositories.onPress}
          />
        ) : null}
        {checkout?.branch ? (
          <PhoneChip
            label={checkout.branch.label}
            accessibilityLabel={
              checkout.newWorktree
                ? gt`Base branch: ${{ branch: checkout.branch.label }}`
                : gt`Branch: ${{ branch: checkout.branch.label }}`
            }
            trailingIcon="chevron.down"
            disabled={disabled || checkout.branch.onPress === null}
            onPress={checkout.branch.onPress ?? (() => {})}
          />
        ) : null}
      </ScrollView>
      {checkout?.branch === null ? (
        <PhoneText
          size={13}
          color={colors.textMuted}
          style={{ marginHorizontal: 10, marginBottom: 6 }}
        >
          {gt`Each repository starts from its own default branch`}
        </PhoneText>
      ) : null}
    </>
  );
}
