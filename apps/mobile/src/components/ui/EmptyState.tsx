import { View } from "react-native";
import type { ReactNode } from "react";

import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { cn } from "../../lib/cn";
import { StateShape } from "../phone/StateShape";
import { usePhoneTextSize } from "../phone/phoneTheme";
import type { AppSymbolName } from "./AppSymbol";
import { AppText as Text } from "./AppText";
import { Button } from "./Button";

/** What a page shows when it has nothing to list; phones lead with a shape. */
export function EmptyState(props: {
  readonly title: string;
  readonly detail: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly action?: ReactNode;
  readonly variant?: "card" | "plain";
  /** Phones: what the shape above the words says. */
  readonly tone?: "empty" | "error";
  readonly icon?: AppSymbolName;
}) {
  const phone = useAndroidPhone();
  const phoneText = usePhoneTextSize();
  const plain = props.variant === "plain";
  const centered = plain || phone;
  return (
    <View
      className={cn(
        centered && "items-center",
        phone
          ? !plain && "bg-grouped-card"
          : plain
            ? "px-8 py-8"
            : "rounded-[22px] border border-border bg-card p-5",
      )}
      style={
        phone
          ? {
              gap: 6,
              paddingTop: 26,
              paddingBottom: 30,
              paddingHorizontal: 20,
              borderRadius: plain ? 0 : 28,
            }
          : undefined
      }
    >
      {phone ? (
        <StateShape size={plain ? 84 : 64} error={props.tone === "error"} icon={props.icon} />
      ) : null}
      <Text
        textRole={plain ? "title" : "headline"}
        accessibilityRole={phone ? "header" : undefined}
        className={cn("font-t3-bold text-foreground", centered && "text-center")}
        style={phone ? [phoneText(20), { marginTop: 10 }] : undefined}
      >
        {props.title}
      </Text>
      <Text
        textRole={plain ? "body" : "footnote"}
        className={cn(
          "font-sans text-foreground-muted",
          centered && "text-center",
          !phone && (plain ? "mt-2 leading-normal" : "mt-2 leading-relaxed"),
        )}
        style={phone ? phoneText(14) : undefined}
      >
        {props.detail}
      </Text>
      {props.action || (props.actionLabel && props.onAction) ? (
        <View
          className={phone ? "max-w-full" : plain ? "mt-5" : "mt-4 self-start"}
          style={phone ? { marginTop: 14 } : undefined}
        >
          {props.action ?? (
            <Button tone="primary" label={props.actionLabel!} onPress={props.onAction!} />
          )}
        </View>
      ) : null}
    </View>
  );
}
