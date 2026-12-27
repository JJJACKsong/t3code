import { useGT } from "gt-react-native";
import { View } from "react-native";

import { PhoneButton } from "../../../components/phone/PhoneButton";
import { PhoneDock } from "../../../components/phone/PhoneDock";
import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import type { ReviewSelectionActionState } from "../useReviewCommentSelectionController";

/** The lines picked so far, and what can be done with them. */
export function PhoneSelectionBar(props: {
  readonly action: ReviewSelectionActionState;
  readonly onClear: () => void;
  readonly onHeightChange?: ((height: number) => void) | undefined;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { action } = props;
  return (
    <PhoneDock onHeightChange={props.onHeightChange}>
      <View
        style={{
          flexGrow: 1,
          flexShrink: 1,
          gap: 8,
          padding: 12,
          borderRadius: 28,
          backgroundColor: colors.raised,
          boxShadow: colors.shadow,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 6 }}>
          <View accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 0 }}>
            <PhoneText size={15.5} weight="semibold" color={colors.text}>
              {action.title}
            </PhoneText>
            {action.subtitle ? (
              <PhoneText size={13} color={colors.textMuted}>
                {action.subtitle}
              </PhoneText>
            ) : null}
          </View>
          <PhoneIconButton
            icon="xmark"
            accessibilityLabel={gt`Clear line selection`}
            onPress={props.onClear}
          />
        </View>
        {action.onOpenComment || action.onQuote ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {action.onOpenComment ? (
              <PhoneButton
                tone="primary"
                icon="text.bubble"
                accessibilityLabel={gt`Comment on selection`}
                label={gt({ context: "verb, adds a comment on selected code" })`Comment`}
                onPress={action.onOpenComment}
              />
            ) : null}
            {action.onQuote ? (
              <PhoneButton
                tone="text"
                icon="quote.bubble"
                accessibilityLabel={gt`Quote selection in composer`}
                label={gt({ context: "verb, quotes selected code into the prompt" })`Quote`}
                onPress={action.onQuote}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </PhoneDock>
  );
}
