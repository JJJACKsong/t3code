import type { ReactNode } from "react";
import { PhoneText } from "../../components/phone/PhoneText";
import { usePhoneColors } from "../../components/phone/phoneTheme";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { AppText } from "../../components/ui/AppText";

export function PullRequestSectionHeading({ children }: { readonly children: ReactNode }) {
  const colors = usePhoneColors();
  if (useAndroidPhone())
    return (
      <PhoneText
        size={14}
        weight="bold"
        accessibilityRole="header"
        color={colors.textMuted}
        style={{ marginHorizontal: 6 }}
      >
        {children}
      </PhoneText>
    );
  return <AppText className="text-base font-t3-semibold">{children}</AppText>;
}
