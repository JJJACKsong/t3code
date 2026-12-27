import { Platform, useWindowDimensions, View } from "react-native";

import { cn } from "../../lib/cn";
import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { usePhoneTextSize } from "../phone/phoneTheme";
import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import type { ListRowLayoutProps } from "./ListRowLayout.types";

/**
 * The content of a list row. Phones fill a chosen row; what sits inside the row keeps its place
 * when a foldable opens.
 */
export function ListRowLayout({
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
  selected,
  tone = "default",
}: ListRowLayoutProps) {
  const phone = useAndroidPhone();
  const phoneText = usePhoneTextSize();
  const { fontScale } = useWindowDimensions();
  const stackDetail = fontScale >= (phone ? 1.3 : 1.5);
  const chosen = phone && selected === true;
  const danger = tone === "danger";
  const small = phone ? phoneText(13) : undefined;
  const muted = chosen ? "text-update-foreground" : "text-foreground-muted";
  return (
    <View
      className={cn(
        "flex-row items-center gap-3 px-4",
        !phone && "min-h-14 py-3",
        !phone && (description || problem) && "min-h-18",
        chosen && "bg-update",
        disabled && "opacity-45",
      )}
      style={phone ? { minHeight: 58, paddingVertical: 9 } : undefined}
    >
      {icon || leading ? (
        <View className={cn("items-center justify-center", phone ? "min-h-6 min-w-6" : "size-6")}>
          {icon ? (
            <SymbolView
              name={icon}
              size={Platform.OS === "android" && !phone ? 24 : 22}
              tintColorClassName={
                chosen
                  ? "accent-update-foreground"
                  : danger
                    ? "accent-danger-foreground"
                    : "accent-icon"
              }
              type="monochrome"
              weight="regular"
            />
          ) : (
            leading
          )}
        </View>
      ) : null}
      <View className={cn("min-w-0 flex-1", !phone && "gap-1")}>
        <AppText
          textRole="body"
          className={cn(
            phone && "font-t3-semibold",
            chosen
              ? "text-update-foreground"
              : danger
                ? "text-danger-foreground"
                : "text-foreground",
          )}
          style={phone ? phoneText(15.5) : undefined}
        >
          {label}
        </AppText>
        {description ? (
          <AppText
            textRole="footnote"
            className={muted}
            numberOfLines={oneLine ? 1 : undefined}
            style={small}
          >
            {description}
          </AppText>
        ) : null}
        {problem ? (
          <AppText
            textRole="footnote"
            className={chosen ? "text-update-foreground" : "text-danger-foreground"}
            numberOfLines={oneLine ? 1 : undefined}
            style={small}
          >
            {problem}
          </AppText>
        ) : null}
        {meta}
        {detail && stackDetail ? (
          <AppText textRole="footnote" className={muted} style={small}>
            {detail}
          </AppText>
        ) : null}
      </View>
      {detail && !stackDetail ? (
        <AppText
          textRole="footnote"
          className={cn("max-w-[40%] shrink text-right", muted)}
          numberOfLines={1}
          ellipsizeMode="middle"
          style={small}
        >
          {detail}
        </AppText>
      ) : null}
      {accessory}
    </View>
  );
}
