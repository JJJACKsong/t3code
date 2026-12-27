import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, type TextStyle } from "react-native";

import { FullTextSheet } from "../../../components/phone/FullTextSheet";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";

/** Why nothing was merged, in a line or two; what the machine answered word for word is a press away. */
export function MergeTrouble(props: {
  readonly text: string;
  readonly detail: string | undefined;
  readonly textAlign?: TextStyle["textAlign"];
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const [open, setOpen] = useState(false);
  const { text, detail, textAlign } = props;
  if (detail === undefined)
    return (
      <PhoneText size={13} color={colors.danger} style={{ textAlign }}>
        {text}
      </PhoneText>
    );
  const more = gt({ context: "button, shows the full error message" })`See details`;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${text} ${more}`}
        onPress={() => setOpen(true)}
        style={{ minHeight: 48, justifyContent: "center" }}
      >
        <PhoneText size={13} color={colors.danger} style={{ textAlign }}>
          {`${text} `}
          <PhoneText size={13} weight="bold" color={colors.primaryText}>
            {more}
          </PhoneText>
        </PhoneText>
      </Pressable>
      <FullTextSheet
        inWindow
        open={open}
        content={{ title: gt`Why it was not merged`, text: detail, code: false }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
