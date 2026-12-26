import { Platform, useWindowDimensions, View } from "react-native";

import { cn } from "../../lib/cn";
import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { PhoneRowLayout } from "../phone/PhoneRowLayout";
import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import type { ListRowLayoutProps } from "./ListRowLayout.types";

export function ListRowLayout(props: ListRowLayoutProps) {
  return useAndroidPhone() ? <PhoneRowLayout {...props} /> : <PlainRowLayout {...props} />;
}

function PlainRowLayout({
  icon,
  leading,
  label,
  description,
  problem,
  detail,
  meta,
  disabled,
  oneLine,
  accessory,
  tone = "default",
}: ListRowLayoutProps) {
  const { fontScale } = useWindowDimensions();
  const stackDetail = fontScale >= 1.5;
  return (
    <View
      className={cn(
        "min-h-14 flex-row items-center gap-3 px-4 py-3",
        (description || problem) && "min-h-18",
        disabled && "opacity-45",
      )}
    >
      {icon ? (
        <View className="size-6 items-center justify-center">
          <SymbolView
            name={icon}
            size={Platform.OS === "android" ? 24 : 22}
            tintColorClassName={tone === "danger" ? "accent-danger-foreground" : "accent-icon"}
            type="monochrome"
            weight="regular"
          />
        </View>
      ) : leading ? (
        <View className="size-6 items-center justify-center">{leading}</View>
      ) : null}
      <View className="min-w-0 flex-1 gap-1">
        <AppText
          textRole="body"
          className={tone === "danger" ? "text-danger-foreground" : "text-foreground"}
        >
          {label}
        </AppText>
        {description ? (
          <AppText
            textRole="footnote"
            className="text-foreground-muted"
            numberOfLines={oneLine ? 1 : undefined}
          >
            {description}
          </AppText>
        ) : null}
        {problem ? (
          <AppText
            textRole="footnote"
            className="text-danger-foreground"
            numberOfLines={oneLine ? 1 : undefined}
          >
            {problem}
          </AppText>
        ) : null}
        {meta}
        {detail && stackDetail ? (
          <AppText textRole="footnote" className="text-foreground-muted">
            {detail}
          </AppText>
        ) : null}
      </View>
      {detail && !stackDetail ? (
        <AppText
          textRole="footnote"
          className="max-w-[40%] shrink text-right text-foreground-muted"
          numberOfLines={1}
          ellipsizeMode="middle"
        >
          {detail}
        </AppText>
      ) : null}
      {accessory}
    </View>
  );
}
