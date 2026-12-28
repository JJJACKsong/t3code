import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useGT, useMessages } from "gt-react-native";
import {
  buildTraitsTriggerDisplay,
  getPromptControlledTraits,
} from "@t3tools/client-runtime/model-traits";
import type { ModelOption } from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { AppText as Text } from "./ui/AppText";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon, ProviderInstanceIcon, providerInstanceNameLabel } from "./ProviderIcon";

interface ModelControlInput {
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly provider: ProviderDriverKind | undefined;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly surfaceColor: string;
}

/** What the control for the model and its traits says, however it is drawn. */
export function useModelControlText(props: ModelControlInput) {
  const gt = useGT();
  const m = useMessages();
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, props.prompt);
  const summary = props.provider
    ? buildTraitsTriggerDisplay(
        {
          descriptors,
          primarySelectDescriptorId: promptTraits.primarySelectDescriptor?.id ?? null,
          ultrathinkPromptControlled: promptTraits.ultrathinkPromptControlled,
          modelSelection: props.selection,
          reportedModelSelection: props.reportedSelection,
        },
        m,
      ).label
    : "";
  const badge = props.modelOption?.providerBadge;
  const label = props.modelOption?.label ?? props.selection?.model ?? gt`Choose model`;
  const providerNameLabel = badge
    ? providerInstanceNameLabel({
        provider: props.modelOption?.providerDriver,
        iconUrl: props.modelOption?.providerIconUrl,
        displayName: badge.displayName,
        showBadge: badge.showBadge,
      })
    : null;
  const shortLabel = props.modelOption?.shortName ?? label;
  return {
    /** The account's name, where the model alone would not tell which it runs on. */
    name: providerNameLabel,
    model: shortLabel,
    traits: summary,
    accessibilityLabel: [
      gt`Model and reasoning settings`,
      label,
      badge?.showBadge ? badge.displayName : null,
      summary,
    ]
      .filter(Boolean)
      .join(", "),
    renderIcon: (size: number) =>
      badge?.showBadge ? (
        <ProviderInstanceIcon
          iconUrl={props.modelOption?.providerIconUrl}
          provider={props.modelOption?.providerDriver}
          displayName={badge.displayName}
          accentColor={badge.accentColor}
          badgeText={badge.initials}
          showBadge
          surfaceColor={props.surfaceColor}
          size={size}
        />
      ) : (
        <ProviderIcon
          iconUrl={props.modelOption?.providerIconUrl}
          provider={props.modelOption?.providerDriver}
          size={size}
        />
      ),
  };
}

export function ComposerModelControl(
  props: ModelControlInput & {
    readonly disabled?: boolean;
    readonly size?: "regular" | "large";
    readonly iconOnly?: boolean;
    readonly onPress: () => void;
  },
) {
  const { accessibilityLabel, model, name, renderIcon, traits } = useModelControlText(props);
  return (
    <ComposerInlineControl
      accessibilityLabel={accessibilityLabel}
      size={props.size}
      disabled={props.disabled}
      emphasized
      renderIcon={renderIcon}
      label={name ?? model}
      labelEllipsizeMode={name ? "middle" : undefined}
      iconOnly={props.iconOnly}
      suffixWidth={name ? 96 : undefined}
      suffix={
        name ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {model}
            {traits ? ` · ${traits}` : ""}
          </Text>
        ) : traits ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {traits}
          </Text>
        ) : undefined
      }
      maxWidth="100%"
      onPress={props.onPress}
    />
  );
}
